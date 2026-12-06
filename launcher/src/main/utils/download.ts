import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import AdmZip from 'adm-zip';
import { APP_USER_AGENT } from '@shared/constants';
import { logLauncher } from './logger';

export const DEFAULT_RETRY_COUNT = 4;
export const DEFAULT_RETRY_MIN_DELAY_MS = 500;
export const DEFAULT_RETRY_MAX_DELAY_MS = 3000;

const RETRYABLE_ERROR_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'ENETDOWN',
  'ENETUNREACH',
  'EHOSTDOWN',
  'EHOSTUNREACH',
  'EAI_AGAIN',
  'ERR_STREAM_PREMATURE_CLOSE'
]);

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export class HttpError extends Error {
  readonly statusCode: number;
  readonly url: string;

  constructor(url: string, statusCode: number, statusText: string) {
    super(`HTTP ${statusCode}${statusText ? ` ${statusText}` : ''}`);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.url = url;
  }
}

export class DownloadFailedError extends Error {
  readonly url: string;
  readonly urls: string[];
  readonly destination?: string;
  readonly statusCode?: number;

  constructor(
    message: string,
    options: {
      url: string;
      urls?: string[];
      destination?: string;
      statusCode?: number;
      cause?: unknown;
    }
  ) {
    super(message, { cause: options.cause });
    this.name = 'DownloadFailedError';
    this.url = options.url;
    this.urls = options.urls ?? [options.url];
    this.destination = options.destination;
    this.statusCode = options.statusCode;
  }
}

export interface RetryOptions {
  maxRetries?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  onRetry?: (attempt: number, maxRetries: number, delayMs: number, error: unknown) => void;
}

export interface DownloadFileOptions {
  url: string;
  destination: string;
  expectedSha256?: string;
  expectedSha1?: string;
  expectedSize?: number;
  signal?: AbortSignal;
  maxRetries?: number;
  onRetry?: (info: {
    url: string;
    attempt: number;
    maxRetries: number;
    delayMs: number;
    error: unknown;
  }) => void;
  onProgress?: (downloadedBytes: number, totalBytes: number) => void;
}

export function flattenErrors(error: unknown): unknown[] {
  if (error instanceof AggregateError) {
    if (!Array.isArray(error.errors) || error.errors.length === 0) {
      return [error];
    }
    return error.errors.flatMap((nested) => flattenErrors(nested));
  }
  return [error];
}

function getErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && code.length > 0 ? code : undefined;
}

function getErrorStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const status = (err as { statusCode?: unknown; status?: unknown }).statusCode ?? (err as { status?: unknown }).status;
  return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
}

export function extractErrorUrl(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth += 1) {
    const record = current as { url?: unknown; urls?: unknown; message?: unknown; cause?: unknown };
    if (typeof record.url === 'string' && record.url.trim().length > 0) {
      return record.url.trim();
    }
    if (record.url instanceof URL) {
      return record.url.toString();
    }
    if (Array.isArray(record.urls) && record.urls.length > 0) {
      const firstValid = record.urls.find(
        (item): item is string => typeof item === 'string' && item.trim().length > 0
      );
      if (firstValid) return firstValid.trim();
    }
    if (typeof record.message === 'string') {
      const match = record.message.match(/https?:\/\/[^\s"'<>)\]]+/i);
      if (match) return match[0];
    }
    current = record.cause;
  }
  return undefined;
}

export function describeErrorCause(error: unknown): string {
  if (error == null) return 'Неизвестная ошибка';
  if (typeof error !== 'object') return String(error);

  const parts: string[] = [];
  const seen = new Set<string>();
  let current: unknown = error;

  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current !== 'object') {
      const text = String(current).trim();
      if (text && !seen.has(text)) {
        seen.add(text);
        parts.push(text);
      }
      break;
    }

    const record = current as {
      code?: unknown;
      statusCode?: unknown;
      message?: unknown;
      name?: unknown;
      cause?: unknown;
    };

    const code = typeof record.code === 'string' ? record.code.trim() : '';
    const statusCode =
      typeof record.statusCode === 'number' && Number.isFinite(record.statusCode)
        ? `HTTP ${record.statusCode}`
        : '';
    const message = typeof record.message === 'string' ? record.message.trim() : '';

    const piece = [code, statusCode, message].filter(Boolean).join(': ');
    if (piece && !seen.has(piece)) {
      seen.add(piece);
      parts.push(piece);
    }

    current = record.cause;
  }

  return parts.length > 0 ? parts.join(' <- ') : String(error);
}

export interface FormattedErrorItem {
  url?: string;
  reason: string;
  formatted: string;
}

