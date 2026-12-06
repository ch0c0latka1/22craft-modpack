import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { diagnose, MinecraftFolder, type ResolvedVersion, Version } from '@xmcl/core';
import {
  DEFAULT_RESOURCE_ROOT_URL,
  getVersionList,
  installVersionTask,
  resolveLibraryDownloadUrls
} from '@xmcl/installer';
import {
  normalizeNeoForgeVersion,
  TARGET_MINECRAFT_VERSION
} from '@shared/constants';
export { normalizeNeoForgeVersion };
import type { InstallClientResult, LauncherPhase, ProgressEvent } from '@shared/types';
import {
  computeFileSha1,
  describeErrorCause,
  downloadFile,
  downloadFileWithFallback,
  DownloadFailedError,
  extractErrorUrl,
  fileExists,
  isValidNonEmptyZip,
  runWithConcurrency,
  withRetry
} from '../utils/download';
import { logLauncher } from '../utils/logger';
import { ensureJava21 } from './java-manager';

const execFileAsync = promisify(execFile);

export const MC_DOWNLOAD_CONCURRENCY = 8;

const NEOFORGE_MAVEN_FALLBACKS = [
  'https://maven.neoforged.net/releases/',
  'https://libraries.minecraft.net/'
];

interface AssetIndexJson {
  objects?: Record<string, { hash: string; size: number }>;
}

interface DependencyDownloadItem {
  kind: 'library' | 'asset';
  label: string;
  urls: string[];
  destination: string;
  expectedSha1?: string;
  expectedSize: number;
}

export function getNeoForgeVersionId(neoforgeVersion: string): string {
  return `neoforge-${normalizeNeoForgeVersion(neoforgeVersion)}`;
}

async function ensureLauncherProfilesJson(gameDir: string): Promise<void> {
  const profilesPath = path.join(gameDir, 'launcher_profiles.json');
  if (await fileExists(profilesPath)) {
    try {
      const content = await readFile(profilesPath, 'utf8');
      JSON.parse(content);
      return;
    } catch {
      // Overwrite invalid JSON
    }
  }

  const minimalProfiles = {
    profiles: {},
    settings: {
      crashAssistance: true,
      enableAdvanced: false,
      enableAnalytics: false,
      enableHistorical: false,
      enableReleases: true,
      enableSnapshots: false,
      keepLauncherOpen: false,
      profileSorting: 'ByLastPlayed',
      showGameLog: false,
      showMenu: false,
      soundOn: false
    },
    version: 3
  };

  await writeFile(profilesPath, `${JSON.stringify(minimalProfiles, null, 2)}\n`, 'utf8');
}

async function isFileValidBySha1OrSize(
  filePath: string,
  expectedSha1: string | undefined,
  expectedSize: number | undefined,
  strictHash: boolean
): Promise<boolean> {
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) return false;

    if (expectedSize !== undefined && expectedSize > 0 && fileStat.size !== expectedSize) {
      return false;
    }
    if (fileStat.size === 0 && expectedSize !== 0) {
      return false;
    }

    if (expectedSha1 && expectedSha1.trim().length > 0 && strictHash) {
      const actual = await computeFileSha1(filePath);
      return actual.toLowerCase() === expectedSha1.toLowerCase();
    }

    return true;
  } catch {
    return false;
  }
}

