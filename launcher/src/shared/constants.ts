export const APP_NAME = '22Craft Launcher';
export const APP_USER_AGENT = '22Craft-Launcher/1.1.6';
export const APP_DIR_NAME = '22craft-launcher';
export const LEGACY_APP_DIR_NAME = 'mc-custom-launcher';
export const MAX_MAIN_LOG_BUFFER = 500;

export const LAUNCHER_UPDATE_REPO = {
  owner: 'ch0c0latka1',
  repo: '22craft-modpack'
} as const;

export const TARGET_MINECRAFT_VERSION = '1.21.1';
export const TARGET_NEOFORGE_VERSION = '21.1.268';
export const REQUIRED_JAVA_MAJOR = 21;

export function normalizeNeoForgeVersion(rawVersion: string): string {
  const trimmed = rawVersion.trim();
  const prefix = `${TARGET_MINECRAFT_VERSION}-`;
  return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
}

function parseVersionNumbers(version: string): number[] {
  return version
    .split(/[^0-9]+/)
    .filter((part) => part.length > 0)
    .map((part) => Number.parseInt(part, 10));
}

export function compareVersionNumbers(a: string, b: string): number {
  const partsA = parseVersionNumbers(a);
  const partsB = parseVersionNumbers(b);
  const maxLen = Math.max(partsA.length, partsB.length);

  for (let i = 0; i < maxLen; i += 1) {
    const valA = partsA[i] ?? 0;
    const valB = partsB[i] ?? 0;
    if (valA !== valB) {
      return valA > valB ? 1 : -1;
    }
  }

  return 0;
}

export function resolveEffectiveNeoForgeVersion(manifestNeoForgeVersion?: string | null): string {
  if (!manifestNeoForgeVersion || manifestNeoForgeVersion.trim().length === 0) {
    return TARGET_NEOFORGE_VERSION;
  }

  const normalized = normalizeNeoForgeVersion(manifestNeoForgeVersion);
  if (!normalized) {
    return TARGET_NEOFORGE_VERSION;
  }

  return compareVersionNumbers(normalized, TARGET_NEOFORGE_VERSION) < 0
    ? TARGET_NEOFORGE_VERSION
    : normalized;
}

export const MICROSOFT_CLIENT_ID = '00000000402b5328';
export const MICROSOFT_REDIRECT_URI = 'https://login.live.com/oauth20_desktop.srf';
export const MICROSOFT_AUTH_SCOPE = 'service::user.auth.xboxlive.com::MBI_SSL';
export const MICROSOFT_AUTHORIZE_URL = 'https://login.live.com/oauth20_authorize.srf';
export const MICROSOFT_TOKEN_URL = 'https://login.live.com/oauth20_token.srf';
export const XBOX_AUTHENTICATE_URL = 'https://user.auth.xboxlive.com/user/authenticate';
export const XSTS_AUTHORIZE_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
export const MINECRAFT_XBOX_LOGIN_URL =
  'https://api.minecraftservices.com/authentication/login_with_xbox';
export const MINECRAFT_PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile';

export const ELYBY_AUTHSERVER_URL = 'https://authserver.ely.by';
export const ELYBY_REGISTER_URL = 'https://account.ely.by/register';
export const ELYBY_HOME_URL = 'https://ely.by';

export const AUTHLIB_INJECTOR_LATEST_URL =
  'https://authlib-injector.yushi.moe/artifact/latest.json';
export const AUTHLIB_INJECTOR_DIRECT_URL =
  'https://authlib-injector.yushi.moe/artifact/latest/authlib-injector.jar';
export const AUTHLIB_INJECTOR_SERVER_ARG = 'ely.by';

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
