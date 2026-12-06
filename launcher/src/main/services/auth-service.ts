import { randomUUID } from 'node:crypto';
import { app, BrowserWindow, net, shell } from 'electron';
import {
  APP_USER_AGENT,
  ELYBY_AUTHSERVER_URL,
  MICROSOFT_AUTHORIZE_URL,
  MICROSOFT_AUTH_SCOPE,
  MICROSOFT_CLIENT_ID,
  MICROSOFT_REDIRECT_URI,
  MICROSOFT_TOKEN_URL,
  MINECRAFT_PROFILE_URL,
  MINECRAFT_XBOX_LOGIN_URL,
  XBOX_AUTHENTICATE_URL,
  XSTS_AUTHORIZE_URL
} from '@shared/constants';
import type {
  AccountProfile,
  AuthErrorCode,
  AuthLoginResult,
  ElyByLoginRequest
} from '@shared/types';
import { describeErrorCause, flattenErrors } from '../utils/download';
import { logLauncher } from '../utils/logger';
import {
  getAccountsState,
  getActiveAccountProfile,
  upsertAccountProfile
} from './account-store';

const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const AUTH_REQUEST_TIMEOUT_MS = 20_000;
const DEFAULT_ELYBY_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

let activeMicrosoftLoginPromise: Promise<AuthLoginResult> | null = null;
let activeMicrosoftAuthWindow: BrowserWindow | null = null;

export class AuthServiceError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'AuthServiceError';
    this.code = code;
  }
}

