import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DISABLED_MOD_SUFFIX,
  matchClientModByFileName,
  stripDisabledModSuffix
} from '@shared/client-mods';
import {
  APP_USER_AGENT,
  CLEANUP_DIRECTORIES,
  DEFAULT_CHANGELOG_URL,
  MANAGED_DIRECTORIES,
  resolveEffectiveNeoForgeVersion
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
    neoforgeVersion: resolveEffectiveNeoForgeVersion(manifest.neoforgeVersion),
    syncedAt: new Date().toISOString()
  };
  await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

function normalizeModFileKey(fileName: string): string {
  return process.platform === 'win32' ? fileName.toLowerCase() : fileName;
}

function isTopLevelModJarPath(relPath: string): boolean {
  if (!relPath.startsWith('mods/')) return false;
  const insideMods = relPath.slice('mods/'.length);
  return insideMods.length > 0 && !insideMods.includes('/') && insideMods.toLowerCase().endsWith('.jar');
}

function collectExpectedModJarKeys(manifest: ModpackManifest): Set<string> {
  const expected = new Set<string>();
  for (const entry of manifest.files) {
    if (!isTopLevelModJarPath(entry.path)) continue;
    const fileName = entry.path.slice('mods/'.length);
    expected.add(normalizeModFileKey(fileName));
  }
  return expected;
}

async function findExtraMods(gameDir: string, manifest: ModpackManifest): Promise<string[]> {
  // Cleanup is strictly restricted to top-level *.jar files inside mods/
  // (never subdirectories, non-.jar files, config/, saves/, resourcepacks/, shaderpacks/, options.txt, etc.)
  const modsDir = path.join(gameDir, 'mods');
  if (!(await fileExists(modsDir))) {
    return [];
  }

  let entries;
  try {
    entries = await readdir(modsDir, { withFileTypes: true });
  } catch (error) {
    logLauncher(
      `Не удалось прочитать папку mods/ при проверке устаревших модов: ${describeErrorCause(error)}`,
      'warn'
    );
    return [];
  }

  const expectedModKeys = collectExpectedModJarKeys(manifest);
  const extraModRelPaths: string[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.toLowerCase().endsWith('.jar')) continue;
    if (!expectedModKeys.has(normalizeModFileKey(entry.name))) {
      extraModRelPaths.push(`mods/${entry.name}`);
    }
  }

  return extraModRelPaths;
}

async function cleanupExtraMods(gameDir: string, extraModRelPaths: string[]): Promise<string[]> {
  if (extraModRelPaths.length === 0) {
    return [];
  }

  const removed: string[] = [];

  for (const relPath of extraModRelPaths) {
    if (!isTopLevelModJarPath(relPath)) continue;

    try {
      const fullPath = resolveSafeManagedPath(gameDir, relPath);
      await rm(fullPath, { force: true });
      removed.push(relPath);
      logLauncher(`Удалён устаревший мод: ${relPath}`, 'warn');
    } catch (error) {
      logLauncher(
        `Не удалось удалить устаревший мод ${relPath} (возможно, файл занят другим процессом): ${describeErrorCause(error)}`,
        'warn'
      );
    }
  }

  return removed;
}

interface ModsDirectorySnapshot {
  activeClientModFiles: Map<string, string[]>;
  disabledClientModFiles: Map<string, string[]>;
}

interface OutdatedFileTask {
  entry: ModpackFileEntry;
  destination: string;
  obsoleteDisabledPaths: string[];
}

async function scanModsDirectorySnapshot(gameDir: string): Promise<ModsDirectorySnapshot> {
  const activeClientModFiles = new Map<string, string[]>();
  const disabledClientModFiles = new Map<string, string[]>();
  const modsDir = path.join(gameDir, 'mods');

  if (!(await fileExists(modsDir))) {
    return { activeClientModFiles, disabledClientModFiles };
  }

  try {
    const entries = await readdir(modsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const matched = matchClientModByFileName(entry.name);
      if (!matched) continue;

      const { isDisabled } = stripDisabledModSuffix(entry.name);
      const targetMap = isDisabled ? disabledClientModFiles : activeClientModFiles;
      const list = targetMap.get(matched.id) ?? [];
      list.push(entry.name);
      targetMap.set(matched.id, list);
    }
  } catch (error) {
    logLauncher(
      `Не удалось прочитать папку mods/ при проверке отключённых модов: ${describeErrorCause(error)}`,
      'warn'
    );
  }

  return { activeClientModFiles, disabledClientModFiles };
}

async function matchesFileSizeAndHash(
  filePath: string,
  expectedSize: number,
  expectedSha256: string
): Promise<boolean> {
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile() || fileStat.size !== expectedSize) {
      return false;
    }
    const digest = await computeFileSha256(filePath);
    return digest.toLowerCase() === expectedSha256.toLowerCase();
  } catch {
    return false;
  }
}

async function matchesFileSize(filePath: string, expectedSize: number): Promise<boolean> {
  try {
    const fileStat = await stat(filePath);
    return fileStat.isFile() && fileStat.size === expectedSize;
  } catch {
    return false;
  }
}

