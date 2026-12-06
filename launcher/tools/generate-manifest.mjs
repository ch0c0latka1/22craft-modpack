#!/usr/bin/env node
/**
 * Modpack manifest.json generator for GitHub raw hosting.
 * Scans mods/, config/, resourcepacks/, shaderpacks/, and kubejs/ inside a client folder,
 * computes SHA-256 hashes and byte sizes, and writes a deterministic manifest.json.
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

const MANAGED_DIRS = ['mods', 'config', 'resourcepacks', 'shaderpacks', 'kubejs'];
const CLEANUP_DIRS = ['mods'];
const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.gitkeep']);
const IGNORED_EXTENSIONS = new Set(['.tmp', '.bak', '.part', '.crdownload']);

function printHelp() {
  console.log(`
Usage:
  node tools/generate-manifest.mjs --repo <owner/repo> --neoforge <version> [options]

Options:
  -d, --dir <path>         Path to modpack client folder (default: "./modpack")
  -o, --out <path>         Output manifest.json path (default: "./manifest.json")
      --name <string>      Modpack display name (default: "22Craft Modpack")
  -v, --version <string>   Modpack version (default: "1.0.0")
      --mc <string>        Minecraft version (default: "1.21.1")
      --neoforge <string>  Exact NeoForge version (default: "21.1.268")
      --repo <owner/repo>  GitHub repository, e.g. "username/my-modpack" (required unless --base-url is set)
      --branch <string>    GitHub branch name (default: "main")
      --prefix <string>    Subfolder inside GitHub repo where client files live (default: "client")
      --base-url <url>     Custom raw base URL (overrides --repo/--branch/--prefix)
      --changelog <url>    Optional changelog.md raw URL
  -h, --help               Show this help message
`);
}

function encodePosixPath(posixPath) {
  return posixPath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

async function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function shouldIgnoreFile(fileName) {
  if (IGNORED_NAMES.has(fileName)) return true;
  const ext = path.extname(fileName).toLowerCase();
  return IGNORED_EXTENSIONS.has(ext);
}

async function collectFilesRecursively(rootDir, currentDir) {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const collected = [];

  for (const entry of entries) {
    if (shouldIgnoreFile(entry.name)) continue;

    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectFilesRecursively(rootDir, fullPath);
      collected.push(...nested);
    } else if (entry.isFile()) {
      const fileStat = await stat(fullPath);
      const relativePosix = path.relative(rootDir, fullPath).split(path.sep).join('/');
      collected.push({
        fullPath,
        relativePosix,
        size: fileStat.size
      });
    }
  }

  return collected;
}

function buildBaseRawUrl({ repo, branch, prefix, baseUrl }) {
  if (baseUrl) {
    return baseUrl.replace(/\/+$/, '');
  }
  const cleanRepo = repo.replace(/^\/+|\/+$/g, '');
  const cleanBranch = branch.replace(/^\/+|\/+$/g, '');
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
  const encodedPrefix = cleanPrefix ? `/${encodePosixPath(cleanPrefix)}` : '';
  return `https://raw.githubusercontent.com/${cleanRepo}/${encodeURIComponent(cleanBranch)}${encodedPrefix}`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string', short: 'd', default: './modpack' },
      out: { type: 'string', short: 'o', default: './manifest.json' },
      name: { type: 'string', default: '22Craft Modpack' },
      version: { type: 'string', short: 'v', default: '1.0.0' },
      mc: { type: 'string', default: '1.21.1' },
      neoforge: { type: 'string', default: '21.1.268' },
      repo: { type: 'string' },
      branch: { type: 'string', default: 'main' },
      prefix: { type: 'string', default: 'client' },
      'base-url': { type: 'string' },
      changelog: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true
  });

  if (values.help) {
    printHelp();
    process.exit(0);
  }

  if (!values.neoforge) {
    console.error('Error: --neoforge <version> cannot be empty (example: --neoforge 21.1.268).');
    process.exit(1);
  }

  if (!values.repo && !values['base-url']) {
    console.error('Error: either --repo <owner/repo> or --base-url <url> is required.');
    process.exit(1);
  }

  const sourceRoot = path.resolve(values.dir);
  const outputPath = path.resolve(values.out);

  try {
    const rootStat = await stat(sourceRoot);
    if (!rootStat.isDirectory()) {
      console.error(`Error: "${sourceRoot}" is not a directory.`);
      process.exit(1);
    }
  } catch {
    console.error(`Error: source directory "${sourceRoot}" does not exist.`);
    process.exit(1);
  }

  const baseRawUrl = buildBaseRawUrl({
    repo: values.repo ?? '',
    branch: values.branch,
    prefix: values.prefix,
    baseUrl: values['base-url']
  });

  const changelogUrl =
    values.changelog ??
    (values.repo
      ? `https://raw.githubusercontent.com/${values.repo.replace(/^\/+|\/+$/g, '')}/${encodeURIComponent(values.branch)}/changelog.md`
      : undefined);

  const presentDirs = [];
  const rawEntries = [];
  const dirCounts = {};

  for (const dirName of MANAGED_DIRS) {
    const targetDir = path.join(sourceRoot, dirName);
    try {
      const dirStat = await stat(targetDir);
      if (!dirStat.isDirectory()) continue;
      presentDirs.push(dirName);
      const files = await collectFilesRecursively(sourceRoot, targetDir);
      dirCounts[dirName] = files.length;
      rawEntries.push(...files);
    } catch {
      // Optional folder is absent in this modpack; skip safely
    }
  }

  rawEntries.sort((a, b) => a.relativePosix.localeCompare(b.relativePosix));

  const manifestFiles = [];
  let totalBytes = 0;

  for (const item of rawEntries) {
    const sha256 = await computeSha256(item.fullPath);
    totalBytes += item.size;
    manifestFiles.push({
      path: item.relativePosix,
      url: `${baseRawUrl}/${encodePosixPath(item.relativePosix)}`,
      sha256,
      size: item.size
    });
  }

  const manifest = {
    schemaVersion: 1,
    modpackName: values.name,
    modpackVersion: values.version,
    minecraftVersion: values.mc,
    neoforgeVersion: values.neoforge,
    generatedAt: new Date().toISOString(),
    ...(changelogUrl ? { changelogUrl } : {}),
    managedDirectories: presentDirs,
    cleanupDirectories: CLEANUP_DIRS,
    files: manifestFiles
  };

  await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);
  console.log(`Manifest generated: ${outputPath}`);
  console.log(`Modpack: ${manifest.modpackName} v${manifest.modpackVersion} (MC ${manifest.minecraftVersion}, NeoForge ${manifest.neoforgeVersion})`);
  console.log(`Directories: ${presentDirs.length ? presentDirs.map((d) => `${d} (${dirCounts[d]})`).join(', ') : 'none'}`);
  console.log(`Total files: ${manifestFiles.length} (${totalMb} MB)`);
}

main().catch((err) => {
  console.error('Failed to generate manifest:', err);
  process.exit(1);
});