export function normalizeUuid(rawId: string): string {
  const clean = rawId.trim().toLowerCase().replace(/-/g, '');
  if (/^[a-f0-9]{32}$/.test(clean)) {
    return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20, 32)}`;
  }
  return rawId.trim();
}

function isNetworkError(error: unknown): boolean {
  for (const item of flattenErrors(error)) {
    let current: unknown = item;
    for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth += 1) {
      const record = current as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
      if (record.name === 'TimeoutError') return true;
      if (
        typeof record.code === 'string' &&
        /^(ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EPROTO|CERT_|UNABLE_TO_VERIFY_LEAF_SIGNATURE|ERR_TLS_|UND_ERR_)/i.test(
          record.code
        )
      ) {
        return true;
      }
      if (
        typeof record.message === 'string' &&
        /fetch failed|network|timed out|timeout|net::ERR_|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_PROXY|ERR_SSL|socket hang up/i.test(
          record.message
        )
      ) {
        return true;
      }
      current = record.cause;
    }
  }
  return false;
}

function getAuthBrowserUserAgent(): string {
  const chromeVersion = process.versions.chrome || '130.0.0.0';
  if (process.platform === 'linux') {
    return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
  }
  if (process.platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
  }
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

function toPlainHeaders(initHeaders: RequestInit['headers']): Record<string, string> {
  const result: Record<string, string> = {};
  if (initHeaders) {
    new Headers(initHeaders).forEach((value, key) => {
      result[key] = value;
    });
  }
  const lowerKeys = new Set(Object.keys(result).map((k) => k.toLowerCase()));
  if (!lowerKeys.has('user-agent')) {
    result['User-Agent'] = APP_USER_AGENT;
  }
  if (!lowerKeys.has('accept')) {
    result['Accept'] = 'application/json';
  }
  return result;
}

async function performSingleAuthFetch(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | undefined,
  useElectronNet: boolean
): Promise<{ status: number; ok: boolean; rawText: string }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, AUTH_REQUEST_TIMEOUT_MS);

  try {
    const response = useElectronNet
      ? await net.fetch(url, {
          method,
          headers,
          body,
          signal: controller.signal as unknown as AbortSignal
        })
      : await fetch(url, {
          method,
          headers,
          body,
          signal: controller.signal
        });

    const rawText = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      rawText
    };
  } catch (error) {
    if (timedOut) {
      const timeoutErr = new Error('Превышено время ожидания ответа от сервера авторизации.');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function parseJwtExpiresAtMs(token: string, fallbackTtlMs: number): number {
  const parts = token.split('.');
  if (parts.length === 3) {
    try {
      const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(payloadJson) as { exp?: unknown };
      if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
        return payload.exp * 1000;
      }
    } catch {
      // Ignore non-JWT or malformed payloads and use fallback TTL
    }
  }
  return Date.now() + fallbackTtlMs;
}

async function fetchJsonSafe<T>(
  url: string,
  init: { method?: string; headers?: RequestInit['headers']; body?: string }
): Promise<{ status: number; ok: boolean; data: T | null; rawText: string }> {
  const method = init.method ?? 'GET';
  const headers = toPlainHeaders(init.headers);

  let rawResult: { status: number; ok: boolean; rawText: string } | null = null;
  let lastError: unknown = null;

  if (app.isReady()) {
    try {
      rawResult = await performSingleAuthFetch(url, method, headers, init.body, true);
    } catch (error) {
      lastError = error;
    }
  }

  if (!rawResult) {
    try {
      rawResult = await performSingleAuthFetch(url, method, headers, init.body, false);
    } catch (error) {
      const finalError = lastError ?? error;
      if (isNetworkError(finalError)) {
        throw new AuthServiceError(
          'NETWORK_ERROR',
          `Ошибка сети при подключении к серверу авторизации (${describeErrorCause(finalError)}). Проверьте интернет-соединение.`,
          finalError
        );
      }
      throw finalError;
    }
  }

  const { status, ok, rawText } = rawResult;
  let data: T | null = null;
  if (rawText.trim().length > 0) {
    try {
      data = JSON.parse(rawText) as T;
    } catch {
      data = null;
    }
  }

  return {
    status,
    ok,
    data,
    rawText
  };
}

function mapXboxXstsError(xErr: number | undefined): string {
  switch (xErr) {
    case 2148916233:
      return 'К вашему аккаунту Microsoft не привязан профиль Xbox. Войдите на xbox.com, чтобы создать профиль.';
    case 2148916235:
      return 'Сервис Xbox Live недоступен в регионе вашего аккаунта.';
    case 2148916236:
    case 2148916237:
      return 'Требуется подтверждение возраста (18+) в настройках аккаунта Microsoft / Xbox.';
    case 2148916238:
      return 'Это детский аккаунт Microsoft. Его нужно добавить в семейную группу на account.microsoft.com/family.';
    default:
      return xErr
        ? `Ошибка авторизации Xbox Live (код ${xErr}).`
        : 'Не удалось получить токен Xbox Live (XSTS).';
  }
}

interface MicrosoftTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface XboxAuthResponse {
  Token?: string;
  DisplayClaims?: {
    xui?: Array<{ uhs?: string }>;
  };
  XErr?: number;
  Message?: string;
}

interface MinecraftXboxResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  errorMessage?: string;
}

interface MinecraftProfileResponse {
  id?: string;
  name?: string;
  error?: string;
  errorMessage?: string;
}

async function exchangeMicrosoftCodeForTokens(code: string): Promise<{
  accessToken: string;
  refreshToken: string;
}> {
  const body = new URLSearchParams({
    client_id: MICROSOFT_CLIENT_ID,
    code,
    redirect_uri: MICROSOFT_REDIRECT_URI,
    grant_type: 'authorization_code',
    scope: MICROSOFT_AUTH_SCOPE
  });

  const res = await fetchJsonSafe<MicrosoftTokenResponse>(MICROSOFT_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!res.ok || !res.data?.access_token) {
    const desc = res.data?.error_description || res.data?.error || `HTTP ${res.status}`;
    throw new AuthServiceError(
      'UNKNOWN',
      `Не удалось обменять код авторизации Microsoft на токен: ${desc}`
    );
  }

  return {
    accessToken: res.data.access_token,
    refreshToken: res.data.refresh_token ?? ''
  };
}

async function refreshMicrosoftOAuthToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
}> {
  if (!refreshToken) {
    throw new AuthServiceError(
      'SESSION_EXPIRED',
      'Отсутствует refreshToken Microsoft. Выполните вход повторно.'
    );
  }

  const body = new URLSearchParams({
    client_id: MICROSOFT_CLIENT_ID,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
    scope: MICROSOFT_AUTH_SCOPE
  });

  const res = await fetchJsonSafe<MicrosoftTokenResponse>(MICROSOFT_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!res.ok || !res.data?.access_token) {
    if (res.status === 400 || res.status === 401 || res.data?.error === 'invalid_grant') {
      throw new AuthServiceError(
        'SESSION_EXPIRED',
        'Сессия Microsoft истекла или отозвана. Войдите в аккаунт Microsoft повторно.'
      );
    }
    throw new AuthServiceError(
      'UNKNOWN',
      `Ошибка обновления токена Microsoft: ${res.data?.error_description || res.data?.error || `HTTP ${res.status}`}`
    );
  }

  return {
    accessToken: res.data.access_token,
    refreshToken: res.data.refresh_token ?? refreshToken
  };
}

async function authenticateXboxLive(msAccessToken: string): Promise<{
  xblToken: string;
  uhs: string;
}> {
  const tickets = [msAccessToken, `d=${msAccessToken}`];
  let lastStatus = 0;

  for (const rpsTicket of tickets) {
    const res = await fetchJsonSafe<XboxAuthResponse>(XBOX_AUTHENTICATE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Properties: {
          AuthMethod: 'RPS',
          SiteName: 'user.auth.xboxlive.com',
          RpsTicket: rpsTicket
        },
        RelyingParty: 'http://auth.xboxlive.com',
        TokenType: 'JWT'
      })
    });

    lastStatus = res.status;
    if (res.ok && res.data?.Token && res.data.DisplayClaims?.xui?.[0]?.uhs) {
      return {
        xblToken: res.data.Token,
        uhs: res.data.DisplayClaims.xui[0].uhs
      };
    }

    if (res.status !== 400) {
      break;
    }
  }

  throw new AuthServiceError(
    'XBOX_ERROR',
    `Не удалось пройти авторизацию Xbox Live (HTTP ${lastStatus}).`
  );
}

async function authorizeXsts(xblToken: string): Promise<{ xstsToken: string; uhs: string }> {
  const res = await fetchJsonSafe<XboxAuthResponse>(XSTS_AUTHORIZE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      Properties: {
        SandboxId: 'RETAIL',
        UserTokens: [xblToken]
      },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT'
    })
  });

  if (!res.ok || !res.data?.Token || !res.data.DisplayClaims?.xui?.[0]?.uhs) {
    throw new AuthServiceError('XBOX_ERROR', mapXboxXstsError(res.data?.XErr));
  }

  return {
    xstsToken: res.data.Token,
    uhs: res.data.DisplayClaims.xui[0].uhs
  };
}

async function loginMinecraftWithXbox(uhs: string, xstsToken: string): Promise<{
  mcAccessToken: string;
  expiresAt: number;
}> {
  const res = await fetchJsonSafe<MinecraftXboxResponse>(MINECRAFT_XBOX_LOGIN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identityToken: `XBL3.x=${uhs};${xstsToken}`
    })
  });

  if (!res.ok || !res.data?.access_token) {
    throw new AuthServiceError(
      'XBOX_ERROR',
      res.data?.errorMessage || `Ошибка входа в Minecraft Services (HTTP ${res.status}).`
    );
  }

  const expiresInSec =
    typeof res.data.expires_in === 'number' && res.data.expires_in > 0
      ? res.data.expires_in
      : 86400;

  return {
    mcAccessToken: res.data.access_token,
    expiresAt: Date.now() + expiresInSec * 1000
  };
}

async function fetchMinecraftProfile(mcAccessToken: string): Promise<{
  uuid: string;
  username: string;
}> {
  const res = await fetchJsonSafe<MinecraftProfileResponse>(MINECRAFT_PROFILE_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${mcAccessToken}`
    }
  });

  if (res.status === 404) {
    throw new AuthServiceError(
      'NO_MINECRAFT_LICENSE',
      'На этом аккаунте Microsoft не найден профиль Minecraft: Java Edition (игра не куплена или не активирована).'
    );
  }

  if (!res.ok || !res.data?.id || !res.data?.name) {
    throw new AuthServiceError(
      'UNKNOWN',
      res.data?.errorMessage || `Не удалось получить профиль Minecraft (HTTP ${res.status}).`
    );
  }

  return {
    uuid: normalizeUuid(res.data.id),
    username: res.data.name
  };
}

