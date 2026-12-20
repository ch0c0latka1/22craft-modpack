import { useEffect } from 'react';
import {
  AlertCircle,
  Loader2,
  Power,
  PowerOff,
  SlidersHorizontal,
  X
} from 'lucide-react';
import type { ClientModsState } from '@shared/types';

interface ClientModsModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientModsState: ClientModsState | null;
  isLoading: boolean;
  isToggling: boolean;
  isBusy: boolean;
  errorMessage: string | null;
  onToggleAll: (action: 'enable' | 'disable') => void;
  onToggleSingle: (modId: string, action: 'enable' | 'disable') => void;
}

export function ClientModsModal({
  isOpen,
  onClose,
  clientModsState,
  isLoading,
  isToggling,
  isBusy,
  errorMessage,
  onToggleAll,
  onToggleSingle
}: ClientModsModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isToggling) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isToggling, onClose]);

  if (!isOpen) return null;

  const items = clientModsState?.items ?? [];
  const enabledCount = clientModsState?.enabledCount ?? 0;
  const disabledCount = clientModsState?.disabledCount ?? 0;
  const hasAnyEnabled = clientModsState?.hasAnyEnabled ?? false;
  const hasAnyDisabled = clientModsState?.hasAnyDisabled ?? false;
  const hasAnyPresent = hasAnyEnabled || hasAnyDisabled;

  const bulkAction: 'enable' | 'disable' = hasAnyEnabled ? 'disable' : 'enable';
  const bulkButtonDisabled = isLoading || isToggling || isBusy || !hasAnyPresent;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isToggling) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="client-mods-modal-title"
        className="w-full max-w-2xl rounded-2xl bg-[#1a1d23] border border-white/[0.1] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between bg-[#15171c] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-accent/15 border border-accent/30 flex items-center justify-center text-accent-text shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="client-mods-modal-title" className="text-sm font-semibold text-zinc-100">
                Клиентские моды
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">
                {clientModsState?.modsDirExists
                  ? `Включено: ${enabledCount} • Отключено: ${disabledCount} • Всего в списке: ${items.length}`
                  : 'Папка mods ещё не создана — сначала установите сборку'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isToggling}
            onClick={onClose}
            aria-label="Закрыть окно клиентских модов"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3.5 overflow-hidden flex flex-col min-h-0">
          {/* Bulk Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-[#14161b] border border-white/[0.07] shrink-0">
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-semibold text-zinc-100">
                Быстрое управление всеми клиентскими модами
              </div>
              <p className="text-[11px] text-zinc-400">
                Отключённые моды получают суффикс{' '}
                <code className="px-1 py-0.5 rounded bg-black/40 text-zinc-300 font-mono text-[10px]">
                  .disabled
                </code>{' '}
                и не перекачиваются лаунчером.
              </p>
            </div>

            <button
              type="button"
              disabled={bulkButtonDisabled}
              onClick={() => onToggleAll(bulkAction)}
              className={`h-10 px-4 rounded-xl text-xs font-semibold transition-all inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                !hasAnyPresent
                  ? 'bg-white/[0.06] text-zinc-400 border border-white/[0.08]'
                  : bulkAction === 'disable'
                    ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/35'
                    : 'bg-accent hover:bg-accent-hover text-accent-contrast accent-glow'
              }`}
            >
              {isToggling ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : bulkAction === 'disable' ? (
                <PowerOff className="w-4 h-4" />
              ) : (
                <Power className="w-4 h-4" />
              )}
              <span>
                {!hasAnyPresent
                  ? 'Моды не найдены'
                  : bulkAction === 'disable'
                    ? 'Отключить клиентские моды'
                    : 'Включить клиентские моды'}
              </span>
            </button>
          </div>

          {/* Error Notification (e.g. Сначала закройте игру) */}
          {errorMessage && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 shrink-0 select-text">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="min-w-0 break-words whitespace-pre-line font-medium">
                {errorMessage}
              </div>
            </div>
          )}

          {/* Individual Mods List */}
          <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-2">
            {isLoading && !clientModsState ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-accent-text" />
                <span>Сканирование папки mods...</span>
              </div>
            ) : (
              items.map((item) => {
                const isEnabled = item.status === 'enabled';
                const isDisabled = item.status === 'disabled';
                const isMissing = item.status === 'missing';
                const isBlockedByParent = Boolean(item.blockedByParent);
                const switchDisabled =
                  isMissing || isToggling || isBusy || (!isEnabled && isBlockedByParent);
                const switchTitle =
                  !isEnabled && isBlockedByParent && item.requiresModName
                    ? `Сначала включите ${item.requiresModName}`
                    : undefined;

                return (
                  <div
                    key={item.id}
                    className={`rounded-xl bg-[#14161b] border border-white/[0.07] px-3.5 py-2.5 flex items-start justify-between gap-3 ${
                      item.requiresModName ? 'ml-4' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-zinc-100">{item.name}</span>
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md border ${
                            isEnabled
                              ? 'bg-accent/15 text-accent-text border-accent/30'
                              : isDisabled
                                ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                                : 'bg-white/[0.04] text-zinc-500 border-white/[0.07]'
                          }`}
                        >
                          {isEnabled ? 'Включён' : isDisabled ? 'Отключён' : 'Не установлен'}
                        </span>
                        {item.requiresModName && (
                          <span
                            className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md border ${
                              isBlockedByParent && !isMissing
                                ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                                : 'bg-white/[0.04] text-zinc-400 border-white/[0.07]'
                            }`}
                          >
                            {isBlockedByParent && !isMissing
                              ? `Требуется ${item.requiresModName}`
                              : `Зависит от ${item.requiresModName}`}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed mt-1">
                        {item.description}
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={isEnabled}
                      aria-label={`${isEnabled ? 'Отключить' : 'Включить'} ${item.name}`}
                      title={switchTitle}
                      disabled={switchDisabled}
                      onClick={() => onToggleSingle(item.id, isEnabled ? 'disable' : 'enable')}
                      className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        isEnabled
                          ? 'bg-accent border-accent/60'
                          : 'bg-[#1a1d23] border-white/[0.12]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                          isEnabled
                            ? 'translate-x-6 bg-accent-contrast'
                            : 'translate-x-1 bg-zinc-400'
                        }`}
                      />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
