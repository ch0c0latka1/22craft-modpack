import type { ChildProcess } from 'node:child_process';
import {
  createMinecraftProcessWatcher,
  launch,
  type LaunchOption,
  MinecraftFolder,
  Version
} from '@xmcl/core';
import {
  APP_NAME,
  AUTHLIB_INJECTOR_SERVER_ARG,
  MIN_RAM_MB,
  normalizeNeoForgeVersion,
  resolveEffectiveNeoForgeVersion
} from '@shared/constants';
import type {
  AccountsState,
  GameLaunchResult,
  GameStateEvent,
  LauncherSettings,
  ProgressEvent
} from '@shared/types';
import { clampRamMb } from '../store';
import { appendLog, classifyLogLevel, logLauncher } from '../utils/logger';
import { getAccountsState } from './account-store';
import { ensureValidAccountForLaunch } from './auth-service';
import { ensureAuthlibInjector } from './authlib-injector';
import { ensureClientInstalled } from './mc-installer';
import { fetchManifest, syncModpack } from './modpack-sync';

let activeProcess: ChildProcess | null = null;

function splitJvmArgs(rawArgs: string): string[] {
  const args: string[] = [];
  const regex = /[^\s"']+|"([^"]*)"|'([^']*)'/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(rawArgs)) !== null) {
    const token = match[1] ?? match[2] ?? match[0];
    if (token.startsWith('-Xmx') || token.startsWith('-Xms')) {
      continue;
    }
    if (token.toLowerCase().includes('authlib-injector')) {
      continue;
    }
    args.push(token);
  }

  return args;
}

function attachLineStream(
  stream: NodeJS.ReadableStream | null,
  source: 'stdout' | 'stderr'
): void {
  if (!stream) return;

  let buffer = '';
  stream.setEncoding('utf8');

  stream.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      if (line.trim().length === 0) continue;
      appendLog({
        source,
        level: classifyLogLevel(source, line),
        message: line
      });
    }
  });

  stream.on('end', () => {
    if (buffer.trim().length > 0) {
      appendLog({
        source,
        level: classifyLogLevel(source, buffer),
        message: buffer
      });
      buffer = '';
    }
  });
}

export function getRunningGameState(): GameStateEvent {
  if (activeProcess && activeProcess.exitCode === null && !activeProcess.killed) {
    return {
      running: true,
      pid: activeProcess.pid
    };
  }
  return { running: false };
}

export function killRunningGame(): boolean {
  if (!activeProcess || activeProcess.exitCode !== null) {
    activeProcess = null;
    return false;
  }
  logLauncher('Принудительное завершение процесса Minecraft...', 'warn');
  return activeProcess.kill('SIGTERM');
}