async function completeMicrosoftAuthPipeline(
  msAccessToken: string,
  msRefreshToken: string
): Promise<AccountProfile> {
  const xbl = await authenticateXboxLive(msAccessToken);
  const xsts = await authorizeXsts(xbl.xblToken);
  const mcAuth = await loginMinecraftWithXbox(xsts.uhs, xsts.xstsToken);
  const mcProfile = await fetchMinecraftProfile(mcAuth.mcAccessToken);

  return {
    provider: 'microsoft',
    username: mcProfile.username,
    uuid: mcProfile.uuid,
    accessToken: mcAuth.mcAccessToken,
    refreshToken: msRefreshToken,
    expiresAt: mcAuth.expiresAt
  };
}

export function getMicrosoftAuthorizeUrl(): string {
  const authUrl = new URL(MICROSOFT_AUTHORIZE_URL);
  authUrl.searchParams.set('client_id', MICROSOFT_CLIENT_ID);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', MICROSOFT_REDIRECT_URI);
  authUrl.searchParams.set('scope', MICROSOFT_AUTH_SCOPE);
  authUrl.searchParams.set('prompt', 'select_account');
  return authUrl.toString();
}

function extractMicrosoftAuthCodeFromRedirectOrCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new AuthServiceError(
      'INVALID_CREDENTIALS',
      'Вставьте ссылку перенаправления после входа Microsoft или код авторизации.'
    );
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new AuthServiceError('UNKNOWN', 'Вставленная ссылка имеет некорректный формат.');
    }

    const err = parsed.searchParams.get('error');
    const errDesc = parsed.searchParams.get('error_description');
    if (err) {
      if (err === 'access_denied') {
        throw new AuthServiceError('CANCELLED', 'Вход через Microsoft отменён пользователем.');
      }
      throw new AuthServiceError('UNKNOWN', errDesc || `Ошибка OAuth Microsoft: ${err}`);
    }

    const code = parsed.searchParams.get('code');
    if (!code) {
      throw new AuthServiceError(
        'UNKNOWN',
        'В ссылке отсутствует параметр code. Скопируйте полный адрес из адресной строки после входа Microsoft.'
      );
    }
    return code;
  }

  return trimmed;
}

