import type { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createMinecraftProcessWatcher, launch, MinecraftFolder, Version } from '@xmcl/core';
import { APP_NAME, MIN_RAM_MB, NICKNAME_REGEX } from '@shared/constants';
import type {
  GameLaunchResult,
  GameStateEvent,
  LauncherSettings,
  ProgressEvent
} from '@shared/types';
import { clampRamMb } from '../store';
import { appendLog, classifyLogLevel, logLauncher } from '../utils/logger';
import { ensureClientInstalled } from './mc-installer';
import { fetchManifest, syncModpack } from './modpack-sync';

let activeProcess: ChildProcess | null = null;

export function createOfflineUuid(nickname: string): string {
  const digest = createHash('md5').update(`OfflinePlayer:${nickname}`, 'utf8').digest();
  digest[6] = (digest[6] & 0x0f) | 0x30; // UUID version 3
  digest[8] = (digest[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = digest.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function splitJvmArgs(rawArgs: string): string[] {
  const args: string[] = [];
  const regex = /[^\s"']+|"([^"]*)"|'([^']*)'/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(rawArgs)) !== null) {
    const token = match[1] ?? match[2] ?? match[0];
    if (token.startsWith('-Xmx') || token.startsWith('-Xms')) {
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
  onHideWindow?: () => void;
  onShowWindow?: () => void;
}): Promise<GameLaunchResult> {
  const { settings, onProgress, onGameState, onHideWindow, onShowWindow } = params;

  if (activeProcess && activeProcess.exitCode === null) {
    throw new Error('Игра уже запущена.');
  }

  const nickname = settings.nickname.trim();
  if (!NICKNAME_REGEX.test(nickname)) {
    throw new Error(
      'Некорректный никнейм. Используйте от 3 до 16 символов: латинские буквы, цифры и _.'
    );
  }

  logLauncher(`Подготовка к запуску игры для игрока ${nickname}...`);

  onProgress({
    phase: 'checking_modpack',
    message: 'Получение manifest.json с GitHub...',
    percent: 0
  });

  const manifest = await fetchManifest(settings.manifestUrl);

  const installResult = await ensureClientInstalled({
    gameDir: settings.gameDir,
    neoforgeVersion: manifest.neoforgeVersion,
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

  const uuid = createOfflineUuid(nickname);
  const mcFolder = MinecraftFolder.from(settings.gameDir);
  const resolvedVersion = await Version.parse(mcFolder, installResult.neoforgeVersionId);
  const extraJVMArgs = splitJvmArgs(settings.jvmArgs);
  const maxMemory = clampRamMb(settings.ramMb);
  const minMemory = Math.min(maxMemory, MIN_RAM_MB);

  logLauncher(
    `Запуск ${manifest.modpackName} v${manifest.modpackVersion} (${installResult.neoforgeVersionId}) — игрок ${nickname} [${uuid}], ОЗУ ${minMemory}–${maxMemory} МБ`
  );

  const child = await launch({
    gamePath: settings.gameDir,
    resourcePath: settings.gameDir,
    javaPath: installResult.java.path,
    version: resolvedVersion,
    gameProfile: {
      id: uuid,
      name: nickname
    },
    accessToken: '0',
    userType: 'mojang',
    launcherName: APP_NAME,
    launcherBrand: '22Craft',
    minMemory,
    maxMemory,
    extraJVMArgs
  });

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
    uuid,
    nickname,
    neoforgeVersionId: installResult.neoforgeVersionId
  };
}