export function formatErrorDetails(error: unknown): {
  isAggregate: boolean;
  items: FormattedErrorItem[];
  summary: string;
} {
  const isAggregate = error instanceof AggregateError;
  const flattened = flattenErrors(error);
  const items: FormattedErrorItem[] = [];
  const seenFormatted = new Set<string>();

  for (const item of flattened) {
    const url = extractErrorUrl(item);
    const reason = describeErrorCause(item);
    const formatted = url && !reason.includes(url) ? `${url} — ${reason}` : reason;
    if (!seenFormatted.has(formatted)) {
      seenFormatted.add(formatted);
      items.push({ url, reason, formatted });
    }
  }

  if (items.length === 0) {
    return {
      isAggregate,
      items: [{ reason: 'Неизвестная ошибка', formatted: 'Неизвестная ошибка' }],
      summary: 'Неизвестная ошибка'
    };
  }

  if (items.length === 1) {
    return {
      isAggregate,
      items,
      summary: items[0].formatted
    };
  }

  const maxShown = 5;
  const preview = items.slice(0, maxShown).map((item, idx) => `${idx + 1}. ${item.formatted}`);
  if (items.length > maxShown) {
    preview.push(`... и ещё ${items.length - maxShown} ошибок (подробности во вкладке «Консоль»).`);
  }

  return {
    isAggregate,
    items,
    summary: `Ошибки загрузки (${items.length}):\n${preview.join('\n')}`
  };
}

export function isRetryableError(error: unknown): boolean {
  if (!error) return false;

  for (const item of flattenErrors(error)) {
    let current: unknown = item;
    for (let depth = 0; depth < 6 && current; depth += 1) {
      if (typeof current !== 'object') break;

      const name = (current as { name?: unknown }).name;
      if (name === 'AbortError' || name === 'RequestAbortedError') {
        return false;
      }

      const code = getErrorCode(current);
      if (code === 'UND_ERR_ABORTED') {
        return false;
      }
      if (code && RETRYABLE_ERROR_CODES.has(code)) {
        return true;
      }

      const statusCode = getErrorStatusCode(current);
      if (statusCode !== undefined && RETRYABLE_HTTP_STATUSES.has(statusCode)) {
        return true;
      }

      const message = (current as { message?: unknown }).message;
      if (
        typeof message === 'string' &&
        /fetch failed|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_SOCKET|socket hang up|terminated|other side closed|premature close|network|timed out|timeout|ChecksumNotMatchError|Несовпадение SHA-/i.test(
          message
        )
      ) {
        return true;
      }

      current = (current as { cause?: unknown }).cause;
    }
  }

  return false;
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? DEFAULT_RETRY_COUNT;
  const minDelayMs = options.minDelayMs ?? DEFAULT_RETRY_MIN_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (options.signal?.aborted) {
      throw options.signal.reason ?? new Error('Операция отменена');
    }

    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || options.signal?.aborted || !isRetryableError(error)) {
        throw error;
      }

      const delayMs = Math.min(maxDelayMs, Math.round(minDelayMs * 2 ** attempt));
      options.onRetry?.(attempt + 1, maxRetries, delayMs, error);
      await waitMs(delayMs, options.signal);
    }
  }

  throw lastError;
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  retryOptions: RetryOptions = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('User-Agent')) {
    headers.set('User-Agent', APP_USER_AGENT);
  }

  return withRetry(
    async () => {
      const response = await fetch(url, {
        ...init,
        headers,
        signal: init.signal ?? retryOptions.signal
      });

      if (!response.ok) {
        throw new HttpError(url, response.status, response.statusText);
      }

      return response;
    },
    {
      ...retryOptions,
      signal: init.signal ?? retryOptions.signal,
      onRetry:
        retryOptions.onRetry ??
        ((attempt, maxRetries, delayMs, error) => {
          logLauncher(
            `Повтор запроса (${attempt}/${maxRetries}) через ${delayMs} мс: ${url} — ${describeErrorCause(error)}`,
            'warn'
          );
        })
    }
  );
}

export async function computeFileHash(
  filePath: string,
  algorithm: 'sha1' | 'sha256'
): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash(algorithm);
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return computeFileHash(filePath, 'sha256');
}

export async function computeFileSha1(filePath: string): Promise<string> {
  return computeFileHash(filePath, 'sha1');
}

export async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function isValidNonEmptyZip(filePath: string): Promise<boolean> {
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile() || fileStat.size < 22) {
      return false;
    }

    const buffer = await readFile(filePath);
    if (buffer.length < 22 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return false;
    }

    const zip = new AdmZip(buffer, { readEntries: true });
    return zip.getEntries().length > 0;
  } catch {
    return false;
  }
}