function openMicrosoftOAuthCodeWindow(parentWindow: BrowserWindow | null): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const isLinux = process.platform === 'linux';
    const authUrl = getMicrosoftAuthorizeUrl();
    const userAgent = getAuthBrowserUserAgent();

    const authWindow = new BrowserWindow({
      width: 520,
      height: 680,
      minWidth: 420,
      minHeight: 540,
      center: true,
      show: true,
      resizable: true,
      autoHideMenuBar: true,
      backgroundColor: '#16181c',
      title: 'Вход через Microsoft / Mojang — 22Craft',
      ...(!isLinux
        ? {
            minimizable: false,
            maximizable: false,
            ...(parentWindow && !parentWindow.isDestroyed()
              ? { parent: parentWindow, modal: false }
              : {})
          }
        : {}),
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: !isLinux,
        partition: `ms-auth-${Date.now()}`
      }
    });

    activeMicrosoftAuthWindow = authWindow;
    authWindow.webContents.setUserAgent(userAgent);

    authWindow.once('ready-to-show', () => {
      if (!authWindow.isDestroyed()) {
        authWindow.show();
        authWindow.focus();
      }
    });

    const cleanupAndResolve = (code: string): void => {
      if (settled) return;
      settled = true;
      activeMicrosoftAuthWindow = null;
      if (!authWindow.isDestroyed()) {
        authWindow.close();
      }
      resolve(code);
    };

    const cleanupAndReject = (error: AuthServiceError): void => {
      if (settled) return;
      settled = true;
      activeMicrosoftAuthWindow = null;
      if (!authWindow.isDestroyed()) {
        authWindow.close();
      }
      reject(error);
    };

    const inspectRedirectUrl = (targetUrl: string): boolean => {
      if (!targetUrl.startsWith(MICROSOFT_REDIRECT_URI)) {
        return false;
      }

      try {
        const parsed = new URL(targetUrl);
        const code = parsed.searchParams.get('code');
        const err = parsed.searchParams.get('error');
        const errDesc = parsed.searchParams.get('error_description');

        if (code) {
          cleanupAndResolve(code);
          return true;
        }
        if (err) {
          if (err === 'access_denied') {
            cleanupAndReject(
              new AuthServiceError('CANCELLED', 'Вход через Microsoft отменён пользователем.')
            );
          } else {
            cleanupAndReject(
              new AuthServiceError('UNKNOWN', errDesc || `Ошибка OAuth Microsoft: ${err}`)
            );
          }
          return true;
        }
      } catch {
        // Ignore malformed URLs
      }

      return false;
    };

    authWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (
        url.startsWith('https://login.live.com/') ||
        url.startsWith('https://account.live.com/') ||
        url.startsWith('https://signup.live.com/') ||
        url.startsWith('https://login.microsoftonline.com/') ||
        url.startsWith('https://login.microsoft.com/') ||
        url.startsWith('https://account.microsoft.com/') ||
        url.startsWith('https://login.windows.net/')
      ) {
        void authWindow.loadURL(url, { userAgent });
      } else if (url.startsWith('https://') || url.startsWith('http://')) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    authWindow.webContents.on('will-redirect', (event, targetUrl) => {
      if (inspectRedirectUrl(targetUrl)) {
        event.preventDefault();
      }
    });

    authWindow.webContents.on('will-navigate', (event, targetUrl) => {
      if (inspectRedirectUrl(targetUrl)) {
        event.preventDefault();
      }
    });

    authWindow.webContents.on('did-redirect-navigation', (_event, targetUrl) => {
      inspectRedirectUrl(targetUrl);
    });

    authWindow.webContents.on('did-navigate', (_event, targetUrl) => {
      inspectRedirectUrl(targetUrl);
    });

    authWindow.webContents.on('did-navigate-in-page', (_event, targetUrl) => {
      inspectRedirectUrl(targetUrl);
    });

    authWindow.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3 || settled) return;
        if (validatedURL.startsWith(MICROSOFT_REDIRECT_URI)) return;
        cleanupAndReject(
          new AuthServiceError(
            'NETWORK_ERROR',
            `Не удалось открыть страницу входа Microsoft (${errorDescription || errorCode}). Проверьте интернет-соединение.`
          )
        );
      }
    );

    authWindow.webContents.on('render-process-gone', (_event, details) => {
      if (settled) return;
      cleanupAndReject(
        new AuthServiceError(
          'UNKNOWN',
          `Встроенное окно авторизации Microsoft завершилось с ошибкой (${details.reason}). Попробуйте войти через внешний браузер.`
        )
      );
    });

    authWindow.on('closed', () => {
      if (activeMicrosoftAuthWindow === authWindow) {
        activeMicrosoftAuthWindow = null;
      }
      if (!settled) {
        settled = true;
        reject(
          new AuthServiceError(
            'CANCELLED',
            'Вход через Microsoft отменён: окно авторизации закрыто.'
          )
        );
      }
    });

    void authWindow.loadURL(authUrl, { userAgent }).catch((error) => {
      if (!settled) {
        cleanupAndReject(
          new AuthServiceError(
            'NETWORK_ERROR',
            `Ошибка загрузки окна входа Microsoft: ${describeErrorCause(error)}`,
            error
          )
        );
      }
    });
  });
}

