import { type ComponentPropsWithoutRef, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  KeyRound,
  Loader2,
  LogIn,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  User,
  WifiOff
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import {
  resolveEffectiveNeoForgeVersion,
  TARGET_MINECRAFT_VERSION
} from '@shared/constants';
import type {
  AccountsState,
  ClientModsState,
  ModpackStateSummary,
  ProgressEvent,
  PublicAccountProfile
} from '@shared/types';

interface HomeViewProps {
  accountsState: AccountsState;
  onOpenAuthModal: () => void;
  onSelectAccount: (accountId: string) => void;
  onRemoveAccount: (accountId: string) => void;
  modpackState: ModpackStateSummary | null;
  clientModsState: ClientModsState | null;
  isCheckingState: boolean;
  onRefreshState: () => void;
  onOpenClientModsModal: () => void;
  isBusy: boolean;
  isGameRunning: boolean;
  progress: ProgressEvent | null;
  errorMessage: string | null;
  onPrimaryAction: () => void;
  onKillGame: () => void;
  onOpenConsole: () => void;
}

const markdownComponents = {
  h1: (props: ComponentPropsWithoutRef<'h1'>) => (
    <h1 className="text-lg font-semibold text-zinc-100 mt-3 first:mt-0 mb-2" {...props} />
  ),
  h2: (props: ComponentPropsWithoutRef<'h2'>) => (
    <h2
      className="text-sm font-semibold text-zinc-100 mt-4 first:mt-0 mb-1.5 pb-1 border-b border-white/[0.06]"
      {...props}
    />
  ),
  h3: (props: ComponentPropsWithoutRef<'h3'>) => (
    <h3 className="text-xs font-semibold uppercase tracking-wider text-accent-text mt-3 mb-1" {...props} />
  ),
  p: (props: ComponentPropsWithoutRef<'p'>) => (
    <p className="text-sm text-zinc-300 leading-relaxed mb-2 last:mb-0" {...props} />
  ),
  ul: (props: ComponentPropsWithoutRef<'ul'>) => (
    <ul className="list-disc list-inside space-y-1 text-sm text-zinc-300 mb-2.5 pl-1" {...props} />
  ),
  ol: (props: ComponentPropsWithoutRef<'ol'>) => (
    <ol className="list-decimal list-inside space-y-1 text-sm text-zinc-300 mb-2.5 pl-1" {...props} />
  ),
  li: (props: ComponentPropsWithoutRef<'li'>) => (
    <li className="leading-relaxed text-zinc-300" {...props} />
  ),
  code: (props: ComponentPropsWithoutRef<'code'>) => (
    <code
      className="px-1.5 py-0.5 rounded bg-black/40 text-accent-soft font-mono text-xs border border-white/[0.06]"
      {...props}
    />
  ),
  a: (props: ComponentPropsWithoutRef<'a'>) => (
    <a
      className="text-accent-text hover:underline"
      target="_blank"
      rel="noreferrer"
      {...props}
    />
  ),
  blockquote: (props: ComponentPropsWithoutRef<'blockquote'>) => (
    <blockquote
      className="border-l-2 border-accent/60 pl-3 py-0.5 my-2 text-zinc-400 italic"
      {...props}
    />
  ),
  hr: (props: ComponentPropsWithoutRef<'hr'>) => (
    <hr className="border-white/[0.06] my-3" {...props} />
  )
};

export function HomeView({
  accountsState,
  onOpenAuthModal,
  onSelectAccount,
  onRemoveAccount,
  modpackState,
  clientModsState,
  isCheckingState,
  onRefreshState,
  onOpenClientModsModal,
  isBusy,
  isGameRunning,
  progress,
  errorMessage,
  onPrimaryAction,
  onKillGame,
  onOpenConsole
}: HomeViewProps) {
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const activeAccount: PublicAccountProfile | null =
    accountsState.accounts.find((acc) => acc.id === accountsState.activeAccountId) ??
    accountsState.accounts[0] ??
    null;

  useEffect(() => {
    if (!isAccountMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        accountMenuRef.current &&
        !accountMenuRef.current.contains(event.target as Node)
      ) {
        setIsAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isAccountMenuOpen]);

  useEffect(() => {
    if (isBusy || isGameRunning) {
      setIsAccountMenuOpen(false);
    }
  }, [isBusy, isGameRunning]);

  const hasActiveAccount = activeAccount !== null;
  const locked = isBusy || isGameRunning;

  const status = modpackState?.status ?? 'offline';
  const manifest = modpackState?.remoteManifest ?? null;

  const statusMeta = (() => {
    if (isCheckingState && !modpackState) {
      return {
        label: 'Проверка сборки...',
        badgeClass: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
        icon: Loader2,
        spin: true
      };
    }
    switch (status) {
      case 'ready':
        return {
          label: 'Сборка актуальна',
          badgeClass: 'bg-accent/15 text-accent-text border-accent/30',
          icon: CheckCircle2,
          spin: false
        };
      case 'update_available':
        return {
          label: 'Доступно обновление',
          badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
          icon: Download,
          spin: false
        };
      case 'not_installed':
        return {
          label: 'Требуется установка',
          badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
          icon: Download,
          spin: false
        };
      default:
        return {
          label: 'Нет связи с GitHub',
          badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
          icon: WifiOff,
          spin: false
        };
    }
  })();

  const StatusIcon = statusMeta.icon;

  const buttonConfig = (() => {
    if (isGameRunning) {
      return {
        text: 'Запущено',
        icon: Play,
        disabled: true,
        className: 'bg-zinc-700 text-zinc-300 cursor-not-allowed'
      };
    }
    if (isBusy) {
      return {
        text: 'Выполняется...',
        icon: Loader2,
        disabled: true,
        spin: true,
        className: 'bg-accent/60 text-accent-contrast cursor-not-allowed'
      };
    }
    if (status === 'not_installed') {
      return {
        text: 'Установить',
        icon: Download,
        disabled: !hasActiveAccount || isCheckingState,
        className:
          'bg-accent hover:bg-accent-hover text-accent-contrast font-semibold accent-glow'
      };
    }
    if (status === 'update_available') {
      return {
        text: 'Обновить',
        icon: Download,
        disabled: !hasActiveAccount || isCheckingState,
        className:
          'bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold shadow-lg shadow-amber-500/15'
      };
    }
    if (status === 'offline') {
      return {
        text: 'Повторить проверку',
        icon: RefreshCw,
        disabled: isCheckingState,
        className:
          'bg-white/[0.08] hover:bg-white/[0.12] text-zinc-100 font-medium border border-white/[0.1]'
      };
    }
    return {
      text: 'Играть',
      icon: Play,
      disabled: !hasActiveAccount || isCheckingState,
      className:
        'bg-accent hover:bg-accent-hover text-accent-contrast font-semibold accent-glow'
    };
  })();

  const ButtonIcon = buttonConfig.icon;
  const showProgressBar =
    isBusy || (progress !== null && progress.phase !== 'idle' && progress.phase !== 'running');

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      {/* Top Status & Action Card */}
      <section className="rounded-2xl bg-[#1d2026] accent-card-highlight border border-white/[0.07] p-5 space-y-4 shrink-0">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold tracking-tight text-zinc-50">
                {manifest?.modpackName ?? '22Craft Modpack'}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${statusMeta.badgeClass}`}
              >
                <StatusIcon className={`w-3.5 h-3.5 ${statusMeta.spin ? 'animate-spin' : ''}`} />
                {statusMeta.label}
              </span>
            </div>

            <div className="flex items-center gap-3 text-xs text-zinc-400 flex-wrap">
              <span>
                Версия сборки:{' '}
                <strong className="text-zinc-200 font-medium">
                  {manifest?.modpackVersion ?? modpackState?.installedVersion ?? '—'}
                </strong>
              </span>
              <span className="text-zinc-600">•</span>
              <span>
                Minecraft{' '}
                <strong className="text-zinc-200 font-medium">
                  {manifest?.minecraftVersion ?? TARGET_MINECRAFT_VERSION}
                </strong>
              </span>
              <span className="text-zinc-600">•</span>
              <span>
                NeoForge{' '}
                <strong className="text-zinc-200 font-medium">
                  {resolveEffectiveNeoForgeVersion(manifest?.neoforgeVersion)}
                </strong>
              </span>
              {modpackState && (modpackState.missingOrOutdatedCount > 0 || modpackState.extraModsCount > 0) && (
                <>
                  <span className="text-zinc-600">•</span>
                  <span className="text-amber-300">
                    {modpackState.missingOrOutdatedCount > 0 &&
                      `К загрузке: ${modpackState.missingOrOutdatedCount}`}
                    {modpackState.missingOrOutdatedCount > 0 && modpackState.extraModsCount > 0 && ', '}
                    {modpackState.extraModsCount > 0 &&
                      `Лишних модов: ${modpackState.extraModsCount}`}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onRefreshState}
            disabled={isCheckingState || isBusy}
            title="Обновить статус сборки с GitHub"
            className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-zinc-300 border border-white/[0.06] transition-colors disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${isCheckingState ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Active Account Selector & Smart Primary Button */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-3">
          <div className="flex-1 space-y-1.5 min-w-0" ref={accountMenuRef}>
            <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
              <span>Игровой аккаунт</span>
              {accountsState.accounts.length > 0 && (
                <button
                  type="button"
                  disabled={locked}
                  onClick={onOpenAuthModal}
                  className="inline-flex items-center gap-1 text-[11px] text-accent-text hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Plus className="w-3 h-3" />
                  <span>Добавить аккаунт</span>
                </button>
              )}
            </div>

            {activeAccount ? (
              <div className="relative">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => setIsAccountMenuOpen((open) => !open)}
                  className="w-full h-11 px-3 rounded-xl bg-[#14161b] hover:bg-[#171a20] border border-white/[0.09] hover:border-white/[0.16] transition-colors flex items-center justify-between gap-2.5 text-left cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                        activeAccount.provider === 'microsoft'
                          ? 'bg-accent/15 border-accent/35 text-accent-text'
                          : 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                      }`}
                    >
                      {activeAccount.provider === 'microsoft' ? (
                        <ShieldCheck className="w-4 h-4" />
                      ) : (
                        <KeyRound className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-semibold text-zinc-100 truncate">
                          {activeAccount.username}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border shrink-0 ${
                            activeAccount.provider === 'microsoft'
                              ? 'bg-accent/15 text-accent-text border-accent/30'
                              : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                          }`}
                        >
                          {activeAccount.provider === 'microsoft' ? 'Microsoft' : 'Ely.by'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 text-zinc-400 shrink-0">
                    {accountsState.accounts.length > 1 && (
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400">
                        {accountsState.accounts.length}
                      </span>
                    )}
                    <ChevronDown
                      className={`w-4 h-4 transition-transform ${
                        isAccountMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                </button>

                {isAccountMenuOpen && (
                  <div className="absolute left-0 right-0 top-12 z-30 rounded-xl bg-[#181b21] border border-white/[0.12] shadow-2xl p-1.5 space-y-1">
                    <div className="max-h-52 overflow-y-auto space-y-1">
                      {accountsState.accounts.map((acc) => {
                        const isCurrent = acc.id === activeAccount.id;
                        return (
                          <div
                            key={acc.id}
                            className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg transition-colors ${
                              isCurrent
                                ? 'bg-accent/12 border border-accent/30'
                                : 'hover:bg-white/[0.05] border border-transparent'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelectAccount(acc.id);
                                setIsAccountMenuOpen(false);
                              }}
                              className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                            >
                              {acc.provider === 'microsoft' ? (
                                <ShieldCheck className="w-4 h-4 text-accent-text shrink-0" />
                              ) : (
                                <KeyRound className="w-4 h-4 text-sky-300 shrink-0" />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-zinc-100 truncate">
                                  {acc.username}
                                </div>
                                <div className="text-[10px] text-zinc-400">
                                  {acc.provider === 'microsoft' ? 'Mojang / Microsoft' : 'Ely.by'}
                                </div>
                              </div>
                              {isCurrent && (
                                <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                              )}
                            </button>

                            <button
                              type="button"
                              title="Удалить аккаунт из лаунчера"
                              onClick={() => {
                                onRemoveAccount(acc.id);
                                if (accountsState.accounts.length <= 1) {
                                  setIsAccountMenuOpen(false);
                                }
                              }}
                              className="p-1.5 rounded-md text-zinc-400 hover:text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <div className="pt-1 border-t border-white/[0.07]">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAccountMenuOpen(false);
                          onOpenAuthModal();
                        }}
                        className="w-full px-2.5 py-2 rounded-lg text-xs font-medium text-accent-text hover:bg-accent/10 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Войти в другой аккаунт</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={locked}
                  onClick={onOpenAuthModal}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#14161b] hover:bg-[#191d24] border border-accent/40 hover:border-accent/70 transition-colors flex items-center justify-between gap-3 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <User className="w-4 h-4 text-accent-text shrink-0" />
                    <span className="text-sm text-zinc-200 font-medium truncate">
                      Войти через Microsoft или Ely.by
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent-text shrink-0">
                    <LogIn className="w-3.5 h-3.5" />
                    Войти
                  </span>
                </button>
                <p className="text-[11px] text-zinc-400">
                  Для запуска игры войдите в аккаунт Mojang / Microsoft (приоритетный) или Ely.by.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-col items-stretch sm:items-end gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenClientModsModal}
              disabled={isBusy}
              title={
                clientModsState && clientModsState.disabledCount > 0
                  ? `Клиентские моды (отключено: ${clientModsState.disabledCount})`
                  : 'Управление клиентскими модами'
              }
              className="h-8 px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-zinc-200 text-xs font-medium border border-white/[0.06] transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed self-end"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-accent-text shrink-0" />
              <span>Клиентские моды</span>
              {clientModsState && clientModsState.disabledCount > 0 && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                  aria-hidden="true"
                />
              )}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={buttonConfig.disabled}
                onClick={status === 'offline' ? onRefreshState : onPrimaryAction}
                className={`h-11 px-6 rounded-xl flex items-center justify-center gap-2 text-sm transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed min-w-[168px] ${buttonConfig.className}`}
              >
                <ButtonIcon className={`w-4 h-4 ${buttonConfig.spin ? 'animate-spin' : ''}`} />
                <span>{buttonConfig.text}</span>
              </button>

              {isGameRunning && (
                <>
                  <button
                    type="button"
                    onClick={onOpenConsole}
                    className="h-11 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 text-xs font-medium border border-white/[0.08] transition-colors cursor-pointer"
                  >
                    Логи
                  </button>
                  <button
                    type="button"
                    onClick={onKillGame}
                    title="Принудительно завершить процесс игры"
                    className="h-11 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition-colors cursor-pointer flex items-center justify-center"
                  >
                    <Square className="w-4 h-4 fill-current" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Detailed Progress Bar */}
        {showProgressBar && progress && (
          <div className="pt-1 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-300 truncate pr-3">{progress.message}</span>
              <span className="font-mono text-zinc-400 shrink-0">{progress.percent}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#111317] overflow-hidden border border-white/[0.05]">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  progress.phase === 'error' ? 'bg-rose-500' : 'bg-accent'
                }`}
                style={{
                  width: `${Math.max(2, Math.min(100, progress.percent))}%`,
                  boxShadow:
                    progress.phase === 'error' ? undefined : '0 0 12px var(--theme-accent-glow)'
                }}
              />
            </div>
          </div>
        )}

        {/* Error Alert */}
        {(errorMessage || (status === 'offline' && modpackState?.error)) && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 max-h-36 overflow-y-auto select-text">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0 break-words whitespace-pre-line">
              {errorMessage ?? modpackState?.error}
            </div>
          </div>
        )}
      </section>

      {/* Changelog / News Block */}
      <section className="flex-1 min-h-0 rounded-2xl bg-[#1d2026] border border-white/[0.07] flex flex-col overflow-hidden">
        <div className="px-5 py-3 border-b border-white/[0.06] flex items-center justify-between shrink-0">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Новости и список изменений
          </h2>
          {manifest?.generatedAt && (
            <span className="text-[11px] text-zinc-500">
              Обновлено: {new Date(manifest.generatedAt).toLocaleDateString('ru-RU')}
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 select-text">
          {modpackState?.changelog ? (
            <ReactMarkdown components={markdownComponents}>
              {modpackState.changelog}
            </ReactMarkdown>
          ) : (
            <p className="text-sm text-zinc-500">
              Список изменений пока недоступен. Добавьте файл <code className="font-mono text-zinc-400">changelog.md</code> в репозиторий сборки на GitHub.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