async function downloadFileAttempt({
  url,
  destination,
  expectedSha256,
  expectedSha1,
  expectedSize,
  signal,
  onProgress
}: DownloadFileOptions): Promise<void> {
  const parentDir = path.dirname(destination);
  await mkdir(parentDir, { recursive: true });

  const partPath = `${destination}.part`;
  await rm(partPath, { force: true });

  const response = await fetch(url, {
    redirect: 'follow',
    signal,
    headers: {
      'User-Agent': APP_USER_AGENT
    }
  });

  if (!response.ok) {
    throw new HttpError(url, response.status, response.statusText);
  }
  if (!response.body) {
    throw new DownloadFailedError(`Пустое тело ответа при загрузке ${url}`, {
      url,
      destination
    });
  }

  const headerLength = Number(response.headers.get('content-length') ?? 0);
  const totalBytes = headerLength > 0 ? headerLength : (expectedSize ?? 0);
  let downloadedBytes = 0;

  const checksumConfig = expectedSha256
    ? { algorithm: 'sha256' as const, expected: expectedSha256.toLowerCase() }
    : expectedSha1
      ? { algorithm: 'sha1' as const, expected: expectedSha1.toLowerCase() }
      : null;

  const hash = checksumConfig ? createHash(checksumConfig.algorithm) : null;

  const progressTransform = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      downloadedBytes += chunk.length;
      hash?.update(chunk);
      onProgress?.(downloadedBytes, totalBytes);
      callback(null, chunk);
    }
  });

  try {
    const fileStream = createWriteStream(partPath);
    // Node 22+ ReadableStream -> async iterable works directly with pipeline
    await pipeline(
      response.body as unknown as AsyncIterable<Uint8Array>,
      progressTransform,
      fileStream
    );

    if (checksumConfig && hash) {
      const actualDigest = hash.digest('hex').toLowerCase();
      if (actualDigest !== checksumConfig.expected) {
        throw new Error(
          `Несовпадение ${checksumConfig.algorithm.toUpperCase()} для ${path.basename(destination)}: ожидалось ${checksumConfig.expected}, получено ${actualDigest}`
        );
      }
    }

    await rm(destination, { force: true });
    await rename(partPath, destination);
  } catch (error) {
    await rm(partPath, { force: true });
    throw error;
  }
}

export async function downloadFile(options: DownloadFileOptions): Promise<void> {
  const { url, destination, maxRetries = DEFAULT_RETRY_COUNT, signal, onRetry } = options;

  try {
    await withRetry(() => downloadFileAttempt(options), {
      maxRetries,
      minDelayMs: DEFAULT_RETRY_MIN_DELAY_MS,
      maxDelayMs: DEFAULT_RETRY_MAX_DELAY_MS,
      signal,
      onRetry: (attempt, totalRetries, delayMs, error) => {
        if (onRetry) {
          onRetry({ url, attempt, maxRetries: totalRetries, delayMs, error });
        } else {
          logLauncher(
            `Повтор загрузки (${attempt}/${totalRetries}) через ${delayMs} мс: ${url} — ${describeErrorCause(error)}`,
            'warn'
          );
        }
      }
    });
  } catch (error) {
    if (error instanceof DownloadFailedError) {
      throw error;
    }
    const statusCode = getErrorStatusCode(error);
    const reason = describeErrorCause(error);
    throw new DownloadFailedError(`Не удалось скачать ${url}: ${reason}`, {
      url,
      destination,
      statusCode,
      cause: error
    });
  }
}

export async function downloadFileWithFallback(
  urls: string[],
  options: Omit<DownloadFileOptions, 'url'>
): Promise<string> {
  const candidates = [...new Set(urls.map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u)))];
  if (candidates.length === 0) {
    throw new Error(`Нет корректного URL для загрузки ${path.basename(options.destination)}`);
  }

  const errors: DownloadFailedError[] = [];
  for (const url of candidates) {
    try {
      await downloadFile({ ...options, url });
      return url;
    } catch (error) {
      if (error instanceof DownloadFailedError) {
        errors.push(error);
      } else {
        errors.push(
          new DownloadFailedError(`Не удалось скачать ${url}: ${describeErrorCause(error)}`, {
            url,
            destination: options.destination,
            cause: error
          })
        );
      }
    }
  }

  if (errors.length === 1) {
    throw errors[0];
  }

  throw new AggregateError(
    errors,
    `Не удалось скачать файл ${path.basename(options.destination)} ни с одного из зеркал`
  );
}

export async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;

  let nextIndex = 0;
  let stopDispatching = false;
  const errors: unknown[] = [];
  const workerCount = Math.min(Math.max(1, concurrency), items.length);

  const runners = Array.from({ length: workerCount }, async () => {
    while (!stopDispatching) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= items.length) break;

      try {
        await worker(items[current], current);
      } catch (error) {
        stopDispatching = true;
        errors.push(error);
        break;
      }
    }
  });

  await Promise.all(runners);

  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(
      errors.flatMap((err) => flattenErrors(err)),
      `Ошибки при параллельной обработке (${errors.length})`
    );
  }
}