function toErrorResult(error: unknown): AuthLoginResult {
  const state = getAccountsState();
  if (error instanceof AuthServiceError) {
    return {
      ok: false,
      state,
      errorCode: error.code,
      errorMessage: error.message
    };
  }
  if (isNetworkError(error)) {
    return {
      ok: false,
      state,
      errorCode: 'NETWORK_ERROR',
      errorMessage:
        'Ошибка сети при выполнении авторизации. Проверьте подключение к интернету.'
    };
  }
  return {
    ok: false,
    state,
    errorCode: 'UNKNOWN',
    errorMessage: describeErrorCause(error)
  };
}

export async function loginWithMicrosoft(
  parentWindow: BrowserWindow | null
): Promise<AuthLoginResult> {
  if (activeMicrosoftLoginPromise) {
    if (activeMicrosoftAuthWindow && !activeMicrosoftAuthWindow.isDestroyed()) {
      activeMicrosoftAuthWindow.focus();
    }
    return activeMicrosoftLoginPromise;
  }

  activeMicrosoftLoginPromise = (async (): Promise<AuthLoginResult> => {
    try {
      logLauncher('Открыто окно авторизации Microsoft / Mojang...');
      const authCode = await openMicrosoftOAuthCodeWindow(parentWindow);
      const tokens = await exchangeMicrosoftCodeForTokens(authCode);
      const profile = await completeMicrosoftAuthPipeline(tokens.accessToken, tokens.refreshToken);
      const { state, account } = upsertAccountProfile(profile, true);
      logLauncher(`Успешный вход Microsoft: ${account.username} [${account.uuid}]`);
      return {
        ok: true,
        account,
        state
      };
    } catch (error) {
      const result = toErrorResult(error);
      if (result.errorCode === 'CANCELLED') {
        logLauncher(result.errorMessage ?? 'Вход через Microsoft отменён.', 'warn');
      } else {
        logLauncher(`Ошибка входа Microsoft: ${result.errorMessage}`, 'error');
      }
      return result;
    } finally {
      activeMicrosoftLoginPromise = null;
    }
  })();

  return activeMicrosoftLoginPromise;
}