export async function launchModpackGame(params: {
  settings: LauncherSettings;
  onProgress: (event: ProgressEvent) => void;
  onGameState: (state: GameStateEvent) => void;
  onAccountsUpdated?: (state: AccountsState) => void;
  onHideWindow?: () => void;
  onShowWindow?: () => void;
}): Promise<GameLaunchResult> {
  const { settings, onProgress, onGameState, onAccountsUpdated, onHideWindow, onShowWindow } =
    params;

  if (activeProcess && activeProcess.exitCode === null) {
    throw new Error('Игра уже запущена.');
  }

  onProgress({
    phase: 'preparing_auth',
    message: 'Проверка активного аккаунта и сессии...',
    percent: 0
  });

  const account = await ensureValidAccountForLaunch();
  onAccountsUpdated?.(getAccountsState());

  let authlibInjectorJarPath: string | undefined;
  if (account.provider === 'elyby') {
    authlibInjectorJarPath = await ensureAuthlibInjector(onProgress);
  }

  const nickname = account.username;
  const uuid = account.uuid;
  const providerLabel = account.provider === 'microsoft' ? 'Microsoft' : 'Ely.by';

  logLauncher(`Подготовка к запуску игры для игрока ${nickname} (${providerLabel})...`);

  onProgress({
    phase: 'checking_modpack',
    message: 'Получение manifest.json с GitHub...',
    percent: 0
  });

  const manifest = await fetchManifest(settings.manifestUrl);
  const effectiveNeoForgeVersion = resolveEffectiveNeoForgeVersion(manifest.neoforgeVersion);
  if (effectiveNeoForgeVersion !== normalizeNeoForgeVersion(manifest.neoforgeVersion)) {
    logLauncher(
      `Целевая версия NeoForge обновлена с ${manifest.neoforgeVersion} на ${effectiveNeoForgeVersion}`
    );
  }

  const installResult = await ensureClientInstalled({
    gameDir: settings.gameDir,
    neoforgeVersion: effectiveNeoForgeVersion,
    forceVerify: false,
    onProgress
  });

  if (!installResult.java.path) {
    throw new Error('Не найден исполняемый файл Java 21.');
  }

  await syncModpack({
    gameDir: settings.gameDir,
    manifestUrl: settings.manifestUrl,
    manifest,
    onProgress
  });

  onProgress({
    phase: 'launching',
    message: 'Подготовка аргументов запуска Minecraft...',
    percent: 95
  });

  const mcFolder = MinecraftFolder.from(settings.gameDir);
  const resolvedVersion = await Version.parse(mcFolder, installResult.neoforgeVersionId);
  const extraJVMArgs = splitJvmArgs(settings.jvmArgs);
  const maxMemory = clampRamMb(settings.ramMb);
  const minMemory = Math.min(maxMemory, MIN_RAM_MB);

  logLauncher(
    `Запуск ${manifest.modpackName} v${manifest.modpackVersion} (${installResult.neoforgeVersionId}) — игрок ${nickname} [${uuid}] (${providerLabel}), ОЗУ ${minMemory}–${maxMemory} МБ`
  );

  const autoConnectServer = settings.autoConnectServer.trim();
  if (settings.autoConnectEnabled && autoConnectServer.length > 0) {
    logLauncher(`Автовход на сервер при загрузке игры: ${autoConnectServer}`);
  } else if (settings.autoConnectEnabled) {
    logLauncher(
      'Автовход на сервер включён, но IP-адрес сервера не указан — запуск в главное меню.',
      'warn'
    );
  }

  // @xmcl/core runtime supports and defaults to 'msa', though LaunchOption['userType'] narrows to 'mojang' | 'legacy'
  const userType = (
    account.provider === 'microsoft' ? 'msa' : 'mojang'
  ) as LaunchOption['userType'];

  const launchOptions: LaunchOption = {
    gamePath: settings.gameDir,
    resourcePath: settings.gameDir,
    javaPath: installResult.java.path,
    version: resolvedVersion,
    gameProfile: {
      id: uuid,
      name: nickname
    },
    accessToken: account.accessToken,
    userType,
    launcherName: APP_NAME,
    launcherBrand: '22Craft',
    minMemory,
    maxMemory,
    extraJVMArgs,
    ...(settings.autoConnectEnabled && autoConnectServer.length > 0
      ? { quickPlayMultiplayer: autoConnectServer }
      : {}),
    ...(account.provider === 'elyby' && authlibInjectorJarPath
      ? {
          yggdrasilAgent: {
            jar: authlibInjectorJarPath,
            server: AUTHLIB_INJECTOR_SERVER_ARG
          }
        }
      : {})
  };

  const child = await launch(launchOptions);

  activeProcess = child;

  attachLineStream(child.stdout, 'stdout');
  attachLineStream(child.stderr, 'stderr');

  let didHideWindow = false;
  let didRestoreWindow = false;

  const hideLauncherWindow = (): void => {
    if (!settings.hideOnLaunch || didHideWindow) return;
    didHideWindow = true;
    logLauncher('Окно лаунчера скрыто на время работы игры.');
    onHideWindow?.();
  };

  const restoreLauncherWindow = (): void => {
    if (!didHideWindow || didRestoreWindow) return;
    didRestoreWindow = true;
    logLauncher('Окно лаунчера восстановлено после завершения игры.');
    onShowWindow?.();
  };

  if (typeof child.pid === 'number' && child.pid > 0) {
    hideLauncherWindow();
  } else {
    child.once('spawn', hideLauncherWindow);
  }

  child.once('close', () => {
    restoreLauncherWindow();
  });

  const watcher = createMinecraftProcessWatcher(child);

  watcher.on('error', (error: unknown) => {
    activeProcess = null;
    restoreLauncherWindow();
    const msg = error instanceof Error ? error.message : String(error);
    logLauncher(`Ошибка процесса Minecraft: ${msg}`, 'error');
    onProgress({
      phase: 'error',
      message: `Ошибка запуска: ${msg}`,
      percent: 0
    });
    onGameState({ running: false, exitCode: 1 });
  });

  watcher.on('minecraft-exit', ({ code, crashReportLocation }) => {
    activeProcess = null;
    restoreLauncherWindow();
    if (code !== 0) {
      logLauncher(
        `Процесс Minecraft завершился с кодом ${code}.${crashReportLocation ? ` Краш-репорт: ${crashReportLocation}` : ''}`,
        'error'
      );
    } else {
      logLauncher('Игра корректно завершена (код 0).');
    }

    onProgress({
      phase: 'idle',
      message: 'Готово к запуску',
      percent: 0
    });
    onGameState({
      running: false,
      exitCode: code,
      crashReportLocation: crashReportLocation || undefined
    });
  });

  onProgress({
    phase: 'running',
    message: 'Minecraft запущен',
    percent: 100
  });

  const pid = child.pid ?? 0;
  onGameState({ running: true, pid });

  return {
    pid,
    provider: account.provider,
    uuid,
    nickname,
    neoforgeVersionId: installResult.neoforgeVersionId
  };
}