async function ensureLoggingAndAssetIndex(
  resolvedVersion: ResolvedVersion,
  mcFolder: MinecraftFolder
): Promise<Array<{ name: string; hash: string; size: number }>> {
  const loggingFile = resolvedVersion.logging?.client?.file;
  if (loggingFile?.url && loggingFile.id) {
    const logConfigPath = mcFolder.getLogConfig(loggingFile.id);
    const logValid = await isFileValidBySha1OrSize(
      logConfigPath,
      loggingFile.sha1,
      loggingFile.size,
      true
    );
    if (!logValid) {
      logLauncher(`Загрузка конфигурации логирования: ${loggingFile.url}`);
      await downloadFile({
        url: loggingFile.url,
        destination: logConfigPath,
        expectedSha1: loggingFile.sha1,
        expectedSize: loggingFile.size
      });
    }
  }

  const assetIndex = resolvedVersion.assetIndex;
  if (!assetIndex) {
    return [];
  }

  const indexSha1Path = mcFolder.getPath('assets', 'indexes', `${assetIndex.sha1}.json`);
  const indexIdPath = mcFolder.getPath('assets', 'indexes', `${resolvedVersion.assets}.json`);

  const indexValid = await isFileValidBySha1OrSize(
    indexSha1Path,
    assetIndex.sha1,
    assetIndex.size,
    true
  );

  if (!indexValid) {
    logLauncher(`Загрузка индекса ресурсов (assets index): ${assetIndex.url}`);
    await downloadFile({
      url: assetIndex.url,
      destination: indexSha1Path,
      expectedSha1: assetIndex.sha1,
      expectedSize: assetIndex.size
    });
  }

  if (indexIdPath !== indexSha1Path) {
    const idIndexValid = await isFileValidBySha1OrSize(
      indexIdPath,
      assetIndex.sha1,
      assetIndex.size,
      true
    );
    if (!idIndexValid) {
      await mkdir(path.dirname(indexIdPath), { recursive: true });
      await copyFile(indexSha1Path, indexIdPath);
    }
  }

  const rawIndex = await readFile(indexSha1Path, 'utf8');
  const parsed = JSON.parse(rawIndex) as AssetIndexJson;
  const objects = parsed.objects ?? {};

  const uniqueByHash = new Map<string, { name: string; hash: string; size: number }>();
  for (const [name, meta] of Object.entries(objects)) {
    if (!meta?.hash || uniqueByHash.has(meta.hash)) continue;
    uniqueByHash.set(meta.hash, { name, hash: meta.hash, size: meta.size });
  }

  return [...uniqueByHash.values()];
}

async function installResolvedVersionDependencies(params: {
  resolvedVersion: ResolvedVersion;
  mcFolder: MinecraftFolder;
  forceVerify: boolean;
  phase: LauncherPhase;
  label: string;
  progressBasePercent: number;
  progressSpanPercent: number;
  onProgress?: (event: ProgressEvent) => void;
}): Promise<void> {
  const {
    resolvedVersion,
    mcFolder,
    forceVerify,
    phase,
    label,
    progressBasePercent,
    progressSpanPercent,
    onProgress
  } = params;

  onProgress?.({
    phase,
    message: `Проверка индекса ресурсов и библиотек ${label}...`,
    percent: progressBasePercent
  });

  const uniqueAssets = await ensureLoggingAndAssetIndex(resolvedVersion, mcFolder);
  const downloadItems: DependencyDownloadItem[] = [];
  let missingLibsCount = 0;
  let missingAssetsCount = 0;

  await runWithConcurrency(resolvedVersion.libraries, MC_DOWNLOAD_CONCURRENCY, async (lib) => {
    const libPath = lib.download?.path;
    if (!libPath) return;

    const destination = mcFolder.getLibraryByPath(libPath);
    const hasSha1 = Boolean(lib.download.sha1 && lib.download.sha1.trim().length > 0);
    const valid = await isFileValidBySha1OrSize(
      destination,
      lib.download.sha1,
      lib.download.size > 0 ? lib.download.size : undefined,
      hasSha1
    );

    if (valid) return;

    const urls = resolveLibraryDownloadUrls(lib, {
      mavenHost: NEOFORGE_MAVEN_FALLBACKS
    }).filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));

    if (urls.length === 0) {
      throw new Error(`Отсутствует локальная библиотека ${lib.name} (${libPath}) без URL загрузки.`);
    }

    missingLibsCount += 1;
    downloadItems.push({
      kind: 'library',
      label: lib.name,
      urls,
      destination,
      expectedSha1: hasSha1 ? lib.download.sha1 : undefined,
      expectedSize: lib.download.size > 0 ? lib.download.size : 0
    });
  });

  if (uniqueAssets.length > 0) {
    await mkdir(mcFolder.getPath('assets', 'objects'), { recursive: true });

    await runWithConcurrency(uniqueAssets, MC_DOWNLOAD_CONCURRENCY, async (asset) => {
      const destination = mcFolder.getAsset(asset.hash);
      const valid = await isFileValidBySha1OrSize(
        destination,
        asset.hash,
        asset.size,
        forceVerify
      );

      if (valid) return;

      const head = asset.hash.slice(0, 2);
      const url = `${DEFAULT_RESOURCE_ROOT_URL}/${head}/${asset.hash}`;

      missingAssetsCount += 1;
      downloadItems.push({
        kind: 'asset',
        label: asset.name,
        urls: [url],
        destination,
        expectedSha1: asset.hash,
        expectedSize: asset.size
      });
    });
  }

  logLauncher(
    `[${label}] Проверка зависимостей завершена (потоков: ${MC_DOWNLOAD_CONCURRENCY}). К загрузке: библиотек — ${missingLibsCount}, ресурсов — ${missingAssetsCount}`
  );

  if (downloadItems.length === 0) {
    return;
  }

  const totalBytes = downloadItems.reduce((sum, item) => sum + item.expectedSize, 0);
  const downloadedPerItem = new Array<number>(downloadItems.length).fill(0);
  let completedItems = 0;
  let lastReportedPercent = -1;

  const emitDownloadProgress = (forceEmit = false) => {
    const sumBytes = downloadedPerItem.reduce((a, b) => a + b, 0);
    const ratio =
      totalBytes > 0
        ? Math.min(1, sumBytes / totalBytes)
        : completedItems / downloadItems.length;
    const percent = Math.min(
      99,
      Math.max(progressBasePercent, Math.round(progressBasePercent + ratio * progressSpanPercent))
    );

    if (!forceEmit && percent === lastReportedPercent) return;
    lastReportedPercent = percent;

    const doneMb = (sumBytes / (1024 * 1024)).toFixed(1);
    const totalMb = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : '?';

    onProgress?.({
      phase,
      message:
        totalBytes > 0
          ? `Скачивание ${label}: ${doneMb} / ${totalMb} МБ (${completedItems}/${downloadItems.length})`
          : `Скачивание ${label}: ${completedItems}/${downloadItems.length} файлов`,
      percent,
      completedBytes: sumBytes,
      totalBytes,
      currentItem: completedItems,
      totalItems: downloadItems.length
    });
  };

  emitDownloadProgress(true);

  await runWithConcurrency(downloadItems, MC_DOWNLOAD_CONCURRENCY, async (item, index) => {
    await downloadFileWithFallback(item.urls, {
      destination: item.destination,
      expectedSha1: item.expectedSha1,
      expectedSize: item.expectedSize > 0 ? item.expectedSize : undefined,
      onProgress: (downloadedBytes) => {
        downloadedPerItem[index] =
          item.expectedSize > 0 ? Math.min(downloadedBytes, item.expectedSize) : downloadedBytes;
        emitDownloadProgress(false);
      }
    });

    if (item.expectedSize > 0) {
      downloadedPerItem[index] = item.expectedSize;
    }
    completedItems += 1;
    emitDownloadProgress(completedItems === downloadItems.length);
  });

  logLauncher(
    `[${label}] Загрузка зависимостей завершена: ${downloadItems.length} файлов`
  );
}

