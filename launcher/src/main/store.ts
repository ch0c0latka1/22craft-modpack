import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import Store, { type Schema } from 'electron-store';
import {
  APP_DIR_NAME,
  DEFAULT_FALLBACK_RAM_MB,
  DEFAULT_JVM_ARGS,
  DEFAULT_MANIFEST_URL,
  DEFAULT_THEME,
  LAUNCHER_THEME_IDS,
  LEGACY_APP_DIR_NAME,
  MAX_RAM_MB,
  MIN_RAM_MB,
  RAM_STEP_MB
} from '@shared/constants';
import type { LauncherSettings, LauncherThemeId, SystemInfo } from '@shared/types';

export function isLauncherThemeId(value: unknown): value is LauncherThemeId {
  return typeof value === 'string' && (LAUNCHER_THEME_IDS as readonly string[]).includes(value);
}

export function normalizeServerAddress(rawAddress: string): string {
  return rawAddress
    .trim()
    .replace(/^minecraft:\/\//i, '')
    .replace(/\/+$/, '')
    .trim();
}

export function getTotalSystemMemoryMb(): number {
  return Math.floor(os.totalmem() / (1024 * 1024));
}

export function getRecommendedMaxRamMb(totalMemoryMb = getTotalSystemMemoryMb()): number {
  const withOsHeadroom = totalMemoryMb - 2048;
  const aligned = Math.floor(withOsHeadroom / RAM_STEP_MB) * RAM_STEP_MB;
  return Math.min(MAX_RAM_MB, Math.max(MIN_RAM_MB, aligned));
}

export function computeDefaultRamMb(totalMemoryMb = getTotalSystemMemoryMb()): number {
  const maxAllowed = getRecommendedMaxRamMb(totalMemoryMb);
  const halfRam = Math.floor(totalMemoryMb / 2 / RAM_STEP_MB) * RAM_STEP_MB;
  const target = Math.max(DEFAULT_FALLBACK_RAM_MB, Math.min(8192, halfRam));
  return Math.max(MIN_RAM_MB, Math.min(target, maxAllowed));
}

export function getDefaultGameDir(): string {
  const preferredDir = path.join(app.getPath('appData'), APP_DIR_NAME, 'instance');
  const legacyDir = path.join(app.getPath('appData'), LEGACY_APP_DIR_NAME, 'instance');
  if (!existsSync(preferredDir) && existsSync(legacyDir)) {
    return legacyDir;
  }
  return preferredDir;
}

export function clampRamMb(ramMb: number): number {
  const maxRam = Math.min(MAX_RAM_MB, getRecommendedMaxRamMb());
  const safeValue = Number.isFinite(ramMb) ? ramMb : DEFAULT_FALLBACK_RAM_MB;
  const rounded = Math.round(safeValue / RAM_STEP_MB) * RAM_STEP_MB;
  return Math.max(MIN_RAM_MB, Math.min(maxRam, rounded));
}

let storeInstance: Store<LauncherSettings> | null = null;

function createStore(): Store<LauncherSettings> {
  const defaultRam = computeDefaultRamMb();
  const defaultGameDir = getDefaultGameDir();

  const schema: Schema<LauncherSettings> = {
    ramMb: {
      type: 'number',
      minimum: MIN_RAM_MB,
      default: defaultRam
    },
    gameDir: {
      type: 'string',
      default: defaultGameDir
    },
    jvmArgs: {
      type: 'string',
      default: DEFAULT_JVM_ARGS
    },
    manifestUrl: {
      type: 'string',
      default: DEFAULT_MANIFEST_URL
    },
    hideOnLaunch: {
      type: 'boolean',
      default: false
    },
    autoConnectEnabled: {
      type: 'boolean',
      default: false
    },
    autoConnectServer: {
      type: 'string',
      default: ''
    },
    theme: {
      type: 'string',
      enum: [...LAUNCHER_THEME_IDS],
      default: DEFAULT_THEME
    }
  };

  return new Store<LauncherSettings>({
    name: 'launcher-settings',
    schema
  });
}

function getStore(): Store<LauncherSettings> {
  if (!storeInstance) {
    storeInstance = createStore();
  }
  return storeInstance;
}

export function getSettings(): LauncherSettings {
  const store = getStore();
  const rawTheme = store.get('theme');
  const rawServer = store.get('autoConnectServer');
  return {
    ramMb: clampRamMb(store.get('ramMb')),
    gameDir: store.get('gameDir') || getDefaultGameDir(),
    jvmArgs: store.get('jvmArgs'),
    manifestUrl: store.get('manifestUrl') || DEFAULT_MANIFEST_URL,
    hideOnLaunch: Boolean(store.get('hideOnLaunch')),
    autoConnectEnabled: Boolean(store.get('autoConnectEnabled')),
    autoConnectServer: typeof rawServer === 'string' ? normalizeServerAddress(rawServer) : '',
    theme: isLauncherThemeId(rawTheme) ? rawTheme : DEFAULT_THEME
  };
}

export function updateSettings(patch: Partial<LauncherSettings>): LauncherSettings {
  const store = getStore();

  if (typeof patch.ramMb === 'number' && Number.isFinite(patch.ramMb)) {
    store.set('ramMb', clampRamMb(patch.ramMb));
  }
  if (typeof patch.gameDir === 'string' && patch.gameDir.trim().length > 0) {
    store.set('gameDir', path.resolve(patch.gameDir.trim()));
  }
  if (typeof patch.jvmArgs === 'string') {
    store.set('jvmArgs', patch.jvmArgs.trim());
  }
  if (typeof patch.manifestUrl === 'string' && patch.manifestUrl.trim().length > 0) {
    store.set('manifestUrl', patch.manifestUrl.trim());
  }
  if (typeof patch.hideOnLaunch === 'boolean') {
    store.set('hideOnLaunch', patch.hideOnLaunch);
  }
  if (typeof patch.autoConnectEnabled === 'boolean') {
    store.set('autoConnectEnabled', patch.autoConnectEnabled);
  }
  if (typeof patch.autoConnectServer === 'string') {
    store.set('autoConnectServer', normalizeServerAddress(patch.autoConnectServer));
  }
  if (isLauncherThemeId(patch.theme)) {
    store.set('theme', patch.theme);
  }

  return getSettings();
}

export function resetSettings(): LauncherSettings {
  const store = getStore();
  store.clear();
  return getSettings();
}

export function getSystemInfo(): SystemInfo {
  const totalMemoryMb = getTotalSystemMemoryMb();
  return {
    platform: process.platform,
    arch: process.arch,
    totalMemoryMb,
    recommendedMaxRamMb: getRecommendedMaxRamMb(totalMemoryMb),
    defaultGameDir: getDefaultGameDir(),
    appVersion: app.getVersion()
  };
}