export async function loginWithMicrosoftRedirectInput(
  redirectUrlOrCode: string
): Promise<AuthLoginResult> {
  try {
    const authCode = extractMicrosoftAuthCodeFromRedirectOrCode(redirectUrlOrCode);
    const tokens = await exchangeMicrosoftCodeForTokens(authCode);
    const profile = await completeMicrosoftAuthPipeline(tokens.accessToken, tokens.refreshToken);
    const { state, account } = upsertAccountProfile(profile, true);
    logLauncher(`Успешный вход Microsoft (через внешний браузер): ${account.username} [${account.uuid}]`);
    return {
      ok: true,
      account,
      state
    };
  } catch (error) {
    const result = toErrorResult(error);
    if (result.errorCode === 'CANCELLED') {
      logLauncher(result.errorMessage ?? 'Вход через Microsoft отменён.', 'warn');
    } else {
      logLauncher(`Ошибка входа Microsoft (внешний браузер): ${result.errorMessage}`, 'error');
    }
    return result;
  }
}

interface ElyByAuthResponse {
  accessToken?: string;
  clientToken?: string;
  selectedProfile?: {
    id?: string;
    name?: string;
  };
  availableProfiles?: Array<{
    id?: string;
    name?: string;
  }>;
  error?: string;
  errorMessage?: string;
}

