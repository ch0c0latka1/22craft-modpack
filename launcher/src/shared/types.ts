export type LauncherThemeId = 'emerald' | 'synthwave' | 'cyberpunk' | 'sunset' | 'ruby';

export type AccountProvider = 'microsoft' | 'elyby';

export interface AccountProfile {
  provider: AccountProvider;
  username: string;
  uuid: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface PublicAccountProfile {
  id: string;
  provider: AccountProvider;
  username: string;
  uuid: string;
  expiresAt: number;
}

export interface AccountsState {
  accounts: PublicAccountProfile[];
  activeAccountId: string | null;
}

export interface ElyByLoginRequest {
  login: string;
  password: string;
  totpCode?: string;
}

export type AuthErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'TWO_FACTOR_REQUIRED'
  | 'CANCELLED'
  | 'NO_MINECRAFT_LICENSE'
  | 'XBOX_ERROR'
  | 'NETWORK_ERROR'
  | 'SESSION_EXPIRED'
  | 'UNKNOWN';

export interface AuthLoginResult {
  ok: boolean;
  account?: PublicAccountProfile;
  state?: AccountsState;
  errorCode?: AuthErrorCode;
  errorMessage?: string;
}

export interface LauncherSettings {
  ramMb: number;
  gameDir: string;
  jvmArgs: string;
  manifestUrl: string;
  hideOnLaunch: boolean;
  autoConnectEnabled: boolean;
  autoConnectServer: string;
  theme: LauncherThemeId;
}

export interface SystemInfo {
  platform: string;
  arch: string;
  totalMemoryMb: number;
  recommendedMaxRamMb: number;
  defaultGameDir: string;
  appVersion: string;
}

export interface ModpackFileEntry {
  path: string;
  url: string;
  sha256: string;
  size: number;
}

export interface ModpackManifest {
  schemaVersion: 1;
  modpackName: string;
  modpackVersion: string;
  minecraftVersion: string;
  neoforgeVersion: string;
  generatedAt?: string;
  changelogUrl?: string;
  managedDirectories: string[];
  cleanupDirectories: string[];
  files: ModpackFileEntry[];
}

export type LauncherPhase =
  | 'idle'
  | 'preparing_auth'
  | 'checking_java'
  | 'downloading_java'
  | 'checking_minecraft'
  | 'installing_minecraft'
  | 'installing_neoforge'
  | 'checking_modpack'
  | 'syncing_modpack'
  | 'launching'
  | 'running'
  | 'error';

export interface ProgressEvent {
  phase: LauncherPhase;
  message: string;
  percent: number;
  completedBytes?: number;
  totalBytes?: number;
  currentItem?: number;
  totalItems?: number;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface LogEntry {
  id: number;
  timestamp: string;
  source: 'launcher' | 'stdout' | 'stderr';
  level: LogLevel;
  message: string;
}

export type JavaSource = 'local' | 'system' | 'downloaded';

export interface JavaInfo {
  found: boolean;
  path?: string;
  version?: string;
  major?: number;
  source?: JavaSource;
}

export interface InstallClientRequest {
  neoforgeVersion: string;
  forceVerify?: boolean;
}

export interface InstallClientResult {
  java: JavaInfo;
  minecraftVersion: string;
  neoforgeVersionId: string;
}

export type ModpackStatus = 'not_installed' | 'update_available' | 'ready' | 'offline';

export interface ModpackStateSummary {
  status: ModpackStatus;
  installedVersion: string | null;
  remoteManifest: ModpackManifest | null;
  changelog: string;
  missingOrOutdatedCount: number;
  extraModsCount: number;
  error?: string;
}

export interface ModpackSyncRequest {
  forceVerify?: boolean;
}

export interface ModpackSyncResult {
  manifest: ModpackManifest;
  verifiedFiles: number;
  downloadedFiles: number;
  downloadedBytes: number;
  removedMods: string[];
}

export interface GameLaunchResult {
  pid: number;
  provider: AccountProvider;
  uuid: string;
  nickname: string;
  neoforgeVersionId: string;
}

export interface GameStateEvent {
  running: boolean;
  pid?: number;
  exitCode?: number | null;
  crashReportLocation?: string;
}

export type LauncherUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'not_available'
  | 'error';

export interface LauncherUpdateState {
  status: LauncherUpdateStatus;
  currentVersion: string;
  availableVersion?: string;
  downloadPercent?: number;
  error?: string;
}

export type ClientModStatus = 'enabled' | 'disabled' | 'missing';

export interface ClientModItemState {
  id: string;
  name: string;
  description: string;
  status: ClientModStatus;
  activeFiles: string[];
  disabledFiles: string[];
  requiresModId?: string;
  requiresModName?: string;
  blockedByParent?: boolean;
}

export interface ClientModsState {
  modsDirExists: boolean;
  items: ClientModItemState[];
  enabledCount: number;
  disabledCount: number;
  missingCount: number;
  hasAnyEnabled: boolean;
  hasAnyDisabled: boolean;
}

export interface ToggleClientModsRequest {
  action: 'enable' | 'disable';
  modId?: string;
}

export interface ToggleClientModsResult {
  ok: boolean;
  error?: string;
  changedFiles: number;
  state: ClientModsState;
}



