import { mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  APP_USER_AGENT,
  CLEANUP_DIRECTORIES,
  DEFAULT_CHANGELOG_URL,
  MANAGED_DIRECTORIES
} from '@shared/constants';
import type {
  ModpackFileEntry,
  ModpackManifest,
  ModpackStateSummary,
  ModpackStatus,
  ModpackSyncResult,
  ProgressEvent
} from '@shared/types';
import {
  computeFileSha256,
  describeErrorCause,
  downloadFile,
  fetchWithRetry,
  fileExists,
  runWithConcurrency
} from '../utils/download';
import { logLauncher } from '../utils/logger';
import { getNeoForgeVersionId } from './mc-installer';

const STATE_FILE_NAME = '.launcher-modpack-state.json';
const DOWNLOAD_CONCURRENCY = 5;
const HASH_CONCURRENCY = 8;

interface LocalModpackState {
  modpackVersion: string;
  minecraftVersion: string;
  neoforgeVersion: string;
  syncedAt: string;
}

const MANAGED_DIR_SET = new Set<string>(MANAGED_DIRECTORIES);
const CLEANUP_DIR_SET = new Set<string>(CLEANUP_DIRECTORIES);

function resolveSafeManagedPath(gameDir: string, posixRelPath: string): string {
  if (typeof posixRelPath !== 'string' || posixRelPath.includes('\\') || posixRelPath.includes('\0')) {
    throw new Error(`Небезопасный путь в manifest.json: "${posixRelPath}"`);
  }

  const segments = posixRelPath.split('/');
  if (segments.length < 2 || segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw new Error(`Некорректный относительный путь в manifest.json: "${posixRelPath}"`);
  }

  const topDir = segments[0];
  if (!MANAGED_DIR_SET.has(topDir)) {
    throw new Error(
      `Запрещённая директория "${topDir}" в manifest.json. Разрешены только: ${MANAGED_DIRECTORIES.join(', ')}`
    );
  }

  const allowedRoot = path.resolve(gameDir, topDir);
  const resolved = path.resolve(gameDir, ...segments);
  if (!resolved.startsWith(`${allowedRoot}${path.sep}`)) {
    throw new Error(`Выход за пределы директории ${topDir}: "${posixRelPath}"`);
  }

  return resolved;
}

