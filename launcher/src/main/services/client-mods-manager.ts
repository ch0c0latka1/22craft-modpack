import { open, readdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  CLIENT_MODS,
  DISABLED_MOD_SUFFIX,
  getClientModById,
  getDependentClientModIds,
  matchClientModByFileName,
  stripDisabledModSuffix,
  type ClientModDefinition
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

function buildModStatusMap(
  activeMap: Map<string, string[]>,
  disabledMap: Map<string, string[]>
): Map<string, ClientModItemState['status']> {
  const statusMap = new Map<string, ClientModItemState['status']>();
  for (const mod of CLIENT_MODS) {
    const activeFiles = activeMap.get(mod.id) ?? [];
    const disabledFiles = disabledMap.get(mod.id) ?? [];
    if (activeFiles.length > 0) {
      statusMap.set(mod.id, 'enabled');
    } else if (disabledFiles.length > 0) {
      statusMap.set(mod.id, 'disabled');
    } else {
      statusMap.set(mod.id, 'missing');
    }
  }
  return statusMap;
}

function findBlockingParentMod(
  mod: ClientModDefinition,
  statusMap: Map<string, ClientModItemState['status']>
): { mod: ClientModDefinition; status: ClientModItemState['status'] } | null {
  const visited = new Set<string>([mod.id]);
  let currentReqId = mod.requires;

  while (currentReqId && !visited.has(currentReqId)) {
    visited.add(currentReqId);
    const parentMod = getClientModById(currentReqId);
    if (!parentMod) {
      return null;
    }
    const parentStatus = statusMap.get(parentMod.id) ?? 'missing';
    if (parentStatus !== 'enabled') {
      return { mod: parentMod, status: parentStatus };
    }
    currentReqId = parentMod.requires;
  }

  return null;
}

function hasMissingAncestorMod(
  mod: ClientModDefinition,
  statusMap: Map<string, ClientModItemState['status']>
): boolean {
  const visited = new Set<string>([mod.id]);
  let currentReqId = mod.requires;

  while (currentReqId && !visited.has(currentReqId)) {
    visited.add(currentReqId);
    const parentMod = getClientModById(currentReqId);
    if (!parentMod) {
      return true;
    }
    const parentStatus = statusMap.get(parentMod.id) ?? 'missing';
    if (parentStatus === 'missing') {
      return true;
    }
    currentReqId = parentMod.requires;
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

  const statusMap = buildModStatusMap(activeMap, disabledMap);

  let enabledCount = 0;
  let disabledCount = 0;
  let missingCount = 0;

  const items: ClientModItemState[] = CLIENT_MODS.map((mod) => {
    const activeFiles = [...(activeMap.get(mod.id) ?? [])].sort((a, b) => a.localeCompare(b));
    const disabledFiles = [...(disabledMap.get(mod.id) ?? [])].sort((a, b) => a.localeCompare(b));

    const status = statusMap.get(mod.id) ?? 'missing';
    if (status === 'enabled') {
      enabledCount += 1;
    } else if (status === 'disabled') {
      disabledCount += 1;
    } else {
      missingCount += 1;
    }

    const parentMod = mod.requires ? getClientModById(mod.requires) : undefined;
    const blockingParent = findBlockingParentMod(mod, statusMap);

    return {
      id: mod.id,
      name: mod.name,
      description: mod.description,
      status,
      activeFiles,
      disabledFiles,
      ...(parentMod
        ? {
            requiresModId: parentMod.id,
            requiresModName: parentMod.name,
            blockedByParent: blockingParent !== null
          }
        : {})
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

  const activeMap = new Map<string, string[]>();
  const disabledMap = new Map<string, string[]>();
  for (const mod of CLIENT_MODS) {
    activeMap.set(mod.id, []);
    disabledMap.set(mod.id, []);
  }

  const matchedEntries: Array<{ fileName: string; mod: ClientModDefinition; baseName: string; isDisabled: boolean }> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const matched = matchClientModByFileName(entry.name);
    if (!matched) continue;

    const { baseName, isDisabled } = stripDisabledModSuffix(entry.name);
    if (isDisabled) {
      disabledMap.get(matched.id)?.push(entry.name);
    } else {
      activeMap.get(matched.id)?.push(entry.name);
    }
    matchedEntries.push({ fileName: entry.name, mod: matched, baseName, isDisabled });
  }

  const statusMap = buildModStatusMap(activeMap, disabledMap);

  if (modId && action === 'enable') {
    const targetMod = getClientModById(modId);
    if (targetMod) {
      const blockingParent = findBlockingParentMod(targetMod, statusMap);
      if (blockingParent) {
        const error =
          blockingParent.status === 'disabled'
            ? `Сначала включите ${blockingParent.mod.name}`
            : `Требуется установленный и включённый мод ${blockingParent.mod.name}`;
        return {
          ok: false,
          error,
          changedFiles: 0,
          state: await getClientModsState(gameDir)
        };
      }
    }
  }

  const targetModIds =
    modId && action === 'disable'
      ? new Set<string>([modId, ...getDependentClientModIds(modId)])
      : modId
        ? new Set<string>([modId])
        : null;

  const operations: RenameOperation[] = [];
  const cascadeDisabledModNames = new Set<string>();
  let primaryDisabledFileName: string | undefined;

  for (const item of matchedEntries) {
    if (targetModIds && !targetModIds.has(item.mod.id)) continue;

    if (action === 'disable' && !item.isDisabled) {
      const targetName = `${item.fileName}${DISABLED_MOD_SUFFIX}`;
      operations.push({
        from: path.join(modsDir, item.fileName),
        to: path.join(modsDir, targetName),
        fileName: item.fileName,
        targetName
      });
      if (modId) {
        if (item.mod.id === modId) {
          primaryDisabledFileName ??= item.fileName;
        } else {
          cascadeDisabledModNames.add(item.mod.name);
        }
      }
    } else if (action === 'enable' && item.isDisabled) {
      if (!modId && hasMissingAncestorMod(item.mod, statusMap)) {
        continue;
      }
      operations.push({
        from: path.join(modsDir, item.fileName),
        to: path.join(modsDir, item.baseName),
        fileName: item.fileName,
        targetName: item.baseName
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

  let scopeLabel: string;
  if (modId) {
    if (action === 'disable' && cascadeDisabledModNames.size > 0) {
      const mainLabel = primaryDisabledFileName ?? modId;
      scopeLabel = `Отключён клиентский мод (${mainLabel}) и зависимые: ${[...cascadeDisabledModNames].join(', ')}`;
    } else {
      scopeLabel = `${action === 'disable' ? 'Отключён' : 'Включён'} клиентский мод (${completed[0]?.fileName ?? modId})`;
    }
  } else {
    scopeLabel = `${action === 'disable' ? 'Отключены' : 'Включены'} клиентские моды (${completed.length} файл(ов))`;
  }
  logLauncher(scopeLabel);

  return {
    ok: true,
    changedFiles: completed.length,
    state: await getClientModsState(gameDir)
  };
}