async function ensureVanilla1211(
  gameDir: string,
  forceVerify: boolean,
  onProgress?: (event: ProgressEvent) => void
): Promise<void> {
  const mcFolder = MinecraftFolder.from(gameDir);

  logLauncher(`Проверка клиента Minecraft ${TARGET_MINECRAFT_VERSION}...`);
  onProgress?.({
    phase: 'checking_minecraft',
    message: `Проверка клиента Minecraft ${TARGET_MINECRAFT_VERSION}...`,
    percent: 0
  });

  let needsInstall = forceVerify;
  if (!needsInstall) {
    try {
      const report = await diagnose(TARGET_MINECRAFT_VERSION, mcFolder);
      needsInstall = report.issues.length > 0;
      if (needsInstall) {
        logLauncher(
          `Обнаружено несоответствий Minecraft ${TARGET_MINECRAFT_VERSION}: ${report.issues.length}. Запуск докачки...`
        );
      }
    } catch {
      needsInstall = true;
    }
  }

  if (!needsInstall) {
    logLauncher(`Клиент Minecraft ${TARGET_MINECRAFT_VERSION} проверен и готов`);
    onProgress?.({
      phase: 'checking_minecraft',
      message: `Клиент Minecraft ${TARGET_MINECRAFT_VERSION} проверен`,
      percent: 100
    });
    return;
  }

  logLauncher(`Получение списка версий Mojang для Minecraft ${TARGET_MINECRAFT_VERSION}...`);
  onProgress?.({
    phase: 'installing_minecraft',
    message: `Получение списка версий Mojang для ${TARGET_MINECRAFT_VERSION}...`,
    percent: 2
  });

  const versionList = await withRetry(() => getVersionList(), {
    onRetry: (attempt, maxRetries, delayMs, error) => {
      logLauncher(
        `Повтор получения списка версий Mojang (${attempt}/${maxRetries}) через ${delayMs} мс: ${describeErrorCause(error)}`,
        'warn'
      );
    }
  });

  const targetMeta = versionList.versions.find((v) => v.id === TARGET_MINECRAFT_VERSION);
  if (!targetMeta) {
    throw new Error(`Версия Minecraft ${TARGET_MINECRAFT_VERSION} не найдена в Mojang API.`);
  }

  logLauncher(`Установка профиля и клиента Minecraft ${TARGET_MINECRAFT_VERSION} (${targetMeta.url})...`);
  onProgress?.({
    phase: 'installing_minecraft',
    message: `Загрузка version.json и client.jar для ${TARGET_MINECRAFT_VERSION}...`,
    percent: 5
  });

  await withRetry(
    async () => {
      try {
        await installVersionTask(targetMeta, mcFolder, {
          side: 'client'
        }).startAndWait();
      } catch (error) {
        if (extractErrorUrl(error)) {
          throw error;
        }
        throw new DownloadFailedError(
          `Не удалось установить файлы версии Minecraft ${TARGET_MINECRAFT_VERSION}: ${describeErrorCause(error)}`,
          { url: targetMeta.url, cause: error }
        );
      }
    },
    {
      onRetry: (attempt, maxRetries, delayMs, error) => {
        logLauncher(
          `Повтор установки клиента ${TARGET_MINECRAFT_VERSION} (${attempt}/${maxRetries}) через ${delayMs} мс: ${describeErrorCause(error)}`,
          'warn'
        );
      }
    }
  );

  const resolvedVanilla = await Version.parse(mcFolder, TARGET_MINECRAFT_VERSION);
  await installResolvedVersionDependencies({
    resolvedVersion: resolvedVanilla,
    mcFolder,
    forceVerify,
    phase: 'installing_minecraft',
    label: `Minecraft ${TARGET_MINECRAFT_VERSION}`,
    progressBasePercent: 10,
    progressSpanPercent: 89,
    onProgress
  });

  logLauncher(`Клиент Minecraft ${TARGET_MINECRAFT_VERSION} успешно установлен`);
  onProgress?.({
    phase: 'installing_minecraft',
    message: `Клиент Minecraft ${TARGET_MINECRAFT_VERSION} установлен`,
    percent: 100
  });
}