export async function loginWithElyBy(req: ElyByLoginRequest): Promise<AuthLoginResult> {
  const login = typeof req?.login === 'string' ? req.login.trim() : '';
  const password = typeof req?.password === 'string' ? req.password : '';
  const totpCode = typeof req?.totpCode === 'string' ? req.totpCode.trim() : '';

  if (!login || !password) {
    return {
      ok: false,
      state: getAccountsState(),
      errorCode: 'INVALID_CREDENTIALS',
      errorMessage: 'Введите логин (или email) и пароль от аккаунта Ely.by.'
    };
  }

  try {
    const clientToken = randomUUID();
    const passwordPayload = totpCode.length > 0 ? `${password}:${totpCode}` : password;

    const res = await fetchJsonSafe<ElyByAuthResponse>(`${ELYBY_AUTHSERVER_URL}/auth/authenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: login,
        password: passwordPayload,
        clientToken,
        requestUser: true
      })
    });

    const selectedProfile = res.data?.selectedProfile ?? res.data?.availableProfiles?.[0];

    if (!res.ok || !res.data?.accessToken || !selectedProfile?.id || !selectedProfile?.name) {
      const errorName = res.data?.error ?? '';
      const errorMsg = res.data?.errorMessage ?? '';
      const isYggdrasilJson = res.data !== null && (Boolean(errorName) || Boolean(errorMsg));

      if (
        errorName === 'ForbiddenOperationException' &&
        /two[- ]?factor|totp|2fa/i.test(errorMsg)
      ) {
        throw new AuthServiceError(
          'TWO_FACTOR_REQUIRED',
          'Аккаунт Ely.by защищён двухфакторной аутентификацией (2FA). Введите 6-значный код из приложения.'
        );
      }

      if (
        res.status === 401 ||
        (res.status === 403 && isYggdrasilJson) ||
        /invalid credentials|invalid username|password/i.test(errorMsg)
      ) {
        throw new AuthServiceError(
          'INVALID_CREDENTIALS',
          totpCode.length > 0
            ? 'Неверный логин, пароль или код 2FA для Ely.by.'
            : 'Неверный логин (email) или пароль для Ely.by.'
        );
      }

      throw new AuthServiceError(
        'UNKNOWN',
        errorMsg || `Ошибка авторизации Ely.by (HTTP ${res.status}).`
      );
    }

    const profile: AccountProfile = {
      provider: 'elyby',
      username: selectedProfile.name,
      uuid: normalizeUuid(selectedProfile.id),
      accessToken: res.data.accessToken,
      refreshToken: res.data.clientToken || clientToken,
      expiresAt: parseJwtExpiresAtMs(res.data.accessToken, DEFAULT_ELYBY_SESSION_TTL_MS)
    };

    const { state, account } = upsertAccountProfile(profile, true);
    logLauncher(`Успешный вход Ely.by: ${account.username} [${account.uuid}]`);

    return {
      ok: true,
      account,
      state
    };
  } catch (error) {
    const result = toErrorResult(error);
    if (result.errorCode === 'TWO_FACTOR_REQUIRED') {
      logLauncher('Ely.by запросил код двухфакторной аутентификации (2FA).', 'warn');
    } else {
      logLauncher(`Ошибка входа Ely.by: ${result.errorMessage}`, 'error');
    }
    return result;
  }
}

async function ensureMicrosoftAccountValid(profile: AccountProfile): Promise<AccountProfile> {
  const needsRefresh =
    !profile.accessToken || Date.now() >= profile.expiresAt - TOKEN_REFRESH_BUFFER_MS;

  if (!needsRefresh) {
    return profile;
  }

  logLauncher(`Обновление токена Microsoft для ${profile.username}...`);
  const refreshedOAuth = await refreshMicrosoftOAuthToken(profile.refreshToken);
  const refreshedProfile = await completeMicrosoftAuthPipeline(
    refreshedOAuth.accessToken,
    refreshedOAuth.refreshToken
  );
  upsertAccountProfile(refreshedProfile, false);
  logLauncher(`Токен Microsoft для ${refreshedProfile.username} успешно обновлён`);
  return refreshedProfile;
}

async function ensureElyByAccountValid(profile: AccountProfile): Promise<AccountProfile> {
  const hasToken = Boolean(profile.accessToken && profile.refreshToken);
  if (!hasToken) {
    throw new AuthServiceError(
      'SESSION_EXPIRED',
      'Сохранённая сессия Ely.by повреждена. Войдите в аккаунт Ely.by повторно.'
    );
  }

  const nearExpiry = Date.now() >= profile.expiresAt - TOKEN_REFRESH_BUFFER_MS;
  if (!nearExpiry) {
    const validateRes = await fetchJsonSafe<ElyByAuthResponse>(`${ELYBY_AUTHSERVER_URL}/auth/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accessToken: profile.accessToken,
        clientToken: profile.refreshToken
      })
    });

    if (validateRes.ok) {
      return profile;
    }
  }

  logLauncher(`Обновление сессии Ely.by для ${profile.username}...`);
  const refreshRes = await fetchJsonSafe<ElyByAuthResponse>(`${ELYBY_AUTHSERVER_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accessToken: profile.accessToken,
      clientToken: profile.refreshToken,
      requestUser: true
    })
  });

  if (!refreshRes.ok || !refreshRes.data?.accessToken) {
    if (refreshRes.status === 401 || refreshRes.status === 403 || refreshRes.status === 400) {
      throw new AuthServiceError(
        'SESSION_EXPIRED',
        'Сессия Ely.by истекла или была завершена. Войдите в аккаунт Ely.by повторно.'
      );
    }
    throw new AuthServiceError(
      'UNKNOWN',
      refreshRes.data?.errorMessage || `Не удалось обновить сессию Ely.by (HTTP ${refreshRes.status}).`
    );
  }

  const updatedProfile: AccountProfile = {
    provider: 'elyby',
    username: refreshRes.data.selectedProfile?.name || profile.username,
    uuid: refreshRes.data.selectedProfile?.id
      ? normalizeUuid(refreshRes.data.selectedProfile.id)
      : profile.uuid,
    accessToken: refreshRes.data.accessToken,
    refreshToken: refreshRes.data.clientToken || profile.refreshToken,
    expiresAt: parseJwtExpiresAtMs(refreshRes.data.accessToken, DEFAULT_ELYBY_SESSION_TTL_MS)
  };

  upsertAccountProfile(updatedProfile, false);
  logLauncher(`Сессия Ely.by для ${updatedProfile.username} успешно обновлена`);
  return updatedProfile;
}

export async function ensureValidAccountForLaunch(): Promise<AccountProfile> {
  const activeProfile = getActiveAccountProfile();
  if (!activeProfile) {
    throw new AuthServiceError(
      'SESSION_EXPIRED',
      'Аккаунт не выбран. Войдите через Microsoft или Ely.by перед запуском игры.'
    );
  }

  if (activeProfile.provider === 'microsoft') {
    return ensureMicrosoftAccountValid(activeProfile);
  }

  return ensureElyByAccountValid(activeProfile);
}
