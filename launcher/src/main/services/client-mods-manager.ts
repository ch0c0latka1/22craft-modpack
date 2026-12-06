import { open, readdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  CLIENT_MODS,
  DISABLED_MOD_SUFFIX,
  matchClientModByFileName,
  stripDisabledModSuffix
} from '@shared/client-mods';
import type {
  ClientModItemState,
  ClientModsState,
  ToggleClientModsRequest,
  ToggleClientModsResult
} from '@shared/types';
import { describeErrorCause, fileExists } from '../utils/download';
import { logLauncher } from '../utils/logger';
import { getRunningGameState } from './game-launcher';

const GAME_RUNNING_ERROR_MESSAGE = 'Сначала закройте игру';
const FILE_LOCK_ERROR_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ETXTBSY']);

interface RenameOperation {
  from: string;
  to: string;
  fileName: string;
  targetName: string;
}

function getErrnoCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function isFileLockedError(error: unknown): boolean {
  const code = getErrnoCode(error);
  return code !== undefined && FILE_LOCK_ERROR_CODES.has(code);
}

async function isFileHandleLocked(filePath: string, anyLockError = false): Promise<boolean> {
  try {
    const handle = await open(filePath, 'r+');
    await handle.close();
    return false;
  } catch (error) {
    const code = getErrnoCode(error);
    if (code === 'ENOENT') {
      return false;
    }
    if (anyLockError) {
      return isFileLockedError(error);
    }
    return code === 'EBUSY';
  }
}

async function detectLockedModFiles(
  modsDir: string,
  allDirEntries: Array<{ name: string; isFile: () => boolean }>,
  targetOperations: RenameOperation[]
): Promise<boolean> {
  for (const op of targetOperations) {
    if (await isFileHandleLocked(op.from, true)) {
      return true;
    }
    if (await fileExists(op.to) && (await isFileHandleLocked(op.to, true))) {
      return true;
    }
  }

  // On Windows, an external Minecraft process holds sharing locks (EBUSY) on active .jar mods.
  if (process.platform === 'win32') {
    for (const entry of allDirEntries) {
      if (!entry.isFile()) continue;
      if (!entry.name.toLowerCase().endsWith('.jar')) continue;
      const fullPath = path.join(modsDir, entry.name);
      if (await isFileHandleLocked(fullPath, false)) {
        return true;
      }
    }
  }

  return false;
}

export async function getClientModsState(gameDir: string): Promise<ClientModsState> {
  const modsDir = path.join(gameDir, 'mods');
  const activeMap = new Map<string, string[]>();
  const disabledMap = new Map<string, string[]>();

  for (const mod of CLIENT_MODS) {
    activeMap.set(mod.id, []);
    disabledMap.set(mod.id, []);
  }

  let modsDirExists = false;
  try {
    const dirStat = await stat(modsDir);
    modsDirExists = dirStat.isDirectory();
  } catch {
    modsDirExists = false;
  }

  if (modsDirExists) {
    try {
      const entries = await readdir(modsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const matched = matchClientModByFileName(entry.name);
        if (!matched) continue;

        const { isDisabled } = stripDisabledModSuffix(entry.name);
        if (isDisabled) {
          disabledMap.get(matched.id)?.push(entry.name);
        } else {
          activeMap.get(matched.id)?.push(entry.name);
        }
      }
    } catch (error) {
      logLauncher(
        `Не удалось прочитать папку mods/ для проверки клиентских модов: ${describeErrorCause(error)}`,
        'warn'
      );
    }
  }

  let enabledCount = 0;
  let disabledCount = 0;
  let missingCount = 0;

  const items: ClientModItemState[] = CLIENT_MODS.map((mod) => {
    const activeFiles = [...(activeMap.get(mod.id) ?? [])].sort((a, b) => a.localeCompare(b));
    const disabledFiles = [...(disabledMap.get(mod.id) ?? [])].sort((a, b) => a.localeCompare(b));

    let status: ClientModItemState['status'];
    if (activeFiles.length > 0) {
      status = 'enabled';
      enabledCount += 1;
    } else if (disabledFiles.length > 0) {
      status = 'disabled';
      disabledCount += 1;
    } else {
      status = 'missing';
      missingCount += 1;
    }

    return {
      id: mod.id,
      name: mod.name,
      description: mod.description,
      status,
      activeFiles,
      disabledFiles
    };
  });

  return {
    modsDirExists,
    items,
    enabledCount,
    disabledCount,
    missingCount,
    hasAnyEnabled: enabledCount > 0,
    hasAnyDisabled: disabledCount > 0
  };
}

