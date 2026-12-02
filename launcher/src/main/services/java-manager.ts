import { execFile } from 'node:child_process';
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import AdmZip from 'adm-zip';
import { app } from 'electron';
import * as tar from 'tar';
import {
  APP_DIR_NAME,
  APP_USER_AGENT,
  LEGACY_APP_DIR_NAME,
  REQUIRED_JAVA_MAJOR
} from '@shared/constants';
import type { JavaInfo, JavaSource, ProgressEvent } from '@shared/types';
import {
  describeErrorCause,
  downloadFile,
  fetchWithRetry,
  fileExists
} from '../utils/download';
import { logLauncher } from '../utils/logger';

const execFileAsync = promisify(execFile);

interface AdoptiumAssetResponse {
  binary?: {
    package?: {
      checksum?: string;
      link: string;
      name: string;
      size: number;
    };
  };
  version_data?: {
    major?: number;
    semver?: string;
  };
}

function getJavaExecutableName(): string {
  return process.platform === 'win32' ? 'java.exe' : 'java';
}

export function getManagedJavaRoot(): string {
  return path.join(app.getPath('appData'), APP_DIR_NAME, 'runtime', 'java-21');
}

function getLegacyManagedJavaRoot(): string {
  return path.join(app.getPath('appData'), LEGACY_APP_DIR_NAME, 'runtime', 'java-21');
}

function getAdoptiumOs(): 'windows' | 'linux' | 'mac' {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'linux') return 'linux';
  if (process.platform === 'darwin') return 'mac';
  throw new Error(`Неподдерживаемая ОС для Adoptium JRE 21: ${process.platform}`);
}

function getAdoptiumArch(): 'x64' | 'aarch64' {
  if (process.arch === 'x64') return 'x64';
  if (process.arch === 'arm64') return 'aarch64';
  throw new Error(`Неподдерживаемая архитектура для Adoptium JRE 21: ${process.arch}`);
}

async function probeJavaBinary(javaExecutable: string): Promise<{ major: number; version: string } | null> {
  try {
    const { stdout, stderr } = await execFileAsync(javaExecutable, ['-version'], {
      timeout: 5000,
      windowsHide: true
    });
    const output = `${stderr}\n${stdout}`;
    const match = output.match(/version\s+"(\d+)(?:\.(\d+)\.(\d+)[^"]*)?"/);
    if (!match) return null;

    const firstNum = Number.parseInt(match[1], 10);
    const major = firstNum === 1 && match[2] ? Number.parseInt(match[2], 10) : firstNum;
    const version = match[0].replace(/^version\s+"/, '').replace(/"$/, '');
    return { major, version };
  } catch {
    return null;
  }
}

async function findJavaRootInExtractedDir(stagingDir: string): Promise<string> {
  const exeName = getJavaExecutableName();
  const directBin = path.join(stagingDir, 'bin', exeName);
  if (await fileExists(directBin)) {
    return stagingDir;
  }

  const entries = await readdir(stagingDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const nestedCandidate = path.join(stagingDir, entry.name);
    if (await fileExists(path.join(nestedCandidate, 'bin', exeName))) {
      return nestedCandidate;
    }
    const macContentsHome = path.join(nestedCandidate, 'Contents', 'Home');
    if (await fileExists(path.join(macContentsHome, 'bin', exeName))) {
      return macContentsHome;
    }
  }

  throw new Error('Распакованный архив Adoptium JRE 21 не содержит bin/java.');
}

async function ensureLinuxExecutablePermissions(javaRoot: string): Promise<void> {
  if (process.platform === 'win32') return;

  const binDir = path.join(javaRoot, 'bin');
  const binEntries = await readdir(binDir, { withFileTypes: true });
  for (const entry of binEntries) {
    if (entry.isFile() || entry.isSymbolicLink()) {
      await chmod(path.join(binDir, entry.name), 0o755);
    }
  }

  // jspawnhelper / jexec are needed by ProcessBuilder on Linux
  const helpers = [
    path.join(javaRoot, 'lib', 'jspawnhelper'),
    path.join(javaRoot, 'lib', 'jexec')
  ];
  for (const helper of helpers) {
    if (await fileExists(helper)) {
      await chmod(helper, 0o755);
    }
  }
}

async function collectSystemJavaCandidates(): Promise<string[]> {
  const exeName = getJavaExecutableName();
  const candidates = new Set<string>();

  if (process.env.JAVA_HOME) {
    candidates.add(path.join(process.env.JAVA_HOME, 'bin', exeName));
  }

  candidates.add(exeName);

  const searchRoots =
    process.platform === 'win32'
      ? [
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Eclipse Adoptium'),
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Java'),
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft'),
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'BellSoft')
        ]
      : ['/usr/lib/jvm', '/usr/local/lib/jvm', '/opt/java'];

  for (const root of searchRoots) {
    try {
      const rootStat = await stat(root);
      if (!rootStat.isDirectory()) continue;
      const entries = await readdir(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        candidates.add(path.join(root, entry.name, 'bin', exeName));
      }
    } catch {
      // Directory does not exist on this system
    }
  }

  return [...candidates];
}

export async function checkJava21(): Promise<JavaInfo> {
  const exeName = getJavaExecutableName();
  const managedRoots = [getManagedJavaRoot(), getLegacyManagedJavaRoot()];

  for (const root of managedRoots) {
    const managedExe = path.join(root, 'bin', exeName);
    if (await fileExists(managedExe)) {
      await ensureLinuxExecutablePermissions(root);
      const probe = await probeJavaBinary(managedExe);
      if (probe && probe.major === REQUIRED_JAVA_MAJOR) {
        return {
          found: true,
          path: managedExe,
          version: probe.version,
          major: probe.major,
          source: 'local'
        };
      }
    }
  }

  const systemCandidates = await collectSystemJavaCandidates();
  for (const candidate of systemCandidates) {
    const probe = await probeJavaBinary(candidate);
    if (probe && probe.major === REQUIRED_JAVA_MAJOR) {
      const source: JavaSource = 'system';
      return {
        found: true,
        path: candidate,
        version: probe.version,
        major: probe.major,
        source
      };
    }
  }

  return { found: false };
}