function validateManifest(raw: unknown): ModpackManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Некорректный формат manifest.json (ожидался JSON-объект).');
  }

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new Error(`Неподдерживаемая schemaVersion в manifest.json: ${String(obj.schemaVersion)}`);
  }
  if (typeof obj.modpackVersion !== 'string' || obj.modpackVersion.trim().length === 0) {
    throw new Error('В manifest.json отсутствует modpackVersion.');
  }
  if (typeof obj.minecraftVersion !== 'string' || obj.minecraftVersion.trim().length === 0) {
    throw new Error('В manifest.json отсутствует minecraftVersion.');
  }
  if (typeof obj.neoforgeVersion !== 'string' || obj.neoforgeVersion.trim().length === 0) {
    throw new Error('В manifest.json отсутствует neoforgeVersion.');
  }
  if (!Array.isArray(obj.files)) {
    throw new Error('В manifest.json отсутствует массив files.');
  }

  const validatedFiles: ModpackFileEntry[] = obj.files.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Некорректная запись files[${idx}] в manifest.json.`);
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.path !== 'string') {
      throw new Error(`Отсутствует path в files[${idx}].`);
    }
    if (
      typeof entry.url !== 'string' ||
      (!entry.url.startsWith('https://') && !entry.url.startsWith('http://'))
    ) {
      throw new Error(`Некорректный URL в files[${idx}]: ${String(entry.url)}`);
    }
    if (typeof entry.sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(entry.sha256)) {
      throw new Error(`Некорректный sha256 в files[${idx}].`);
    }
    if (typeof entry.size !== 'number' || !Number.isInteger(entry.size) || entry.size < 0) {
      throw new Error(`Некорректный size в files[${idx}].`);
    }

    return {
      path: entry.path,
      url: entry.url,
      sha256: entry.sha256.toLowerCase(),
      size: entry.size
    };
  });

  const managedDirectories = Array.isArray(obj.managedDirectories)
    ? obj.managedDirectories.filter((d): d is string => typeof d === 'string' && MANAGED_DIR_SET.has(d))
    : [...MANAGED_DIRECTORIES];

  const cleanupDirectories = Array.isArray(obj.cleanupDirectories)
    ? obj.cleanupDirectories.filter((d): d is string => typeof d === 'string' && CLEANUP_DIR_SET.has(d))
    : [...CLEANUP_DIRECTORIES];

  return {
    schemaVersion: 1,
    modpackName:
      typeof obj.modpackName === 'string' && obj.modpackName.trim().length > 0
        ? obj.modpackName.trim()
        : '22Craft Modpack',
    modpackVersion: obj.modpackVersion.trim(),
    minecraftVersion: obj.minecraftVersion.trim(),
    neoforgeVersion: obj.neoforgeVersion.trim(),
    generatedAt: typeof obj.generatedAt === 'string' ? obj.generatedAt : undefined,
    changelogUrl: typeof obj.changelogUrl === 'string' ? obj.changelogUrl : undefined,
    managedDirectories,
    cleanupDirectories,
    files: validatedFiles
  };
}

export async function fetchManifest(manifestUrl: string): Promise<ModpackManifest> {
  logLauncher(`Загрузка manifest.json: ${manifestUrl}`);
  try {
    const response = await fetchWithRetry(manifestUrl, {
      cache: 'no-store',
      headers: {
        'User-Agent': APP_USER_AGENT,
        Accept: 'application/json'
      }
    });

    const raw = (await response.json()) as unknown;
    const manifest = validateManifest(raw);
    logLauncher(
      `Manifest проверен: ${manifest.modpackName} v${manifest.modpackVersion} (MC ${manifest.minecraftVersion}, NeoForge ${manifest.neoforgeVersion}, файлов: ${manifest.files.length})`
    );
    return manifest;
  } catch (error) {
    logLauncher(
      `Ошибка загрузки/проверки manifest.json (${manifestUrl}): ${describeErrorCause(error)}`,
      'error'
    );
    throw error;
  }
}

function resolveChangelogUrl(manifestUrl: string, manifest: ModpackManifest | null): string {
  if (manifest?.changelogUrl) {
    return manifest.changelogUrl;
  }
  if (manifestUrl.endsWith('/manifest.json')) {
    return `${manifestUrl.slice(0, -'/manifest.json'.length)}/changelog.md`;
  }
  return DEFAULT_CHANGELOG_URL;
}

export async function fetchChangelog(
  manifestUrl: string,
  manifest: ModpackManifest | null
): Promise<string> {
  const url = resolveChangelogUrl(manifestUrl, manifest);
  try {
    const response = await fetchWithRetry(
      url,
      {
        cache: 'no-store',
        headers: {
          'User-Agent': APP_USER_AGENT
        }
      },
      { maxRetries: 2 }
    );
    return await response.text();
  } catch {
    return '';
  }
}

async function readLocalModpackState(gameDir: string): Promise<LocalModpackState | null> {
  const statePath = path.join(gameDir, STATE_FILE_NAME);
  try {
    const raw = await readFile(statePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalModpackState>;
    if (typeof parsed.modpackVersion === 'string') {
      return {
        modpackVersion: parsed.modpackVersion,
        minecraftVersion: parsed.minecraftVersion ?? '',
        neoforgeVersion: parsed.neoforgeVersion ?? '',
        syncedAt: parsed.syncedAt ?? ''
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function writeLocalModpackState(gameDir: string, manifest: ModpackManifest): Promise<void> {
  const statePath = path.join(gameDir, STATE_FILE_NAME);
  const state: LocalModpackState = {
    modpackVersion: manifest.modpackVersion,
    minecraftVersion: manifest.minecraftVersion,
    neoforgeVersion: manifest.neoforgeVersion,
    syncedAt: new Date().toISOString()
  };
  await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function collectFilesInDir(baseDir: string, currentDir: string): Promise<string[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectFilesInDir(baseDir, fullPath);
      results.push(...nested);
    } else if (entry.isFile()) {
      results.push(path.relative(baseDir, fullPath).split(path.sep).join('/'));
    }
  }

  return results;
}

async function findExtraMods(gameDir: string, manifest: ModpackManifest): Promise<string[]> {
  // Cleanup is strictly restricted to mods/ (never saves/, screenshots/, logs/, options.txt, servers.dat, config/, etc.)
  const modsDir = path.join(gameDir, 'mods');
  if (!(await fileExists(modsDir))) {
    return [];
  }

  const expectedMods = new Set(
    manifest.files
      .map((f) => f.path)
      .filter((relPath) => relPath.startsWith('mods/'))
  );

  const localMods = await collectFilesInDir(gameDir, modsDir);
  return localMods.filter((relPath) => !expectedMods.has(relPath));
}

async function pruneEmptyDirsInside(rootDir: string, currentDir: string): Promise<void> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      await pruneEmptyDirsInside(rootDir, path.join(currentDir, entry.name));
    }
  }
  if (currentDir !== rootDir) {
    const remaining = await readdir(currentDir);
    if (remaining.length === 0) {
      await rmdir(currentDir);
    }
  }
}

async function cleanupExtraMods(gameDir: string, extraModRelPaths: string[]): Promise<string[]> {
  if (extraModRelPaths.length === 0) {
    return [];
  }

  const modsDir = path.resolve(gameDir, 'mods');
  const removed: string[] = [];

  for (const relPath of extraModRelPaths) {
    if (!relPath.startsWith('mods/')) continue;
    const fullPath = resolveSafeManagedPath(gameDir, relPath);
    await rm(fullPath, { force: true });
    removed.push(relPath);
    logLauncher(`Удалён лишний мод: ${relPath}`, 'warn');
  }

  if (await fileExists(modsDir)) {
    await pruneEmptyDirsInside(modsDir, modsDir);
  }

  return removed;
}

async function findOutdatedOrMissingFiles(
  gameDir: string,
  manifest: ModpackManifest,
  onProgress?: (checkedCount: number, totalCount: number) => void
): Promise<{
  missingOrChanged: Array<{ entry: ModpackFileEntry; destination: string }>;
  verifiedCount: number;
}> {
  const total = manifest.files.length;
  let checked = 0;
  const results: Array<{ entry: ModpackFileEntry; destination: string } | null> = new Array(
    total
  ).fill(null);

  await runWithConcurrency(manifest.files, HASH_CONCURRENCY, async (entry, index) => {
    const destination = resolveSafeManagedPath(gameDir, entry.path);
    let isValid = false;

    try {
      const fileStat = await stat(destination);
      if (fileStat.isFile() && fileStat.size === entry.size) {
        const digest = await computeFileSha256(destination);
        isValid = digest.toLowerCase() === entry.sha256.toLowerCase();
      }
    } catch {
      isValid = false;
    }

    if (!isValid) {
      results[index] = { entry, destination };
    }

    checked += 1;
    onProgress?.(checked, total);
  });

  const missingOrChanged = results.filter(
    (item): item is { entry: ModpackFileEntry; destination: string } => item !== null
  );

  return {
    missingOrChanged,
    verifiedCount: total
  };
}

export async function getModpackStateSummary(params: {
  gameDir: string;
  manifestUrl: string;
}): Promise<ModpackStateSummary> {
  const { gameDir, manifestUrl } = params;
  const localState = await readLocalModpackState(gameDir);

  let remoteManifest: ModpackManifest | null = null;
  let fetchError: string | undefined;

  try {
    remoteManifest = await fetchManifest(manifestUrl);
  } catch (error) {
    fetchError = describeErrorCause(error);
  }

  const changelog = await fetchChangelog(manifestUrl, remoteManifest);

  if (!remoteManifest) {
    return {
      status: 'offline',
      installedVersion: localState?.modpackVersion ?? null,
      remoteManifest: null,
      changelog,
      missingOrOutdatedCount: 0,
      extraModsCount: 0,
      error: fetchError
    };
  }

  // Quick readiness check (existence & size + version state + NeoForge profile)
  const neoforgeJsonPath = path.join(
    gameDir,
    'versions',
    getNeoForgeVersionId(remoteManifest.neoforgeVersion),
    `${getNeoForgeVersionId(remoteManifest.neoforgeVersion)}.json`
  );
  const hasNeoForge = await fileExists(neoforgeJsonPath);

  let missingOrOutdatedCount = 0;
  for (const entry of remoteManifest.files) {
    const dest = resolveSafeManagedPath(gameDir, entry.path);
    try {
      const fileStat = await stat(dest);
      if (!fileStat.isFile() || fileStat.size !== entry.size) {
        missingOrOutdatedCount += 1;
      }
    } catch {
      missingOrOutdatedCount += 1;
    }
  }

  const extraMods = await findExtraMods(gameDir, remoteManifest);

  let status: ModpackStatus;
  if (!localState || !hasNeoForge) {
    status = 'not_installed';
  } else if (
    localState.modpackVersion !== remoteManifest.modpackVersion ||
    localState.neoforgeVersion !== remoteManifest.neoforgeVersion ||
    missingOrOutdatedCount > 0 ||
    extraMods.length > 0
  ) {
    status = 'update_available';
  } else {
    status = 'ready';
  }

  return {
    status,
    installedVersion: localState?.modpackVersion ?? null,
    remoteManifest,
    changelog,
    missingOrOutdatedCount,
    extraModsCount: extraMods.length
  };
}

export async function syncModpack(params: {
  gameDir: string;
  manifestUrl: string;
  manifest?: ModpackManifest;
  onProgress?: (event: ProgressEvent) => void;
}): Promise<ModpackSyncResult> {
  const { gameDir, manifestUrl, onProgress } = params;

  await mkdir(gameDir, { recursive: true });

  onProgress?.({
    phase: 'checking_modpack',
    message: 'Загрузка manifest.json с GitHub...',
    percent: 0
  });

  const manifest = params.manifest ?? (await fetchManifest(manifestUrl));

  logLauncher(`Проверка SHA-256 файлов сборки (${manifest.files.length})...`);
  const { missingOrChanged, verifiedCount } = await findOutdatedOrMissingFiles(
    gameDir,
    manifest,
    (checkedCount, totalCount) => {
      const percent =
        totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 100;
      onProgress?.({
        phase: 'checking_modpack',
        message: `Проверка файлов сборки (${checkedCount}/${totalCount})...`,
        percent,
        currentItem: checkedCount,
        totalItems: totalCount
      });
    }
  );

  const totalBytesToDownload = missingOrChanged.reduce(
    (sum, item) => sum + item.entry.size,
    0
  );

  if (missingOrChanged.length > 0) {
    const totalMbLog = (totalBytesToDownload / (1024 * 1024)).toFixed(2);
    logLauncher(
      `Загрузка файлов сборки с GitHub: ${missingOrChanged.length} шт. (${totalMbLog} МБ)...`
    );

    const downloadedPerItem = new Array<number>(missingOrChanged.length).fill(0);
    let completedCount = 0;

    onProgress?.({
      phase: 'syncing_modpack',
      message: `Скачивание файлов сборки (0/${missingOrChanged.length})...`,
      percent: 0,
      completedBytes: 0,
      totalBytes: totalBytesToDownload,
      currentItem: 0,
      totalItems: missingOrChanged.length
    });

    await runWithConcurrency(
      missingOrChanged,
      DOWNLOAD_CONCURRENCY,
      async (item, index) => {
        await downloadFile({
          url: item.entry.url,
          destination: item.destination,
          expectedSha256: item.entry.sha256,
          expectedSize: item.entry.size,
          onProgress: (itemDownloaded) => {
            downloadedPerItem[index] = Math.min(itemDownloaded, item.entry.size || itemDownloaded);
            const sumBytes = downloadedPerItem.reduce((a, b) => a + b, 0);
            const percent =
              totalBytesToDownload > 0
                ? Math.min(99, Math.round((sumBytes / totalBytesToDownload) * 100))
                : Math.round((completedCount / missingOrChanged.length) * 100);
            const doneMb = (sumBytes / (1024 * 1024)).toFixed(1);
            const totalMb = (totalBytesToDownload / (1024 * 1024)).toFixed(1);

            onProgress?.({
              phase: 'syncing_modpack',
              message: `Скачивание сборки: ${doneMb} / ${totalMb} МБ (${completedCount}/${missingOrChanged.length})`,
              percent,
              completedBytes: sumBytes,
              totalBytes: totalBytesToDownload,
              currentItem: completedCount,
              totalItems: missingOrChanged.length
            });
          }
        });

        downloadedPerItem[index] = item.entry.size;
        completedCount += 1;
        logLauncher(`Загружен файл сборки (${completedCount}/${missingOrChanged.length}): ${item.entry.path}`);
      }
    );
  } else {
    logLauncher(`Все файлы сборки (${verifiedCount}) актуальны и прошли проверку SHA-256`);
  }

  onProgress?.({
    phase: 'syncing_modpack',
    message: 'Очистка устаревших модов...',
    percent: 98,
    completedBytes: totalBytesToDownload,
    totalBytes: totalBytesToDownload
  });

  const extraMods = await findExtraMods(gameDir, manifest);
  const removedMods = await cleanupExtraMods(gameDir, extraMods);
  if (removedMods.length > 0) {
    logLauncher(`Очистка модов завершена: удалено ${removedMods.length} устаревших файлов`);
  }

  await writeLocalModpackState(gameDir, manifest);

  logLauncher(`Сборка ${manifest.modpackName} v${manifest.modpackVersion} синхронизирована`);
  onProgress?.({
    phase: 'syncing_modpack',
    message: `Сборка ${manifest.modpackVersion} синхронизирована`,
    percent: 100,
    completedBytes: totalBytesToDownload,
    totalBytes: totalBytesToDownload
  });

  return {
    manifest,
    verifiedFiles: verifiedCount,
    downloadedFiles: missingOrChanged.length,
    downloadedBytes: totalBytesToDownload,
    removedMods
  };
}
