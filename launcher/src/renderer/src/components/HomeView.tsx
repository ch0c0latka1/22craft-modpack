import type { ComponentPropsWithoutRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Square,
  User,
  WifiOff
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { NICKNAME_REGEX, TARGET_MINECRAFT_VERSION } from '@shared/constants';
import type { ModpackStateSummary, ProgressEvent } from '@shared/types';

interface HomeViewProps {
  nickname: string;
  onNicknameChange: (value: string) => void;
  modpackState: ModpackStateSummary | null;
  isCheckingState: boolean;
  onRefreshState: () => void;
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
  nickname,
  onNicknameChange,
  modpackState,
  isCheckingState,
  onRefreshState,
  isBusy,
  isGameRunning,
  progress,
  errorMessage,
  onPrimaryAction,
  onKillGame,
  onOpenConsole
}: HomeViewProps) {
  const trimmedNickname = nickname.trim();
  const isNicknameValid = NICKNAME_REGEX.test(trimmedNickname);
  const showNicknameError = trimmedNickname.length > 0 && !isNicknameValid;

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
        disabled: !isNicknameValid || isCheckingState,
        className:
          'bg-accent hover:bg-accent-hover text-accent-contrast font-semibold accent-glow'
      };
    }
    if (status === 'update_available') {
      return {
        text: 'Обновить',
        icon: Download,
        disabled: !isNicknameValid || isCheckingState,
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
      disabled: !isNicknameValid || isCheckingState,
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
              {manifest?.neoforgeVersion && (
                <>
                  <span className="text-zinc-600">•</span>
                  <span>
                    NeoForge{' '}
                    <strong className="text-zinc-200 font-medium">{manifest.neoforgeVersion}</strong>
                  </span>
                </>
              )}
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

        {/* Player Nickname & Smart Primary Button */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-3">
          <div className="flex-1 space-y-1.5">
            <label
              htmlFor="nickname-input"
              className="block text-xs font-medium text-zinc-400"
            >
              Никнейм игрока (Offline UUID v3)
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="nickname-input"
                type="text"
                maxLength={16}
                value={nickname}
                disabled={isBusy || isGameRunning}
                onChange={(e) => onNicknameChange(e.target.value)}
                placeholder="Например: Steve_22"
                className={`w-full h-11 pl-9 pr-3 rounded-xl bg-[#14161b] text-sm text-zinc-100 placeholder:text-zinc-500 border transition-colors focus:outline-none disabled:opacity-60 ${
                  showNicknameError
                    ? 'border-rose-500/70 focus:border-rose-400'
                    : 'border-white/[0.08] focus:border-accent/70'
                }`}
              />
            </div>
            {showNicknameError ? (
              <p className="text-[11px] text-rose-400">
                Допустимо 3–16 символов: латиница (A–Z), цифры и «_».
              </p>
            ) : !isNicknameValid ? (
              <p className="text-[11px] text-zinc-500">
                Введите никнейм (3–16 символов: латиница, цифры, _), чтобы начать игру.
              </p>
            ) : null}
          </div>

          <div className="sm:pt-[22px] flex items-center gap-2 shrink-0">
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
