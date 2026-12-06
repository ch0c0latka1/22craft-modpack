import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { resolveEffectiveNeoForgeVersion } from '@shared/constants';
import { IPC_CHANNELS } from '@shared/ipc';
import type {
  AccountsState,
  ElyByLoginRequest,
  GameStateEvent,
  InstallClientRequest,
  LauncherSettings,
  ModpackSyncRequest,
  ProgressEvent,
  ToggleClientModsRequest
} from '@shared/types';
import {
  getAccountsState,
  removeAccount,
  setActiveAccount
} from './services/account-store';
import {
  getMicrosoftAuthorizeUrl,
  loginWithElyBy,
  loginWithMicrosoft,
  loginWithMicrosoftRedirectInput
} from './services/auth-service';
import {
  checkForLauncherUpdates,
  getUpdaterState,
  quitAndInstallLauncherUpdate
} from './services/auto-updater';
import {
  getClientModsState,
  toggleClientMods
} from './services/client-mods-manager';
import {
  getRunningGameState,
  killRunningGame,
  launchModpackGame
} from './services/game-launcher';
import { checkJava21, ensureJava21 } from './services/java-manager';
import { ensureClientInstalled } from './services/mc-installer';
import {
  fetchManifest,
  getModpackStateSummary,
  syncModpack
} from './services/modpack-sync';
import { getSettings, getSystemInfo, resetSettings, updateSettings } from './store';
import { formatErrorDetails } from './utils/download';
import { clearLogHistory, getLogHistory, logLauncher, setLogWindowGetter } from './utils/logger';

export interface WindowControls {
  getMainWindow: () => BrowserWindow | null;
  hideMainWindow: () => void;
  showMainWindow: () => void;
}