export async function toggleClientMods(params: {
  gameDir: string;
  request: ToggleClientModsRequest;
}): Promise<ToggleClientModsResult> {
  const { gameDir, request } = params;
  const { action, modId } = request;

  if (getRunningGameState().running) {
    logLauncher('Попытка переключить клиентские моды при запущенной игре.', 'warn');
    return {
      ok: false,
      error: GAME_RUNNING_ERROR_MESSAGE,
      changedFiles: 0,
      state: await getClientModsState(gameDir)
    };
  }

  const modsDir = path.join(gameDir, 'mods');
  if (!(await fileExists(modsDir))) {
    return {
      ok: false,
      error: 'Папка mods не найдена. Сначала установите сборку.',
      changedFiles: 0,
      state: await getClientModsState(gameDir)
    };
  }

  let entries;
  try {
    entries = await readdir(modsDir, { withFileTypes: true });
  } catch (error) {
    const message = isFileLockedError(error)
      ? GAME_RUNNING_ERROR_MESSAGE
      : `Не удалось открыть папку mods: ${describeErrorCause(error)}`;
    return {
      ok: false,
      error: message,
      changedFiles: 0,
      state: await getClientModsState(gameDir)
    };
  }

  const operations: RenameOperation[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const matched = matchClientModByFileName(entry.name);
    if (!matched) continue;
    if (modId && matched.id !== modId) continue;

    const { baseName, isDisabled } = stripDisabledModSuffix(entry.name);
    if (action === 'disable' && !isDisabled) {
      const targetName = `${entry.name}${DISABLED_MOD_SUFFIX}`;
      operations.push({
        from: path.join(modsDir, entry.name),
        to: path.join(modsDir, targetName),
        fileName: entry.name,
        targetName
      });
    } else if (action === 'enable' && isDisabled) {
      operations.push({
        from: path.join(modsDir, entry.name),
        to: path.join(modsDir, baseName),
        fileName: entry.name,
        targetName: baseName
      });
    }
  }

  if (operations.length === 0) {
    return {
      ok: true,
      changedFiles: 0,
      state: await getClientModsState(gameDir)
    };
  }

  if (await detectLockedModFiles(modsDir, entries, operations)) {
    logLauncher('Переключение клиентских модов отменено: файлы заняты игрой.', 'warn');
    return {
      ok: false,
      error: GAME_RUNNING_ERROR_MESSAGE,
      changedFiles: 0,
      state: await getClientModsState(gameDir)
    };
  }

  const completed: RenameOperation[] = [];
  try {
    for (const op of operations) {
      await rename(op.from, op.to);
      completed.push(op);
    }
  } catch (error) {
    for (const op of [...completed].reverse()) {
      try {
        await rename(op.to, op.from);
      } catch {
        // Best-effort rollback
      }
    }

    const locked = isFileLockedError(error);
    const errorMessage = locked
      ? GAME_RUNNING_ERROR_MESSAGE
      : `Не удалось переименовать файлы модов: ${describeErrorCause(error)}`;

    logLauncher(
      `Ошибка переключения клиентских модов (${action}): ${describeErrorCause(error)}`,
      locked ? 'warn' : 'error'
    );

    return {
      ok: false,
      error: errorMessage,
      changedFiles: 0,
      state: await getClientModsState(gameDir)
    };
  }

  const scopeLabel = modId
    ? `${action === 'disable' ? 'Отключён' : 'Включён'} клиентский мод (${completed[0]?.fileName ?? modId})`
    : `${action === 'disable' ? 'Отключены' : 'Включены'} клиентские моды (${completed.length} файл(ов))`;
  logLauncher(scopeLabel);

  return {
    ok: true,
    changedFiles: completed.length,
    state: await getClientModsState(gameDir)
  };
}
