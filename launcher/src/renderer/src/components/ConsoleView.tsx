import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Square, Trash2 } from 'lucide-react';
import type { LogEntry } from '@shared/types';

interface ConsoleViewProps {
  logs: LogEntry[];
  isGameRunning: boolean;
  onClearLogs: () => void;
  onKillGame: () => void;
}

export function ConsoleView({
  logs,
  isGameRunning,
  onClearLogs,
  onKillGame
}: ConsoleViewProps) {
  const [autoScroll, setAutoScroll] = useState(true);
  const [onlyWarningsAndErrors, setOnlyWarningsAndErrors] = useState(false);
  const [copied, setCopied] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const visibleLogs = onlyWarningsAndErrors
    ? logs.filter((entry) => entry.level === 'warn' || entry.level === 'error')
    : logs;

  useEffect(() => {
    if (autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [visibleLogs.length, autoScroll]);

  const handleCopyAll = async () => {
    const text = logs
      .map((entry) => `[${entry.timestamp}] [${entry.source.toUpperCase()}] ${entry.message}`)
      .join('\n');
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="h-full flex flex-col rounded-2xl bg-[#1d2026] border border-white/[0.07] overflow-hidden">
      {/* Toolbar */}
      <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 shrink-0 bg-[#181b20]">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            Консоль игры
          </span>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-white/[0.05] text-zinc-400">
            {visibleLogs.length} строк
          </span>
          {isGameRunning && (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-accent-text font-medium">
              <span
                className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse"
                style={{ boxShadow: '0 0 8px var(--theme-accent-glow)' }}
              />
              Активна
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer px-2 py-1 rounded-lg hover:bg-white/[0.05]">
            <input
              type="checkbox"
              checked={onlyWarningsAndErrors}
              onChange={(e) => setOnlyWarningsAndErrors(e.target.checked)}
              className="accent-accent rounded"
            />
            <span>Только WARN / ERROR</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer px-2 py-1 rounded-lg hover:bg-white/[0.05]">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="accent-accent rounded"
            />
            <span>Автоскролл</span>
          </label>

          {isGameRunning && (
            <button
              type="button"
              onClick={onKillGame}
              className="h-8 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-medium border border-rose-500/30 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              Остановить
            </button>
          )}

          <button
            type="button"
            onClick={onClearLogs}
            disabled={logs.length === 0}
            className="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-zinc-300 text-xs border border-white/[0.07] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Очистить
          </button>

          <button
            type="button"
            onClick={() => void handleCopyAll()}
            disabled={logs.length === 0}
            className="h-8 px-3 rounded-lg bg-accent/15 hover:bg-accent/25 text-accent-text text-xs font-medium border border-accent/30 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Скопировано' : 'Скопировать лог'}</span>
          </button>
        </div>
      </div>

      {/* Log Output */}
      <div className="flex-1 overflow-y-auto p-3 bg-[#111317] font-mono text-xs leading-relaxed select-text space-y-0.5">
        {visibleLogs.length === 0 ? (
          <div className="h-full flex items-center justify-center text-zinc-500 text-xs">
            {logs.length === 0
              ? 'Логи появятся здесь по мере работы лаунчера и после запуска Minecraft.'
              : 'Нет записей уровня WARN или ERROR.'}
          </div>
        ) : (
          visibleLogs.map((entry) => {
            const lineColor =
              entry.level === 'error'
                ? 'text-rose-300 bg-rose-500/[0.08]'
                : entry.level === 'warn'
                  ? 'text-amber-200 bg-amber-500/[0.06]'
                  : entry.source === 'launcher'
                    ? 'text-accent-soft'
                    : 'text-zinc-300';

            return (
              <div key={entry.id} className={`px-2 py-0.5 rounded break-all ${lineColor}`}>
                <span className="text-zinc-500 mr-2">[{entry.timestamp}]</span>
                <span>{entry.message}</span>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