async function fetchAdoptiumJre21Metadata(): Promise<{
  url: string;
  filename: string;
  size: number;
  checksum?: string;
}> {
  const osName = getAdoptiumOs();
  const arch = getAdoptiumArch();
  const apiUrl = `https://api.adoptium.net/v3/assets/latest/${REQUIRED_JAVA_MAJOR}/hotspot?image_type=jre&os=${osName}&architecture=${arch}`;

  const response = await fetchWithRetry(apiUrl, {
    headers: {
      Accept: 'application/json',
      'User-Agent': APP_USER_AGENT
    }
  });

  const assets = (await response.json()) as AdoptiumAssetResponse[];
  const pkg = assets[0]?.binary?.package;
  if (!pkg?.link || !pkg.name) {
    throw new Error(`Не найден дистрибутив Adoptium JRE 21 для ${osName}/${arch}.`);
  }

  return {
    url: pkg.link,
    filename: pkg.name,
    size: pkg.size,
    checksum: pkg.checksum
  };
}

export async function ensureJava21(
  onProgress?: (event: ProgressEvent) => void
): Promise<JavaInfo> {
  logLauncher('Поиск и проверка Java 21...');
  onProgress?.({
    phase: 'checking_java',
    message: 'Проверка наличия Java 21...',
    percent: 0
  });

  const existing = await checkJava21();
  if (existing.found && existing.path) {
    logLauncher(
      `Найдена Java ${existing.version ?? REQUIRED_JAVA_MAJOR} (${existing.source ?? 'local'}): ${existing.path}`
    );
    onProgress?.({
      phase: 'checking_java',
      message: `Найдена Java ${existing.version ?? REQUIRED_JAVA_MAJOR}`,
      percent: 100
    });
    return existing;
  }

  const runtimeRoot = path.dirname(getManagedJavaRoot());
  const tmpDir = path.join(runtimeRoot, 'tmp');
  const stagingDir = path.join(runtimeRoot, 'java-21-staging');
  const finalDir = getManagedJavaRoot();

  await mkdir(tmpDir, { recursive: true });
  await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingDir, { recursive: true });

  logLauncher('Java 21 не найдена. Получение дистрибутива Adoptium Temurin JRE 21...');
  onProgress?.({
    phase: 'downloading_java',
    message: 'Получение ссылки Adoptium Temurin JRE 21...',
    percent: 2
  });

  try {
    const meta = await fetchAdoptiumJre21Metadata();
    const archivePath = path.join(tmpDir, meta.filename);

    logLauncher(`Скачивание Java 21 (${meta.filename}): ${meta.url}`);
    await downloadFile({
      url: meta.url,
      destination: archivePath,
      expectedSha256: meta.checksum,
      expectedSize: meta.size,
      onProgress: (downloadedBytes, totalBytes) => {
        const ratio = totalBytes > 0 ? downloadedBytes / totalBytes : 0;
        const percent = Math.min(85, Math.max(5, Math.round(5 + ratio * 80)));
        const downloadedMb = (downloadedBytes / (1024 * 1024)).toFixed(1);
        const totalMb = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : '?';
        onProgress?.({
          phase: 'downloading_java',
          message: `Скачивание Java 21 (${downloadedMb} / ${totalMb} МБ)...`,
          percent,
          completedBytes: downloadedBytes,
          totalBytes
        });
      }
    });

    logLauncher(`Распаковка Java 21 из ${meta.filename}...`);
    onProgress?.({
      phase: 'downloading_java',
      message: 'Распаковка Java 21...',
      percent: 90
    });

    if (meta.filename.endsWith('.zip')) {
      const zip = new AdmZip(archivePath);
      zip.extractAllTo(stagingDir, true);
    } else if (meta.filename.endsWith('.tar.gz') || meta.filename.endsWith('.tgz')) {
      await tar.extract({
        file: archivePath,
        cwd: stagingDir
      });
    } else {
      throw new Error(`Неизвестный формат архива Java 21: ${meta.filename}`);
    }

    const extractedHome = await findJavaRootInExtractedDir(stagingDir);
    await rm(finalDir, { recursive: true, force: true });
    await rename(extractedHome, finalDir);
    await rm(stagingDir, { recursive: true, force: true });
    await rm(archivePath, { force: true });

    await ensureLinuxExecutablePermissions(finalDir);

    const javaExecutable = path.join(finalDir, 'bin', getJavaExecutableName());
    const probe = await probeJavaBinary(javaExecutable);
    if (!probe || probe.major !== REQUIRED_JAVA_MAJOR) {
      throw new Error('Распакованная Java 21 не прошла проверку запуска (-version).');
    }

    logLauncher(`Java ${probe.version} успешно установлена: ${javaExecutable}`);
    onProgress?.({
      phase: 'downloading_java',
      message: `Java ${probe.version} готова к работе`,
      percent: 100
    });

    return {
      found: true,
      path: javaExecutable,
      version: probe.version,
      major: probe.major,
      source: 'downloaded'
    };
  } catch (error) {
    logLauncher(`Ошибка подготовки Java 21: ${describeErrorCause(error)}`, 'error');
    throw error;
  }
}
