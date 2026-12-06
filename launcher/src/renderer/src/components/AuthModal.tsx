import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  LogIn,
  ShieldCheck,
  UserCheck,
  X
} from 'lucide-react';
import { ELYBY_REGISTER_URL } from '@shared/constants';
import type { AccountProvider, AuthLoginResult } from '@shared/types';
import { getLauncherBridge } from '../utils/bridge';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (result: AuthLoginResult) => void;
}

export function AuthModal({ isOpen, onClose, onSuccess }: AuthModalProps) {
  // Microsoft / Mojang MUST be first and selected by default
  const [selectedProvider, setSelectedProvider] = useState<AccountProvider>('microsoft');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{
    tone: 'error' | 'warning';
    message: string;
  } | null>(null);

  const [showBrowserFallback, setShowBrowserFallback] = useState(false);
  const [browserRedirectInput, setBrowserRedirectInput] = useState('');

  // Ely.by form state
  const [elyLogin, setElyLogin] = useState('');
  const [elyPassword, setElyPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [needsTwoFactor, setNeedsTwoFactor] = useState(false);
  const [totpCode, setTotpCode] = useState('');

  const totpInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedProvider('microsoft');
    setErrorBanner(null);
    setIsSubmitting(false);
    setShowBrowserFallback(false);
    setBrowserRedirectInput('');
    setNeedsTwoFactor(false);
    setTotpCode('');
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  useEffect(() => {
    if (needsTwoFactor) {
      totpInputRef.current?.focus();
    }
  }, [needsTwoFactor]);

  if (!isOpen) return null;

  const handleOpenExternal = async (url: string) => {
    const bridge = getLauncherBridge();
    if (bridge) {
      await bridge.system.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleMicrosoftLogin = async () => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      setErrorBanner({
        tone: 'error',
        message: 'Авторизация недоступна в браузере (отсутствует window.launcher).'
      });
      return;
    }

    setErrorBanner(null);
    setIsSubmitting(true);
    try {
      const result = await bridge.accounts.loginMicrosoft();
      if (result.ok) {
        onSuccess(result);
        onClose();
        return;
      }

      setErrorBanner({
        tone: result.errorCode === 'CANCELLED' ? 'warning' : 'error',
        message: result.errorMessage ?? 'Не удалось выполнить вход через Microsoft.'
      });
      if (result.errorCode !== 'CANCELLED') {
        setShowBrowserFallback(true);
      }
    } catch (error) {
      setErrorBanner({
        tone: 'error',
        message: error instanceof Error ? error.message : String(error)
      });
      setShowBrowserFallback(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenMicrosoftInBrowser = async () => {
    const bridge = getLauncherBridge();
    if (!bridge) return;
    setErrorBanner(null);
    try {
      const authUrl = await bridge.accounts.getMicrosoftAuthUrl();
      await bridge.system.openExternal(authUrl);
    } catch (error) {
      setErrorBanner({
        tone: 'error',
        message: error instanceof Error ? error.message : String(error)
      });
    }
  };

  const handleCompleteBrowserRedirect = async (event: FormEvent) => {
    event.preventDefault();
    const bridge = getLauncherBridge();
    if (!bridge) return;

    if (!browserRedirectInput.trim()) {
      setErrorBanner({
        tone: 'warning',
        message: 'Вставьте итоговую ссылку из браузера после входа Microsoft.'
      });
      return;
    }

    setErrorBanner(null);
    setIsSubmitting(true);
    try {
      const result = await bridge.accounts.completeMicrosoftRedirect(browserRedirectInput.trim());
      if (result.ok) {
        setBrowserRedirectInput('');
        onSuccess(result);
        onClose();
        return;
      }

      setErrorBanner({
        tone: result.errorCode === 'CANCELLED' ? 'warning' : 'error',
        message: result.errorMessage ?? 'Не удалось завершить вход через Microsoft.'
      });
    } catch (error) {
      setErrorBanner({
        tone: 'error',
        message: error instanceof Error ? error.message : String(error)
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleElyByLogin = async (event: FormEvent) => {
    event.preventDefault();
    const bridge = getLauncherBridge();
    if (!bridge) {
      setErrorBanner({
        tone: 'error',
        message: 'Авторизация недоступна в браузере (отсутствует window.launcher).'
      });
      return;
    }

    if (!elyLogin.trim() || !elyPassword) {
      setErrorBanner({
        tone: 'error',
        message: 'Введите логин (или email) и пароль аккаунта Ely.by.'
      });
      return;
    }

    if (needsTwoFactor && !totpCode.trim()) {
      setErrorBanner({
        tone: 'warning',
        message: 'Введите 6-значный код двухфакторной аутентификации (2FA).'
      });
      totpInputRef.current?.focus();
      return;
    }

    setErrorBanner(null);
    setIsSubmitting(true);
    try {
      const result = await bridge.accounts.loginElyBy({
        login: elyLogin.trim(),
        password: elyPassword,
        ...(needsTwoFactor || totpCode.trim().length > 0 ? { totpCode: totpCode.trim() } : {})
      });

      if (result.ok) {
        setElyPassword('');
        setTotpCode('');
        setNeedsTwoFactor(false);
        onSuccess(result);
        onClose();
        return;
      }

      if (result.errorCode === 'TWO_FACTOR_REQUIRED') {
        setNeedsTwoFactor(true);
        setErrorBanner({
          tone: 'warning',
          message:
            result.errorMessage ??
            'Аккаунт Ely.by защищён 2FA. Введите код из приложения-аутентификатора.'
        });
        return;
      }

      setErrorBanner({
        tone: 'error',
        message: result.errorMessage ?? 'Не удалось войти в аккаунт Ely.by.'
      });
    } catch (error) {
      setErrorBanner({
        tone: 'error',
        message: error instanceof Error ? error.message : String(error)
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSelectProvider = (provider: AccountProvider) => {
    if (isSubmitting) return;
    setSelectedProvider(provider);
    setErrorBanner(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="w-full max-w-md rounded-2xl bg-[#1a1d23] border border-white/[0.1] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between bg-[#15171c]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-accent/15 border border-accent/30 flex items-center justify-center text-accent-text">
              <UserCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 id="auth-modal-title" className="text-sm font-semibold text-zinc-100">
                Вход в игровой аккаунт
              </h2>
              <p className="text-[11px] text-zinc-400">
                Выберите провайдера для игры на сервере 22Craft
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Закрыть окно входа"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Provider Tabs: Microsoft FIRST & primary, Ely.by SECOND */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#121418] border border-white/[0.06]">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => handleSelectProvider('microsoft')}
              className={`px-3 py-2.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                selectedProvider === 'microsoft'
                  ? 'bg-accent text-accent-contrast shadow-md'
                  : 'text-zinc-300 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Mojang / Microsoft</span>
            </button>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => handleSelectProvider('elyby')}
              className={`px-3 py-2.5 rounded-lg text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                selectedProvider === 'elyby'
                  ? 'bg-white/[0.12] text-zinc-50 border border-white/[0.14]'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span>Ely.by</span>
            </button>
          </div>

          {/* Microsoft / Mojang Panel (Primary / Default) */}
          {selectedProvider === 'microsoft' ? (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-accent/[0.07] border border-accent/25 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-accent-text">
                    Основной способ входа (Лицензия)
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-accent/20 text-accent-text">
                    Рекомендуется
                  </span>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Используется официальный вход Microsoft / Xbox Live без сторонних модификаций
                  клиента. Токен обновляется автоматически.
                </p>
              </div>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleMicrosoftLogin()}
                className="w-full h-11 rounded-xl bg-accent hover:bg-accent-hover text-accent-contrast font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-65 disabled:cursor-not-allowed accent-glow"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Ожидание входа в окне Microsoft...</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4" />
                    <span>Войти через Microsoft</span>
                  </>
                )}
              </button>

              <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-0.5">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setShowBrowserFallback((prev) => !prev)}
                  className="text-zinc-400 hover:text-zinc-200 underline-offset-2 hover:underline cursor-pointer disabled:opacity-50"
                >
                  {showBrowserFallback
                    ? 'Скрыть вход через браузер'
                    : 'Не работает окно? Войти через браузер'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenExternal('https://signup.live.com/')}
                  className="inline-flex items-center gap-1 text-accent-text hover:underline cursor-pointer"
                >
                  <span>Создать аккаунт Microsoft</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>

              {showBrowserFallback && (
                <form
                  onSubmit={(e) => void handleCompleteBrowserRedirect(e)}
                  className="p-3 rounded-xl bg-[#121418] border border-white/[0.08] space-y-2.5"
                >
                  <p className="text-[11px] text-zinc-300 leading-relaxed">
                    1. Нажмите «Открыть в браузере» и войдите в Microsoft. 2. После входа откроется
                    пустая страница — скопируйте её ссылку из адресной строки и вставьте ниже.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => void handleOpenMicrosoftInBrowser()}
                      className="h-9 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.12] text-xs font-medium text-zinc-100 border border-white/[0.1] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Открыть в браузере</span>
                    </button>
                    <input
                      type="text"
                      disabled={isSubmitting}
                      value={browserRedirectInput}
                      onChange={(e) => setBrowserRedirectInput(e.target.value)}
                      placeholder="https://login.live.com/oauth20_desktop.srf?code=..."
                      className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-[#181b21] border border-white/[0.09] focus:border-accent/70 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-60"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isSubmitting || !browserRedirectInput.trim()}
                    className="w-full h-9 rounded-lg bg-accent/20 hover:bg-accent/30 text-accent-text border border-accent/35 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Подтвердить вход по ссылке
                  </button>
                </form>
              )}
            </div>
          ) : (
            /* Ely.by Panel (Secondary) */
            <form onSubmit={(e) => void handleElyByLogin(e)} className="space-y-3.5">
              <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/25 flex items-start gap-2.5">
                <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <div className="text-xs text-zinc-300 leading-relaxed space-y-1.5">
                  <p>
                    Чтобы защитить свой никнейм и использовать скин, зарегистрируйте аккаунт на
                    сайте <strong className="text-zinc-100">ely.by</strong>, а затем войдите в
                    лаунчере через форму ниже.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleOpenExternal(ELYBY_REGISTER_URL)}
                    className="inline-flex items-center gap-1.5 text-sky-300 hover:text-sky-200 font-medium hover:underline cursor-pointer"
                  >
                    <span>Зарегистрироваться на account.ely.by</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ely-login" className="block text-xs font-medium text-zinc-300">
                  Логин или Email Ely.by
                </label>
                <input
                  id="ely-login"
                  type="text"
                  autoComplete="username"
                  disabled={isSubmitting}
                  value={elyLogin}
                  onChange={(e) => setElyLogin(e.target.value)}
                  placeholder="Никнейм или email"
                  className="w-full h-10 px-3 rounded-xl bg-[#121418] border border-white/[0.09] focus:border-accent/70 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-60"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ely-password" className="block text-xs font-medium text-zinc-300">
                  Пароль
                </label>
                <div className="relative">
                  <input
                    id="ely-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    disabled={isSubmitting}
                    value={elyPassword}
                    onChange={(e) => setElyPassword(e.target.value)}
                    placeholder="Введите пароль"
                    className="w-full h-10 pl-3 pr-10 rounded-xl bg-[#121418] border border-white/[0.09] focus:border-accent/70 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 p-1 cursor-pointer"
                    aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {needsTwoFactor ? (
                <div className="space-y-1.5">
                  <label htmlFor="ely-totp" className="block text-xs font-medium text-amber-300">
                    Код двухфакторной аутентификации (2FA)
                  </label>
                  <input
                    ref={totpInputRef}
                    id="ely-totp"
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    disabled={isSubmitting}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="Например: 123456"
                    className="w-full h-10 px-3 rounded-xl bg-[#121418] border border-amber-500/45 focus:border-amber-400 text-sm font-mono tracking-widest text-zinc-100 placeholder:text-zinc-500 placeholder:tracking-normal focus:outline-none disabled:opacity-60"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setNeedsTwoFactor(true)}
                  className="text-[11px] text-zinc-400 hover:text-zinc-200 underline-offset-2 hover:underline cursor-pointer"
                >
                  У меня включена двухфакторная аутентификация (2FA)
                </button>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full h-11 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-zinc-50 border border-white/[0.14] font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Выполняется вход...</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4" />
                    <span>Войти через Ely.by</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* Error / Warning Notification */}
          {errorBanner && (
            <div
              className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs select-text ${
                errorBanner.tone === 'warning'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              }`}
            >
              <AlertCircle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  errorBanner.tone === 'warning' ? 'text-amber-400' : 'text-rose-400'
                }`}
              />
              <span className="leading-relaxed break-words">{errorBanner.message}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
