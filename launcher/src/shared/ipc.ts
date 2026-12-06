import type {
  AccountsState,
  AuthLoginResult,
  ClientModsState,
  ElyByLoginRequest,
  GameLaunchResult,
  GameStateEvent,
  InstallClientRequest,
  InstallClientResult,
  JavaInfo,
  LauncherSettings,
  LauncherUpdateState,
  LogEntry,
  ModpackStateSummary,
  ModpackSyncRequest,
  ModpackSyncResult,
  ProgressEvent,
  SystemInfo,
  ToggleClientModsRequest,
  ToggleClientModsResult
} from './types';

export const IPC_CHANNELS = {
  SETTINGS_GET: 'launcher:settings:get',
  SETTINGS_UPDATE: 'launcher:settings:update',
  SETTINGS_RESET: 'launcher:settings:reset',
  SYSTEM_INFO: 'launcher:system:info',
  SYSTEM_OPEN_DIR: 'launcher:system:open-dir',
  SYSTEM_PICK_DIR: 'launcher:system:pick-dir',
  SYSTEM_OPEN_EXTERNAL: 'launcher:system:open-external',
  WINDOW_MINIMIZE: 'launcher:window:minimize',
  WINDOW_CLOSE: 'launcher:window:close',
  ACCOUNTS_GET_STATE: 'launcher:accounts:get-state',
  ACCOUNTS_LOGIN_MICROSOFT: 'launcher:accounts:login-microsoft',
  ACCOUNTS_GET_MICROSOFT_AUTH_URL: 'launcher:accounts:get-microsoft-auth-url',
  ACCOUNTS_COMPLETE_MICROSOFT_REDIRECT: 'launcher:accounts:complete-microsoft-redirect',
  ACCOUNTS_LOGIN_ELYBY: 'launcher:accounts:login-elyby',
  ACCOUNTS_SET_ACTIVE: 'launcher:accounts:set-active',
  ACCOUNTS_REMOVE: 'launcher:accounts:remove',
  JAVA_CHECK: 'launcher:java:check',
  JAVA_ENSURE: 'launcher:java:ensure',
  INSTALLER_ENSURE_CLIENT: 'launcher:installer:ensure-client',
  MODPACK_GET_STATE: 'launcher:modpack:get-state',
  MODPACK_SYNC: 'launcher:modpack:sync',
  MODPACK_VERIFY_ALL: 'launcher:modpack:verify-all',
  MODS_GET_CLIENT_STATE: 'launcher:mods:get-client-state',
  MODS_TOGGLE_CLIENT: 'launcher:mods:toggle-client',
  GAME_LAUNCH: 'launcher:game:launch',
  GAME_KILL: 'launcher:game:kill',
  GAME_GET_STATE: 'launcher:game:get-state',
  LOGS_GET_HISTORY: 'launcher:logs:get-history',
  LOGS_CLEAR: 'launcher:logs:clear',
  UPDATER_GET_STATE: 'launcher:updater:get-state',
  UPDATER_CHECK: 'launcher:updater:check',
  UPDATER_QUIT_AND_INSTALL: 'launcher:updater:quit-and-install',
  EVENT_PROGRESS: 'launcher:event:progress',
  EVENT_LOG: 'launcher:event:log',
  EVENT_GAME_STATE: 'launcher:event:game-state',
  EVENT_UPDATER_STATE: 'launcher:event:updater-state',
  EVENT_ACCOUNTS_STATE: 'launcher:event:accounts-state'
} as const;

export interface LauncherApi {
  settings: {
    get: () => Promise<LauncherSettings>;
    update: (patch: Partial<LauncherSettings>) => Promise<LauncherSettings>;
    reset: () => Promise<LauncherSettings>;
  };
  system: {
    getInfo: () => Promise<SystemInfo>;
    openDir: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
    pickDir: (defaultPath?: string) => Promise<string | null>;
    openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  };
  window: {
    minimize: () => Promise<void>;
    close: () => Promise<void>;
  };
  accounts: {
    getState: () => Promise<AccountsState>;
    loginMicrosoft: () => Promise<AuthLoginResult>;
    getMicrosoftAuthUrl: () => Promise<string>;
    completeMicrosoftRedirect: (redirectUrlOrCode: string) => Promise<AuthLoginResult>;
    loginElyBy: (req: ElyByLoginRequest) => Promise<AuthLoginResult>;
    setActive: (accountId: string) => Promise<AccountsState>;
    remove: (accountId: string) => Promise<AccountsState>;
  };
  java: {
    check: () => Promise<JavaInfo>;
    ensure: () => Promise<JavaInfo>;
  };
  installer: {
    ensureClient: (req: InstallClientRequest) => Promise<InstallClientResult>;
  };
  modpack: {
    getState: () => Promise<ModpackStateSummary>;
    sync: (req?: ModpackSyncRequest) => Promise<ModpackSyncResult>;
    verifyAll: () => Promise<ModpackSyncResult>;
  };
  mods: {
    getClientState: () => Promise<ClientModsState>;
    toggleClient: (req: ToggleClientModsRequest) => Promise<ToggleClientModsResult>;
  };
  game: {
    launch: () => Promise<GameLaunchResult>;
    kill: () => Promise<boolean>;
    getState: () => Promise<GameStateEvent>;
  };
  logs: {
    getHistory: () => Promise<LogEntry[]>;
    clear: () => Promise<void>;
  };
  updater: {
    getState: () => Promise<LauncherUpdateState>;
    check: () => Promise<LauncherUpdateState>;
    quitAndInstall: () => Promise<void>;
  };
  events: {
    onProgress: (listener: (event: ProgressEvent) => void) => () => void;
    onLog: (listener: (entry: LogEntry) => void) => () => void;
    onGameState: (listener: (state: GameStateEvent) => void) => () => void;
    onUpdaterState: (listener: (state: LauncherUpdateState) => void) => () => void;
    onAccountsState: (listener: (state: AccountsState) => void) => () => void;
  };
}