interface NeoForgeArtifactsCheckResult {
  valid: boolean;
  issues: string[];
  corruptedPaths: string[];
}

function findGameArgValue(gameArgs: unknown[], flag: string): string | null {
  for (let i = 0; i < gameArgs.length - 1; i += 1) {
    const nextArg = gameArgs[i + 1];
    if (gameArgs[i] === flag && typeof nextArg === 'string') {
      const value = nextArg.trim();
      if (value.length > 0) {
        return value;
      }
    }
  }
  return null;
}

async function readNeoFormArtifactConfig(
  versionJsonPath: string
): Promise<{ mcVersion: string; neoFormVersion: string } | null> {
  try {
    const raw = await readFile(versionJsonPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      inheritsFrom?: unknown;
      arguments?: { game?: unknown };
    };
    const gameArgs = Array.isArray(parsed.arguments?.game) ? parsed.arguments.game : [];
    const neoFormVersion = findGameArgValue(gameArgs, '--fml.neoFormVersion');
    if (!neoFormVersion) {
      return null;
    }

    const mcVersion =
      findGameArgValue(gameArgs, '--fml.mcVersion') ??
      (typeof parsed.inheritsFrom === 'string' && parsed.inheritsFrom.trim().length > 0
        ? parsed.inheritsFrom.trim()
        : TARGET_MINECRAFT_VERSION);

    return { mcVersion, neoFormVersion };
  } catch {
    return null;
  }
}

