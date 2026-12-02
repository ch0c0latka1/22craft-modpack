import type { BrowserWindow } from 'electron';
import { MAX_MAIN_LOG_BUFFER } from '@shared/constants';
import { IPC_CHANNELS } from '@shared/ipc';
import type { LogEntry, LogLevel } from '@shared/types';

let nextLogId = 1;
const logBuffer: LogEntry[] = [];
let getMainWindowRef: (() => BrowserWindow | null) | null = null;

export function setLogWindowGetter(getter: () => BrowserWindow | null): void {
  getMainWindowRef = getter;
}

export function formatTimestamp(date = new Date()): string {
  return date.toTimeString().slice(0, 8);
}

export function classifyLogLevel(source: 'launcher' | 'stdout' | 'stderr', line: string): LogLevel {
  if (
    /\b(ERROR|FATAL)\b/i.test(line) ||
    /Exception:|Caused by:|java\.lang\.\w+Error/i.test(line)
  ) {
    return 'error';
  }
  if (/\bWARN(ING)?\b/i.test(line) || source === 'stderr') {
    return 'warn';
  }
  return 'info';
}

export function appendLog(
  entry: Omit<LogEntry, 'id' | 'timestamp'> & { timestamp?: string }
): LogEntry {
  const fullEntry: LogEntry = {
    id: nextLogId++,
    timestamp: entry.timestamp ?? formatTimestamp(),
    source: entry.source,
    level: entry.level,
    message: entry.message
  };

  logBuffer.push(fullEntry);
  if (logBuffer.length > MAX_MAIN_LOG_BUFFER) {
    logBuffer.splice(0, logBuffer.length - MAX_MAIN_LOG_BUFFER);
  }

  const win = getMainWindowRef?.();
  if (win && !win.isDestroyed()) {
    win.webContents.send(IPC_CHANNELS.EVENT_LOG, fullEntry);
  }

  if (fullEntry.source === 'launcher') {
    const prefix = `[${fullEntry.timestamp}] [Launcher]`;
    if (fullEntry.level === 'error') {
      console.error(prefix, fullEntry.message);
    } else if (fullEntry.level === 'warn') {
      console.warn(prefix, fullEntry.message);
    } else {
      console.log(prefix, fullEntry.message);
    }
  }

  return fullEntry;
}

export function logLauncher(message: string, level: LogLevel = 'info'): LogEntry {
  return appendLog({
    source: 'launcher',
    level,
    message
  });
}

export function getLogHistory(): LogEntry[] {
  return [...logBuffer];
}

export function clearLogHistory(): void {
  logBuffer.length = 0;
}
