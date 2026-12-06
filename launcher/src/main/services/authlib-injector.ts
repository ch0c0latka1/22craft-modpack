import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import {
  APP_DIR_NAME,
  APP_USER_AGENT,
  AUTHLIB_INJECTOR_DIRECT_URL,
  AUTHLIB_INJECTOR_LATEST_URL
} from '@shared/constants';
import type { ProgressEvent } from '@shared/types';
import {
  computeFileSha256,
  describeErrorCause,
  downloadFileWithFallback,
  fetchWithRetry,
  fileExists,
  isValidNonEmptyZip
} from '../utils/download';
import { logLauncher } from '../utils/logger';

interface AuthlibLatestMetadata {
  version?: string;
  download_url?: string;
  checksums?: {
    sha256?: string;
  };
}

interface StoredAuthlibMetadata {
  version?: string;
  sha256?: string;
  updatedAt: string;
}

export function getAuthlibInjectorDir(): string {
  return path.join(app.getPath('appData'), APP_DIR_NAME, 'runtime', 'authlib-injector');
}

export function getAuthlibInjectorJarPath(): string {
  return path.join(getAuthlibInjectorDir(), 'authlib-injector.jar');
}

function getAuthlibMetadataPath(): string {
  return path.join(getAuthlibInjectorDir(), 'metadata.json');
}

async function readStoredMetadata(): Promise<StoredAuthlibMetadata | null> {
  try {
    const raw = await readFile(getAuthlibMetadataPath(), 'utf8');
    return JSON.parse(raw) as StoredAuthlibMetadata;
  } catch {
    return null;
  }
}

async function writeStoredMetadata(meta: StoredAuthlibMetadata): Promise<void> {
  await writeFile(getAuthlibMetadataPath(), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
}

export async function ensureAuthlibInjector(
  onProgress?: (event: ProgressEvent) => void
): Promise<string> {
  const dir = getAuthlibInjectorDir();
  const jarPath = getAuthlibInjectorJarPath();

  await mkdir(dir, { recursive: true });

  onProgress?.({
    phase: 'preparing_auth',
    message: 'Проверка authlib-injector для Ely.by...',
    percent: 10
  });

  const hasValidCachedJar =
    (await fileExists(jarPath)) && (await isValidNonEmptyZip(jarPath));

  let remoteMeta: AuthlibLatestMetadata | null = null;
  try {
    const response = await fetchWithRetry(
      AUTHLIB_INJECTOR_LATEST_URL,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': APP_USER_AGENT
        },
        signal: AbortSignal.timeout(10_000)
      },
      { maxRetries: 2 }
    );
    remoteMeta = (await response.json()) as AuthlibLatestMetadata;
  } catch (error) {
    if (hasValidCachedJar) {
      logLauncher(
        `Не удалось проверить обновление authlib-injector, используется кэшированный JAR: ${describeErrorCause(error)}`,
        'warn'
      );
      return jarPath;
    }
    logLauncher(
      `Не удалось получить метаданные authlib-injector, попытка прямой загрузки: ${describeErrorCause(error)}`,
      'warn'
    );
  }

  const expectedSha256 = remoteMeta?.checksums?.sha256?.trim().toLowerCase();
  const remoteVersion = remoteMeta?.version?.trim();

  if (hasValidCachedJar) {
    if (expectedSha256 && /^[a-f0-9]{64}$/.test(expectedSha256)) {
      const actualSha256 = (await computeFileSha256(jarPath)).toLowerCase();
      if (actualSha256 === expectedSha256) {
        logLauncher(
          `authlib-injector${remoteVersion ? ` v${remoteVersion}` : ''} проверен (SHA-256)`
        );
        return jarPath;
      }
      logLauncher(
        `Обнаружено обновление authlib-injector${remoteVersion ? ` v${remoteVersion}` : ''}, скачивание...`
      );
    } else if (remoteVersion) {
      const localMeta = await readStoredMetadata();
      if (localMeta?.version === remoteVersion) {
        logLauncher(`authlib-injector v${remoteVersion} актуален`);
        return jarPath;
      }
    } else {
      return jarPath;
    }
  } else if (await fileExists(jarPath)) {
    logLauncher('Локальный authlib-injector.jar повреждён, выполняется перекачка...', 'warn');
    await rm(jarPath, { force: true });
  }

  const downloadUrls = [
    ...(remoteMeta?.download_url ? [remoteMeta.download_url] : []),
    AUTHLIB_INJECTOR_DIRECT_URL
  ];

  logLauncher('Скачивание authlib-injector.jar для авторизации Ely.by...');
  onProgress?.({
    phase: 'preparing_auth',
    message: 'Скачивание authlib-injector.jar...',
    percent: 45
  });

  await downloadFileWithFallback(downloadUrls, {
    destination: jarPath,
    expectedSha256:
      expectedSha256 && /^[a-f0-9]{64}$/.test(expectedSha256) ? expectedSha256 : undefined,
    onProgress: (downloadedBytes, totalBytes) => {
      const ratio = totalBytes > 0 ? downloadedBytes / totalBytes : 0;
      const percent = Math.min(95, Math.max(45, Math.round(45 + ratio * 50)));
      onProgress?.({
        phase: 'preparing_auth',
        message: 'Скачивание authlib-injector.jar...',
        percent,
        completedBytes: downloadedBytes,
        totalBytes
      });
    }
  });

  if (!(await isValidNonEmptyZip(jarPath))) {
    await rm(jarPath, { force: true });
    throw new Error('Скачанный authlib-injector.jar не прошёл проверку целостности ZIP.');
  }

  const finalSha256 = (await computeFileSha256(jarPath)).toLowerCase();
  await writeStoredMetadata({
    version: remoteVersion,
    sha256: finalSha256,
    updatedAt: new Date().toISOString()
  });

  logLauncher(
    `authlib-injector${remoteVersion ? ` v${remoteVersion}` : ''} успешно установлен: ${jarPath}`
  );
  return jarPath;
}
