import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS, type LauncherApi } from '@shared/ipc';
import type {
  AccountsState,
  ElyByLoginRequest,
  GameStateEvent,
  InstallClientRequest,
  LauncherSettings,
  LauncherUpdateState,
  LogEntry,
  ModpackSyncRequest,
  ProgressEvent,
  ToggleClientModsRequest
} from '@shared/types';

function subscribeEvent<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const launcherApi: LauncherApi = {
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (patch: Partial<LauncherSettings>) =>
      ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
    reset: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_RESET)
  },
  system: {
    getInfo: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_INFO),
    openDir: (targetPath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_DIR, targetPath),
    pickDir: (defaultPath?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_PICK_DIR, defaultPath),
    openExternal: (url: string) => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL, url)
  },
  window: {
    minimize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE)
  },
  accounts: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNTS_GET_STATE),
    loginMicrosoft: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNTS_LOGIN_MICROSOFT),
    getMicrosoftAuthUrl: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNTS_GET_MICROSOFT_AUTH_URL),
    completeMicrosoftRedirect: (redirectUrlOrCode: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ACCOUNTS_COMPLETE_MICROSOFT_REDIRECT, redirectUrlOrCode),
    loginElyBy: (req: ElyByLoginRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.ACCOUNTS_LOGIN_ELYBY, req),
    setActive: (accountId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ACCOUNTS_SET_ACTIVE, accountId),
    remove: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNTS_REMOVE, accountId)
  },
  java: {
    check: () => ipcRenderer.invoke(IPC_CHANNELS.JAVA_CHECK),
    ensure: () => ipcRenderer.invoke(IPC_CHANNELS.JAVA_ENSURE)
  },
  installer: {
    ensureClient: (req: InstallClientRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.INSTALLER_ENSURE_CLIENT, req)
  },
  modpack: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.MODPACK_GET_STATE),
    sync: (req?: ModpackSyncRequest) => ipcRenderer.invoke(IPC_CHANNELS.MODPACK_SYNC, req),
    verifyAll: () => ipcRenderer.invoke(IPC_CHANNELS.MODPACK_VERIFY_ALL)
  },
  mods: {
    getClientState: () => ipcRenderer.invoke(IPC_CHANNELS.MODS_GET_CLIENT_STATE),
    toggleClient: (req: ToggleClientModsRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.MODS_TOGGLE_CLIENT, req)
  },
  game: {
    launch: () => ipcRenderer.invoke(IPC_CHANNELS.GAME_LAUNCH),
    kill: () => ipcRenderer.invoke(IPC_CHANNELS.GAME_KILL),
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.GAME_GET_STATE)
  },
  logs: {
    getHistory: () => ipcRenderer.invoke(IPC_CHANNELS.LOGS_GET_HISTORY),
    clear: () => ipcRenderer.invoke(IPC_CHANNELS.LOGS_CLEAR)
  },
  updater: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_GET_STATE),
    check: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_CHECK),
    quitAndInstall: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_QUIT_AND_INSTALL)
  },
  events: {
    onProgress: (listener: (event: ProgressEvent) => void) =>
      subscribeEvent(IPC_CHANNELS.EVENT_PROGRESS, listener),
    onLog: (listener: (entry: LogEntry) => void) =>
      subscribeEvent(IPC_CHANNELS.EVENT_LOG, listener),
    onGameState: (listener: (state: GameStateEvent) => void) =>
      subscribeEvent(IPC_CHANNELS.EVENT_GAME_STATE, listener),
    onUpdaterState: (listener: (state: LauncherUpdateState) => void) =>
      subscribeEvent(IPC_CHANNELS.EVENT_UPDATER_STATE, listener),
    onAccountsState: (listener: (state: AccountsState) => void) =>
      subscribeEvent(IPC_CHANNELS.EVENT_ACCOUNTS_STATE, listener)
  }
};

contextBridge.exposeInMainWorld('launcher', launcherApi);