export function registerIpcHandlers(controls: WindowControls): void {
  const { getMainWindow, hideMainWindow, showMainWindow } = controls;
  let activeBusyPromise: Promise<unknown> | null = null;

  setLogWindowGetter(getMainWindow);

  const sendToWindow = (channel: string, payload: unknown): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  };

  const emitProgress = (event: ProgressEvent): void => {
    sendToWindow(IPC_CHANNELS.EVENT_PROGRESS, event);
  };

  const emitGameState = (state: GameStateEvent): void => {
    sendToWindow(IPC_CHANNELS.EVENT_GAME_STATE, state);
  };

  const emitAccountsState = (state: AccountsState): void => {
    sendToWindow(IPC_CHANNELS.EVENT_ACCOUNTS_STATE, state);
  };

  const handleOperationError = (contextLabel: string, error: unknown): never => {
    const { isAggregate, items, summary } = formatErrorDetails(error);

    if (isAggregate) {
      logLauncher(`${contextLabel}: обнаружено ${items.length} ошибок (AggregateError):`, 'error');
      for (const item of items) {
        logLauncher(`  • ${item.formatted}`, 'error');
      }
    } else {
      logLauncher(`${contextLabel}: ${summary}`, 'error');
    }

    emitProgress({
      phase: 'error',
      message: `Ошибка: ${items[0]?.formatted ?? summary}`,
      percent: 0
    });

    throw new Error(summary);
  };

  const runExclusive = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (activeBusyPromise) {
      throw new Error('Уже выполняется проверка, установка или запуск игры.');
    }
    const task = fn();
    activeBusyPromise = task;
    try {
      return await task;
    } finally {
      activeBusyPromise = null;
    }
  };

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => {
    return getSettings();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_event, patch: Partial<LauncherSettings>) => {
    return updateSettings(patch);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_RESET, () => {
    logLauncher('Настройки лаунчера сброшены к значениям по умолчанию');
    return resetSettings();
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_INFO, () => {
    return getSystemInfo();
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_DIR, async (_event, targetPath: string) => {
    if (typeof targetPath !== 'string' || targetPath.trim().length === 0) {
      return { ok: false, error: 'Не указан путь к директории.' };
    }

    const resolvedPath = path.resolve(targetPath);
    try {
      await mkdir(resolvedPath, { recursive: true });
      const openError = await shell.openPath(resolvedPath);
      if (openError) {
        return { ok: false, error: openError };
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_PICK_DIR, async (_event, defaultPath?: string) => {
    const win = getMainWindow();
    const dialogOptions: Electron.OpenDialogOptions = {
      title: 'Выберите рабочую папку игры',
      properties: ['openDirectory', 'createDirectory'],
      ...(defaultPath ? { defaultPath: path.resolve(defaultPath) } : {})
    };

    const result = win
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    return result.filePaths[0];
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL, async (_event, rawUrl: string) => {
    if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
      return { ok: false, error: 'Не указана ссылка.' };
    }
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return { ok: false, error: 'Разрешены только HTTP/HTTPS ссылки.' };
      }
      await shell.openExternal(parsed.toString());
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNTS_GET_STATE, () => {
    return getAccountsState();
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNTS_LOGIN_MICROSOFT, async () => {
    const result = await loginWithMicrosoft(getMainWindow());
    if (result.state) {
      emitAccountsState(result.state);
    }
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNTS_GET_MICROSOFT_AUTH_URL, () => {
    return getMicrosoftAuthorizeUrl();
  });

  ipcMain.handle(
    IPC_CHANNELS.ACCOUNTS_COMPLETE_MICROSOFT_REDIRECT,
    async (_event, redirectUrlOrCode: string) => {
      const result = await loginWithMicrosoftRedirectInput(redirectUrlOrCode);
      if (result.state) {
        emitAccountsState(result.state);
      }
      return result;
    }
  );

  ipcMain.handle(IPC_CHANNELS.ACCOUNTS_LOGIN_ELYBY, async (_event, req: ElyByLoginRequest) => {
    const result = await loginWithElyBy(req);
    if (result.state) {
      emitAccountsState(result.state);
    }
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNTS_SET_ACTIVE, (_event, accountId: string) => {
    if (typeof accountId !== 'string' || accountId.trim().length === 0) {
      throw new Error('Не указан идентификатор аккаунта.');
    }
    const nextState = setActiveAccount(accountId);
    emitAccountsState(nextState);
    return nextState;
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNTS_REMOVE, (_event, accountId: string) => {
    if (typeof accountId !== 'string' || accountId.trim().length === 0) {
      throw new Error('Не указан идентификатор аккаунта.');
    }
    const nextState = removeAccount(accountId);
    emitAccountsState(nextState);
    return nextState;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
    getMainWindow()?.minimize();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, () => {
    getMainWindow()?.close();
  });

  ipcMain.handle(IPC_CHANNELS.JAVA_CHECK, () => {
    return checkJava21();
  });

  ipcMain.handle(IPC_CHANNELS.JAVA_ENSURE, async () => {
    try {
      return await runExclusive(() => ensureJava21(emitProgress));
    } catch (error) {
      return handleOperationError('Ошибка проверки/установки Java 21', error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.INSTALLER_ENSURE_CLIENT, async (_event, req: InstallClientRequest) => {
    if (!req?.neoforgeVersion || typeof req.neoforgeVersion !== 'string') {
      throw new Error('Не указана версия NeoForge.');
    }

    const settings = getSettings();
    try {
      return await runExclusive(() =>
        ensureClientInstalled({
          gameDir: settings.gameDir,
          neoforgeVersion: req.neoforgeVersion,
          forceVerify: Boolean(req.forceVerify),
          onProgress: emitProgress
        })
      );
    } catch (error) {
      return handleOperationError('Ошибка установки клиента', error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.MODPACK_GET_STATE, () => {
    const settings = getSettings();
    return getModpackStateSummary({
      gameDir: settings.gameDir,
      manifestUrl: settings.manifestUrl
    });
  });

  ipcMain.handle(IPC_CHANNELS.MODPACK_SYNC, async (_event, _req?: ModpackSyncRequest) => {
    const settings = getSettings();
    try {
      return await runExclusive(() =>
        syncModpack({
          gameDir: settings.gameDir,
          manifestUrl: settings.manifestUrl,
          onProgress: emitProgress
        })
      );
    } catch (error) {
      return handleOperationError('Ошибка синхронизации сборки', error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.MODPACK_VERIFY_ALL, async () => {
    const settings = getSettings();
    try {
      return await runExclusive(async () => {
        logLauncher('Запуск полной проверки целостности файлов...');
        emitProgress({
          phase: 'checking_modpack',
          message: 'Загрузка manifest.json для полной проверки...',
          percent: 0
        });

        const manifest = await fetchManifest(settings.manifestUrl);

        await ensureClientInstalled({
          gameDir: settings.gameDir,
          neoforgeVersion: resolveEffectiveNeoForgeVersion(manifest.neoforgeVersion),
          forceVerify: true,
          onProgress: emitProgress
        });

        return syncModpack({
          gameDir: settings.gameDir,
          manifestUrl: settings.manifestUrl,
          manifest,
          onProgress: emitProgress
        });
      });
    } catch (error) {
      return handleOperationError('Ошибка проверки целостности', error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.MODS_GET_CLIENT_STATE, () => {
    const settings = getSettings();
    return getClientModsState(settings.gameDir);
  });

  ipcMain.handle(
    IPC_CHANNELS.MODS_TOGGLE_CLIENT,
    async (_event, req: ToggleClientModsRequest) => {
      const settings = getSettings();
      if (!req || (req.action !== 'enable' && req.action !== 'disable')) {
        return {
          ok: false,
          error: 'Некорректное действие для клиентских модов.',
          changedFiles: 0,
          state: await getClientModsState(settings.gameDir)
        };
      }

      if (activeBusyPromise) {
        return {
          ok: false,
          error: getRunningGameState().running
            ? 'Сначала закройте игру'
            : 'Дождитесь завершения проверки или установки сборки.',
          changedFiles: 0,
          state: await getClientModsState(settings.gameDir)
        };
      }

      return toggleClientMods({
        gameDir: settings.gameDir,
        request: req
      });
    }
  );

  ipcMain.handle(IPC_CHANNELS.GAME_LAUNCH, async () => {
    const settings = getSettings();
    try {
      return await runExclusive(() =>
        launchModpackGame({
          settings,
          onProgress: emitProgress,
          onGameState: emitGameState,
          onAccountsUpdated: emitAccountsState,
          onHideWindow: hideMainWindow,
          onShowWindow: showMainWindow
        })
      );
    } catch (error) {
      return handleOperationError('Ошибка запуска игры', error);
    }
  });

  ipcMain.handle(IPC_CHANNELS.GAME_KILL, () => {
    return killRunningGame();
  });

  ipcMain.handle(IPC_CHANNELS.GAME_GET_STATE, () => {
    return getRunningGameState();
  });

  ipcMain.handle(IPC_CHANNELS.LOGS_GET_HISTORY, () => {
    return getLogHistory();
  });

  ipcMain.handle(IPC_CHANNELS.LOGS_CLEAR, () => {
    clearLogHistory();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATER_GET_STATE, () => {
    return getUpdaterState();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATER_CHECK, () => {
    return checkForLauncherUpdates(true);
  });

  ipcMain.handle(IPC_CHANNELS.UPDATER_QUIT_AND_INSTALL, () => {
    return quitAndInstallLauncherUpdate();
  });
}