async function validateNeoForgeArtifacts(
  mcFolder: MinecraftFolder,
  neoforgeVersionId: string,
  neoforgeVersion: string
): Promise<NeoForgeArtifactsCheckResult> {
  const versionJsonPath = mcFolder.getVersionJson(neoforgeVersionId);
  const neoFormConfig = (await fileExists(versionJsonPath))
    ? await readNeoFormArtifactConfig(versionJsonPath)
    : null;

  const baseNeoForgeRelativePaths = [
    `net/neoforged/neoforge/${neoforgeVersion}/neoforge-${neoforgeVersion}-client.jar`,
    `net/neoforged/neoforge/${neoforgeVersion}/neoforge-${neoforgeVersion}-universal.jar`
  ];

  if (!neoFormConfig) {
    const corruptedPaths: string[] = [];
    for (const relPath of baseNeoForgeRelativePaths) {
      const fullPath = mcFolder.getLibraryByPath(relPath);
      if ((await fileExists(fullPath)) && !(await isValidNonEmptyZip(fullPath))) {
        corruptedPaths.push(fullPath);
      }
    }
    return {
      valid: false,
      issues: [`профиль ${neoforgeVersionId}.json или --fml.neoFormVersion`],
      corruptedPaths
    };
  }

  const neoFormCoord = neoFormConfig.neoFormVersion.startsWith(`${neoFormConfig.mcVersion}-`)
    ? neoFormConfig.neoFormVersion
    : `${neoFormConfig.mcVersion}-${neoFormConfig.neoFormVersion}`;

  const requiredArtifacts = [
    `net/minecraft/client/${neoFormCoord}/client-${neoFormCoord}-srg.jar`,
    `net/minecraft/client/${neoFormCoord}/client-${neoFormCoord}-extra.jar`,
    ...baseNeoForgeRelativePaths
  ];

  const issues: string[] = [];
  const corruptedPaths: string[] = [];

  await Promise.all(
    requiredArtifacts.map(async (relPath) => {
      const fullPath = mcFolder.getLibraryByPath(relPath);
      const fileName = path.basename(relPath);
      if (!(await fileExists(fullPath))) {
        issues.push(`${fileName} (отсутствует)`);
        return;
      }
      if (!(await isValidNonEmptyZip(fullPath))) {
        issues.push(`${fileName} (повреждён или пустой ZIP)`);
        corruptedPaths.push(fullPath);
      }
    })
  );

  return {
    valid: issues.length === 0,
    issues,
    corruptedPaths
  };
}

