export const APP_NAME = '22Craft Launcher';
export const APP_USER_AGENT = '22Craft-Launcher/0.1.0-beta';
export const APP_DIR_NAME = '22craft-launcher';
export const LEGACY_APP_DIR_NAME = 'mc-custom-launcher';
export const MAX_MAIN_LOG_BUFFER = 500;

export const LAUNCHER_UPDATE_REPO = {
  owner: 'ch0c0latka1',
  repo: '22craft-modpack'
} as const;

export const TARGET_MINECRAFT_VERSION = '1.21.1';
export const REQUIRED_JAVA_MAJOR = 21;

export const NICKNAME_REGEX = /^[a-zA-Z0-9_]{3,16}$/;

/**
 * Raw GitHub URLs for modpack manifest and changelog.
 * Update OWNER/REPO/BRANCH to point to your modpack repository.
 */
export const DEFAULT_MANIFEST_URL =
  'https://raw.githubusercontent.com/ch0c0latka1/22craft-modpack/main/manifest.json';

export const DEFAULT_CHANGELOG_URL =
  'https://raw.githubusercontent.com/ch0c0latka1/22craft-modpack/main/changelog.md';

export const MANAGED_DIRECTORIES = [
  'mods',
  'config',
  'resourcepacks',
  'shaderpacks',
  'kubejs'
] as const;

export const CLEANUP_DIRECTORIES = ['mods'] as const;

/**
 * Tuned G1GC flags suitable for modded Minecraft 1.21.1 on Java 21.
 */
export const DEFAULT_JVM_ARGS = [
  '-XX:+UseG1GC',
  '-XX:+ParallelRefProcEnabled',
  '-XX:MaxGCPauseMillis=200',
  '-XX:+UnlockExperimentalVMOptions',
  '-XX:+DisableExplicitGC',
  '-XX:+AlwaysPreTouch',
  '-XX:G1NewSizePercent=30',
  '-XX:G1MaxNewSizePercent=40',
  '-XX:G1HeapRegionSize=8M',
  '-XX:G1ReservePercent=20',
  '-XX:G1HeapWastePercent=5',
  '-XX:G1MixedGCCountTarget=4',
  '-XX:InitiatingHeapOccupancyPercent=15',
  '-XX:G1MixedGCLiveThresholdPercent=90',
  '-XX:G1RSetUpdatingPauseTimePercent=5',
  '-XX:SurvivorRatio=32',
  '-XX:+PerfDisableSharedMem',
  '-XX:MaxTenuringThreshold=1'
].join(' ');

export const MIN_RAM_MB = 2048;
export const MAX_RAM_MB = 12288;
export const RAM_STEP_MB = 512;
export const DEFAULT_FALLBACK_RAM_MB = 4096;

export const LAUNCHER_THEME_IDS = [
  'emerald',
  'synthwave',
  'cyberpunk',
  'sunset',
  'ruby'
] as const;

export const DEFAULT_THEME = 'emerald' as const;
