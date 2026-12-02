export type LauncherThemeId = 'emerald' | 'synthwave' | 'cyberpunk' | 'sunset' | 'ruby';

export interface LauncherSettings {
  nickname: string;
  ramMb: number;
  gameDir: string;
  jvmArgs: string;
  manifestUrl: string;
  hideOnLaunch: boolean;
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