async function ensureNeoForgeClient(
  gameDir: string,
  rawNeoForgeVersion: string,
  javaPath: string,
  forceVerify: boolean,
  onProgress?: (event: ProgressEvent) => void
): Promise<string> {
  const neoforgeVersion = normalizeNeoForgeVersion(rawNeoForgeVersion);
  const neoforgeVersionId = getNeoForgeVersionId(neoforgeVersion);
  const mcFolder = MinecraftFolder.from(gameDir);
  const versionJsonPath = mcFolder.getVersionJson(neoforgeVersionId);

  logLauncher(`Проверка NeoForge ${neoforgeVersion} (${neoforgeVersionId})...`);

  const artifactsCheck = await validateNeoForgeArtifacts(
    mcFolder,
    neoforgeVersionId,
    neoforgeVersion
  );

  let alreadyInstalled = false;
  if (!forceVerify && artifactsCheck.valid && (await fileExists(versionJsonPath))) {
    try {
      const report = await diagnose(neoforgeVersionId, mcFolder);
      if (report.issues.length === 0) {
        alreadyInstalled = true;
      } else {
        logLauncher(
          `Обнаружены недостающие файлы NeoForge ${neoforgeVersion} (${report.issues.length}). Перепроверка...`
        );
      }
    } catch {
      alreadyInstalled = false;
    }
  } else if (!artifactsCheck.valid) {
    logLauncher(
      `Обязательные артефакты NeoForge ${neoforgeVersion} не прошли проверку: ${artifactsCheck.issues.join(', ')}. Требуется установка (--installClient).`,
      'warn'
    );
  }

  if (alreadyInstalled) {
    logLauncher(`NeoForge ${neoforgeVersion} уже установлен и проверен`);
    onProgress?.({
      phase: 'installing_neoforge',
      message: `NeoForge ${neoforgeVersion} уже установлен`,
      percent: 100
    });
    return neoforgeVersionId;
  }

  const tmpDir = path.join(gameDir, '.launcher-tmp');
  const installerFileName = `neoforge-${neoforgeVersion}-installer.jar`;
  const installerJarPath = path.join(tmpDir, installerFileName);
  const installerUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(neoforgeVersion)}/${encodeURIComponent(installerFileName)}`;

  await mkdir(tmpDir, { recursive: true });
  await ensureLauncherProfilesJson(gameDir);

  const shouldRunInstaller =
    forceVerify || !artifactsCheck.valid || !(await fileExists(versionJsonPath));

  if (shouldRunInstaller) {
    for (const corruptedPath of artifactsCheck.corruptedPaths) {
      try {
        await rm(corruptedPath, { force: true });
        logLauncher(
          `Удалён повреждённый артефакт NeoForge перед переустановкой: ${path.basename(corruptedPath)}`,
          'warn'
        );
      } catch (err) {
        logLauncher(
          `Не удалось удалить повреждённый артефакт ${path.basename(corruptedPath)}: ${describeErrorCause(err)}`,
          'warn'
        );
      }
    }

    logLauncher(`Скачивание установщика NeoForge: ${installerUrl}`);
    onProgress?.({
      phase: 'installing_neoforge',
      message: `Скачивание ${installerFileName}...`,
      percent: 10
    });

    await downloadFile({
      url: installerUrl,
      destination: installerJarPath,
      onProgress: (downloadedBytes, totalBytes) => {
        const ratio = totalBytes > 0 ? downloadedBytes / totalBytes : 0;
        const percent = Math.min(45, Math.max(10, Math.round(10 + ratio * 35)));
        onProgress?.({
          phase: 'installing_neoforge',
          message: `Скачивание ${installerFileName}...`,
          percent,
          completedBytes: downloadedBytes,
          totalBytes
        });
      }
    });

    logLauncher(`Запуск установщика NeoForge ${neoforgeVersion} (--installClient)...`);
    onProgress?.({
      phase: 'installing_neoforge',
      message: `Установка NeoForge ${neoforgeVersion} (--installClient)...`,
      percent: 55
    });

    try {
      await execFileAsync(
        javaPath,
        ['-Djava.awt.headless=true', '-jar', installerJarPath, '--installClient', gameDir],
        {
          cwd: gameDir,
          timeout: 10 * 60 * 1000,
          windowsHide: true,
          maxBuffer: 10 * 1024 * 1024
        }
      );
    } catch (error) {
      const err = error as Error & { stderr?: string; stdout?: string };
      const details = [err.message, err.stderr, err.stdout].filter(Boolean).join('\n');
      logLauncher(`Ошибка установщика NeoForge ${neoforgeVersion}: ${details}`, 'error');
      throw new Error(`Ошибка установки NeoForge ${neoforgeVersion}: ${details}`);
    } finally {
      await rm(installerJarPath, { force: true });
    }

    if (!(await fileExists(versionJsonPath))) {
      throw new Error(
        `Установщик NeoForge завершился, но не создал профиль ${versionJsonPath}.`
      );
    }

    const postInstallCheck = await validateNeoForgeArtifacts(
      mcFolder,
      neoforgeVersionId,
      neoforgeVersion
    );
    if (!postInstallCheck.valid) {
      throw new Error(
        `Установщик NeoForge ${neoforgeVersion} завершился, но обязательные артефакты не прошли проверку ZIP: ${postInstallCheck.issues.join(', ')}`
      );
    }
  }

  logLauncher(`Проверка библиотек NeoForge ${neoforgeVersion}...`);
  onProgress?.({
    phase: 'installing_neoforge',
    message: `Проверка библиотек NeoForge ${neoforgeVersion}...`,
    percent: 70
  });

  const resolvedNeoForge = await Version.parse(mcFolder, neoforgeVersionId);
  await installResolvedVersionDependencies({
    resolvedVersion: resolvedNeoForge,
    mcFolder,
    forceVerify,
    phase: 'installing_neoforge',
    label: `NeoForge ${neoforgeVersion}`,
    progressBasePercent: 70,
    progressSpanPercent: 29,
    onProgress
  });

  logLauncher(`NeoForge ${neoforgeVersion} установлен и проверен`);
  onProgress?.({
    phase: 'installing_neoforge',
    message: `NeoForge ${neoforgeVersion} установлен`,
    percent: 100
  });

  return neoforgeVersionId;
}

export async function ensureClientInstalled(params: {
  gameDir: string;
  neoforgeVersion: string;
  forceVerify?: boolean;
  onProgress?: (event: ProgressEvent) => void;
}): Promise<InstallClientResult> {
  const { gameDir, neoforgeVersion, forceVerify = false, onProgress } = params;

  await mkdir(gameDir, { recursive: true });

  const java = await ensureJava21(onProgress);
  if (!java.found || !java.path) {
    throw new Error('Не удалось подготовить Java 21.');
  }

  await ensureVanilla1211(gameDir, forceVerify, onProgress);

  const neoforgeVersionId = await ensureNeoForgeClient(
    gameDir,
    neoforgeVersion,
    java.path,
    forceVerify,
    onProgress
  );

  return {
    java,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    neoforgeVersionId
  };
}