async function findOutdatedOrMissingFiles(
  gameDir: string,
  manifest: ModpackManifest,
  onProgress?: (checkedCount: number, totalCount: number) => void
): Promise<{
  missingOrChanged: OutdatedFileTask[];
  verifiedCount: number;
}> {
  const total = manifest.files.length;
  let checked = 0;
  const results: Array<OutdatedFileTask | null> = new Array(total).fill(null);
  const modsSnapshot = await scanModsDirectorySnapshot(gameDir);

  await runWithConcurrency(manifest.files, HASH_CONCURRENCY, async (entry, index) => {
    const destination = resolveSafeManagedPath(gameDir, entry.path);
    const isModJar = isTopLevelModJarPath(entry.path);
    const disabledDestination = `${destination}${DISABLED_MOD_SUFFIX}`;

    let isValid = await matchesFileSizeAndHash(destination, entry.size, entry.sha256);
    let downloadDestination = destination;
    let obsoleteDisabledPaths: string[] = [];

    if (!isValid && isModJar && !(await fileExists(destination))) {
      const hasExactDisabled = await fileExists(disabledDestination);
      if (hasExactDisabled) {
        if (await matchesFileSizeAndHash(disabledDestination, entry.size, entry.sha256)) {
          isValid = true;
        } else {
          // Existing disabled mod with same filename was updated in manifest — overwrite as .jar.disabled
          downloadDestination = disabledDestination;
        }
      } else {
        const matchedClientMod = matchClientModByFileName(path.basename(destination));
        if (matchedClientMod) {
          const activeFiles = modsSnapshot.activeClientModFiles.get(matchedClientMod.id) ?? [];
          const disabledFiles = modsSnapshot.disabledClientModFiles.get(matchedClientMod.id) ?? [];
          if (activeFiles.length === 0 && disabledFiles.length > 0) {
            // Disabled client mod updated to a new filename/version — download directly as .jar.disabled and delete old versions
            downloadDestination = disabledDestination;
            obsoleteDisabledPaths = disabledFiles
              .map((name) => path.join(gameDir, 'mods', name))
              .filter((fullPath) => fullPath !== disabledDestination);
          }
        }
      }
    }

    if (!isValid) {
      results[index] = {
        entry,
        destination: downloadDestination,
        obsoleteDisabledPaths
      };
    }

    checked += 1;
    onProgress?.(checked, total);
  });

  const missingOrChanged = results.filter((item): item is OutdatedFileTask => item !== null);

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
  const effectiveNeoforgeVersion = resolveEffectiveNeoForgeVersion(remoteManifest.neoforgeVersion);
  const neoforgeJsonPath = path.join(
    gameDir,
    'versions',
    getNeoForgeVersionId(effectiveNeoforgeVersion),
    `${getNeoForgeVersionId(effectiveNeoforgeVersion)}.json`
  );
  const hasNeoForge = await fileExists(neoforgeJsonPath);

  let missingOrOutdatedCount = 0;
  for (const entry of remoteManifest.files) {
    const dest = resolveSafeManagedPath(gameDir, entry.path);
    if (await matchesFileSize(dest, entry.size)) {
      continue;
    }

    if (isTopLevelModJarPath(entry.path) && !(await fileExists(dest))) {
      const disabledDest = `${dest}${DISABLED_MOD_SUFFIX}`;
      if (await matchesFileSize(disabledDest, entry.size)) {
        continue;
      }
    }

    missingOrOutdatedCount += 1;
  }

  const extraMods = await findExtraMods(gameDir, remoteManifest);

  let status: ModpackStatus;
  if (!localState || !hasNeoForge) {
    status = 'not_installed';
  } else if (
    localState.modpackVersion !== remoteManifest.modpackVersion ||
    resolveEffectiveNeoForgeVersion(localState.neoforgeVersion) !== effectiveNeoforgeVersion ||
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

        for (const obsoletePath of item.obsoleteDisabledPaths) {
          try {
            await rm(obsoletePath, { force: true });
            logLauncher(
              `Удалена устаревшая отключённая версия мода: mods/${path.basename(obsoletePath)}`
            );
          } catch (error) {
            logLauncher(
              `Не удалось удалить старую отключённую версию ${path.basename(obsoletePath)}: ${describeErrorCause(error)}`,
              'warn'
            );
          }
        }

        const savedAsDisabled = item.destination.endsWith(DISABLED_MOD_SUFFIX);
        logLauncher(
          `Загружен файл сборки (${completedCount}/${missingOrChanged.length}): ${item.entry.path}${savedAsDisabled ? DISABLED_MOD_SUFFIX : ''}`
        );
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
  if (extraMods.length > 0) {
    logLauncher(
      `Обнаружено устаревших .jar файлов в mods/: ${extraMods.length}. Выполняется безопасная очистка...`
    );
  }
  const removedMods = await cleanupExtraMods(gameDir, extraMods);
  if (extraMods.length > 0) {
    logLauncher(
      `Очистка mods/ завершена: удалено ${removedMods.length} из ${extraMods.length} устаревших .jar файлов`
    );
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
