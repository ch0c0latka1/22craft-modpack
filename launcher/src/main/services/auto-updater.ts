import { app, type BrowserWindow } from 'electron';
import electronUpdater, {
  type ProgressInfo,
  type UpdateDownloadedEvent,
  type UpdateInfo
} from 'electron-updater';
import { LAUNCHER_UPDATE_REPO } from '@shared/constants';
import { IPC_CHANNELS } from '@shared/ipc';
import type { LauncherUpdateState } from '@shared/types';
import { logLauncher } from '../utils/logger';

const { autoUpdater } = electronUpdater;

let initialized = false;
let installAfterDownload = false;
let getWindowRef: (() => BrowserWindow | null) | null = null;

let updaterState: LauncherUpdateState = {
  status: 'idle',
  currentVersion: app.getVersion()
};

function emitUpdaterState(patch: Partial<LauncherUpdateState>): LauncherUpdateState {
  updaterState = {
    ...updaterState,
    ...patch,
    currentVersion: app.getVersion()
  };

  const win = getWindowRef?.();
  if (win && !win.isDestroyed()) {
    win.webContents.send(IPC_CHANNELS.EVENT_UPDATER_STATE, updaterState);
  }

  return updaterState;
}

function formatUpdaterText(value: unknown): string {
  if (typeof value === 'string') return value.split('\n')[0].trim();
  if (value instanceof Error) return value.message.split('\n')[0].trim();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function summarizeUpdaterError(error: unknown): { concise: string; isMissingRelease: boolean } {
  const raw = error instanceof Error ? error.message : String(error);
  const firstLine = raw.split('\n')[0].trim();
  const is404 = /\b404\b|No published versions/i.test(raw);
  if (is404) {
    return {
      isMissingRelease: true,
      concise: `Релизы лаунчера в ${LAUNCHER_UPDATE_REPO.owner}/${LAUNCHER_UPDATE_REPO.repo} пока не опубликованы (HTTP 404).`
    };
  }
  return {
    isMissingRelease: false,
    concise: firstLine || 'Неизвестная ошибка автообновления'
  };
}

export function initAutoUpdater(getMainWindow: () => BrowserWindow | null): void {
  getWindowRef = getMainWindow;
  if (initialized) return;
  initialized = true;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = /-[0-9A-Za-z.-]+/.test(app.getVersion());
  autoUpdater.logger = {
    info: (msg) => {
      const text = formatUpdaterText(msg);
      if (text && !/Generated new staging user ID/i.test(text)) {
        logLauncher(`[Updater] ${text}`);
      }
    },
    warn: (msg) => logLauncher(`[Updater] ${formatUpdaterText(msg)}`, 'warn'),
    // Errors are logged cleanly via the 'error' event listener below without raw HTTP headers/cookies
    error: () => {}
  };

  autoUpdater.setFeedURL({
    provider: 'github',
    owner: LAUNCHER_UPDATE_REPO.owner,
    repo: LAUNCHER_UPDATE_REPO.repo
  });

  autoUpdater.on('checking-for-update', () => {
    logLauncher(
      `[Updater] Проверка обновлений лаунчера (${LAUNCHER_UPDATE_REPO.owner}/${LAUNCHER_UPDATE_REPO.repo})...`
    );
    emitUpdaterState({ status: 'checking', error: undefined });
  });

  autoUpdater.on('update-available', (info: UpdateInfo) => {
    logLauncher(`[Updater] Доступна новая версия лаунчера: v${info.version}`);
    emitUpdaterState({
      status: 'available',
      availableVersion: info.version,
      downloadPercent: 0,
      error: undefined
    });
  });

  autoUpdater.on('update-not-available', (info: UpdateInfo) => {
    logLauncher(`[Updater] Установлена актуальная версия лаунчера (v${info.version})`);
    emitUpdaterState({
      status: 'not_available',
      availableVersion: undefined,
      downloadPercent: undefined,
      error: undefined
    });
  });

  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    emitUpdaterState({
      status: 'downloading',
      downloadPercent: Math.max(0, Math.min(100, Math.round(progress.percent)))
    });
  });

  autoUpdater.on('update-downloaded', (event: UpdateDownloadedEvent) => {
    logLauncher(
      `[Updater] Обновление v${event.version} загружено и готово к установке.`
    );
    emitUpdaterState({
      status: 'downloaded',
      availableVersion: event.version,
      downloadPercent: 100,
      error: undefined
    });

    if (installAfterDownload) {
      installAfterDownload = false;
      setImmediate(() => {
        autoUpdater.quitAndInstall(true, true);
      });
    }
  });

  autoUpdater.on('error', (error: Error) => {
    const { concise, isMissingRelease } = summarizeUpdaterError(error);
    logLauncher(`[Updater] ${concise}`, isMissingRelease ? 'info' : 'warn');
    installAfterDownload = false;
    emitUpdaterState({
      status: isMissingRelease ? 'not_available' : 'error',
      error: isMissingRelease ? undefined : concise
    });
  });
}

export function getUpdaterState(): LauncherUpdateState {
  return { ...updaterState, currentVersion: app.getVersion() };
}

export async function checkForLauncherUpdates(manual = false): Promise<LauncherUpdateState> {
  if (!app.isPackaged) {
    if (manual) {
      logLauncher('[Updater] Автообновление работает только в собранной версии приложения.', 'warn');
    }
    return getUpdaterState();
  }

  try {
    await autoUpdater.checkForUpdates();
  } catch {
    // Error is already captured and formatted by the 'error' event listener
  }

  return getUpdaterState();
}

export async function quitAndInstallLauncherUpdate(): Promise<void> {
  if (!app.isPackaged) {
    logLauncher('[Updater] Перезапуск для обновления недоступен в dev-режиме.', 'warn');
    return;
  }

  if (updaterState.status === 'downloaded') {
    logLauncher(
      `[Updater] Перезапуск для установки 22Craft Launcher v${updaterState.availableVersion ?? ''}...`
    );
    setImmediate(() => {
      autoUpdater.quitAndInstall(true, true);
    });
    return;
  }

  if (updaterState.status === 'available' || updaterState.status === 'downloading') {
    installAfterDownload = true;
    logLauncher('[Updater] Обновление будет установлено автоматически сразу после окончания загрузки.');
    return;
  }

  installAfterDownload = true;
  await checkForLauncherUpdates(true);
}
