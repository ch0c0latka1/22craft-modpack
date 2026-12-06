import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  EyeOff,
  FolderOpen,
  HardDrive,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Server,
  ShieldCheck,
  Terminal,
  X
} from 'lucide-react';
import {
  DEFAULT_JVM_ARGS,
  DEFAULT_MANIFEST_URL,
  MAX_RAM_MB,
  MIN_RAM_MB,
  RAM_STEP_MB
} from '@shared/constants';
import type {
  LauncherSettings,
  LauncherUpdateState,
  ModpackSyncResult,
  ProgressEvent,
  SystemInfo
} from '@shared/types';
import { getLauncherBridge } from '../utils/bridge';
import { LAUNCHER_THEMES } from '../utils/themes';

interface SettingsViewProps {
  settings: LauncherSettings;
  systemInfo: SystemInfo;
  isBusy: boolean;
  isGameRunning: boolean;
  progress: ProgressEvent | null;
  updaterState: LauncherUpdateState | null;
  onUpdateSettings: (patch: Partial<LauncherSettings>) => Promise<void>;
  onResetSettings: () => Promise<void>;
  onVerifyAll: () => Promise<ModpackSyncResult | null>;
  onCheckLauncherUpdate: () => Promise<void>;
  onQuitAndInstallUpdate: () => void;
}

export function SettingsView({
  settings,
  systemInfo,
  isBusy,
  isGameRunning,
  progress,
  updaterState,
  onUpdateSettings,
  onResetSettings,
  onVerifyAll,
  onCheckLauncherUpdate,
  onQuitAndInstallUpdate
}: SettingsViewProps) {
  const [verifySummary, setVerifySummary] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [serverInput, setServerInput] = useState(settings.autoConnectServer);

  useEffect(() => {
    const normalizedInput = serverInput.trim().replace(/^minecraft:\/\//i, '').replace(/\/+$/, '').trim();
    if (settings.autoConnectServer !== normalizedInput) {
      setServerInput(settings.autoConnectServer);
    }
  }, [settings.autoConnectServer]);

  const handleServerInputChange = (nextValue: string) => {
    setServerInput(nextValue);
    void onUpdateSettings({ autoConnectServer: nextValue });
  };

  const handleServerInputBlur = () => {
    const normalized = serverInput.trim().replace(/^minecraft:\/\//i, '').replace(/\/+$/, '').trim();
    if (normalized !== serverInput) {
      setServerInput(normalized);
    }
    if (normalized !== settings.autoConnectServer) {
      void onUpdateSettings({ autoConnectServer: normalized });
    }
  };

  const locked = isBusy || isGameRunning;
  const maxRamMb = Math.min(MAX_RAM_MB, Math.max(MIN_RAM_MB, systemInfo.recommendedMaxRamMb));
  const clampedRamMb = Math.max(MIN_RAM_MB, Math.min(maxRamMb, settings.ramMb));
  const ramGb = (clampedRamMb / 1024).toFixed(1);
  const totalRamGb = (systemInfo.totalMemoryMb / 1024).toFixed(1);

  const handlePickFolder = async () => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      setVerifyError('Выбор папки недоступен: отсутствует Electron IPC-мост (preload).');
      return;
    }
    const picked = await bridge.system.pickDir(settings.gameDir);
    if (picked) {
      await onUpdateSettings({ gameDir: picked });
    }
  };

  const handleOpenFolder = async () => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      setVerifyError('Открытие папки недоступно: отсутствует Electron IPC-мост (preload).');
      return;
    }
    await bridge.system.openDir(settings.gameDir);
  };

  const handleVerifyAllClick = async () => {
    setVerifySummary(null);
    setVerifyError(null);
    try {
      const result = await onVerifyAll();
      if (result) {
        setVerifySummary(
          `Проверено файлов: ${result.verifiedFiles}. Перекачано: ${result.downloadedFiles}. Удалено лишних модов: ${result.removedMods.length}.`
        );
      }
    } catch (error) {
      setVerifyError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="h-full overflow-y-auto pr-1 space-y-4">
      {/* RAM Allocation */}
      <section className="rounded-2xl bg-[#1d2026] border border-white/[0.07] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-accent-text" />
            <h2 className="text-sm font-semibold text-zinc-100">Выделение оперативной памяти</h2>
          </div>
          <span className="text-sm font-mono font-semibold text-accent-text">
            {clampedRamMb} МБ ({ramGb} ГБ)
          </span>
        </div>

        <input
          type="range"
          min={MIN_RAM_MB}
          max={maxRamMb}
          step={RAM_STEP_MB}
          value={clampedRamMb}
          disabled={locked}
          onChange={(e) =>
            void onUpdateSettings({
              ramMb: Math.max(MIN_RAM_MB, Math.min(maxRamMb, Number(e.target.value)))
            })
          }
          className="w-full accent-accent cursor-pointer disabled:opacity-50"
        />

        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>Минимум: {(MIN_RAM_MB / 1024).toFixed(1)} ГБ</span>
          <span>Всего ОЗУ на ПК: {totalRamGb} ГБ</span>
          <span>Максимум: {(maxRamMb / 1024).toFixed(1)} ГБ</span>
        </div>
      </section>

      {/* Window Behavior & Theme Customization */}
      <section className="rounded-2xl bg-[#1d2026] border border-white/[0.07] p-5 space-y-5">
        {/* Hide On Launch Toggle */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <EyeOff className="w-4 h-4 text-accent-text shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-zinc-100">
                Скрывать лаунчер после запуска игры
              </div>
              <p className="text-xs text-zinc-400">
                Окно лаунчера автоматически скроется при старте Minecraft и вернётся после выхода из игры.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.hideOnLaunch}
            aria-label="Скрывать лаунчер после запуска игры"
            disabled={isBusy}
            onClick={() => void onUpdateSettings({ hideOnLaunch: !settings.hideOnLaunch })}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
              settings.hideOnLaunch
                ? 'bg-accent border-accent/60'
                : 'bg-[#14161b] border-white/[0.12]'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                settings.hideOnLaunch
                  ? 'translate-x-6 bg-accent-contrast'
                  : 'translate-x-1 bg-zinc-400'
              }`}
            />
          </button>
        </div>

        {/* Auto-Connect Server Toggle + IP Field */}
        <div className="pt-4 border-t border-white/[0.06] space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <Server className="w-4 h-4 text-accent-text shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-zinc-100">
                  Автоподключение к серверу при запуске
                </div>
                <p className="text-xs text-zinc-400">
                  При загрузке Minecraft автоматически перекинет вас на указанный IP-адрес сервера.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.autoConnectEnabled}
              aria-label="Автоподключение к серверу при запуске"
              disabled={locked}
              onClick={() =>
                void onUpdateSettings({ autoConnectEnabled: !settings.autoConnectEnabled })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                settings.autoConnectEnabled
                  ? 'bg-accent border-accent/60'
                  : 'bg-[#14161b] border-white/[0.12]'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                  settings.autoConnectEnabled
                    ? 'translate-x-6 bg-accent-contrast'
                    : 'translate-x-1 bg-zinc-400'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={serverInput}
                disabled={locked}
                onChange={(e) => handleServerInputChange(e.target.value)}
                onBlur={handleServerInputBlur}
                placeholder="Например: play.22craft.ru или 127.0.0.1:25565"
                className={`w-full h-10 pl-3 pr-9 rounded-xl bg-[#14161b] border text-xs font-mono text-zinc-200 placeholder:text-zinc-500 focus:outline-none select-text disabled:opacity-60 transition-colors ${
                  settings.autoConnectEnabled
                    ? 'border-accent/45 focus:border-accent'
                    : 'border-white/[0.08] focus:border-accent/70 opacity-80'
                }`}
              />
              {serverInput.length > 0 && !locked && (
                <button
                  type="button"
                  title="Очистить адрес сервера"
                  onClick={() => handleServerInputChange('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <span
              className={`text-[11px] font-medium px-2.5 py-1.5 rounded-lg border shrink-0 ${
                settings.autoConnectEnabled
                  ? settings.autoConnectServer.trim().length > 0
                    ? 'bg-accent/15 text-accent-text border-accent/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  : 'bg-white/[0.04] text-zinc-400 border-white/[0.07]'
              }`}
            >
              {settings.autoConnectEnabled
                ? settings.autoConnectServer.trim().length > 0
                  ? 'Включено'
                  : 'Введите IP'
                : 'Выключено'}
            </span>
          </div>

          {settings.autoConnectEnabled && settings.autoConnectServer.trim().length === 0 && (
            <p className="text-[11px] text-amber-300/90">
              Укажите IP-адрес или домен сервера (при необходимости с портом через двоеточие), чтобы сработал автовход.
            </p>
          )}
        </div>

        {/* Color Palette Selector */}
        <div className="pt-4 border-t border-white/[0.06] space-y-3">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-accent-text" />
            <h2 className="text-sm font-semibold text-zinc-100">Цветовая палитра интерфейса</h2>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {LAUNCHER_THEMES.map((themeOption) => {
              const isSelected = settings.theme === themeOption.id;

              return (
                <button
                  key={themeOption.id}
                  type="button"
                  onClick={() => void onUpdateSettings({ theme: themeOption.id })}
                  className={`flex items-center justify-between gap-2.5 p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-accent/15 border-accent/50 shadow-[inset_0_0_14px_var(--theme-accent-tint)]'
                      : 'bg-[#14161b] border-white/[0.07] hover:border-white/[0.16] hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-6 h-6 rounded-lg shrink-0 border border-white/20 shadow-inner"
                      style={{
                        background: `linear-gradient(135deg, ${themeOption.swatches[0]} 0%, ${themeOption.swatches[1]} 100%)`
                      }}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-100 truncate">
                        {themeOption.name}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate">
                        {themeOption.subtitle}
                      </div>
                    </div>
                  </div>

                  {isSelected && <Check className="w-4 h-4 text-accent-text shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Game Directory */}
      <section className="rounded-2xl bg-[#1d2026] border border-white/[0.07] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <FolderOpen className="w-4 h-4 text-accent-text" />
          <h2 className="text-sm font-semibold text-zinc-100">Папка сборки</h2>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={settings.gameDir}
            className="flex-1 h-10 px-3 rounded-xl bg-[#14161b] border border-white/[0.08] text-xs font-mono text-zinc-300 focus:outline-none select-text"
          />
          <button
            type="button"
            disabled={locked}
            onClick={() => void handlePickFolder()}
            className="h-10 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-zinc-200 border border-white/[0.08] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Выбрать
          </button>
          <button
            type="button"
            onClick={() => void handleOpenFolder()}
            className="h-10 px-3.5 rounded-xl bg-accent/15 hover:bg-accent/25 text-xs font-medium text-accent-text border border-accent/30 transition-colors cursor-pointer"
          >
            Открыть папку с игрой
          </button>
        </div>
      </section>

      {/* JVM Arguments */}
      <section className="rounded-2xl bg-[#1d2026] border border-white/[0.07] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-accent-text" />
            <h2 className="text-sm font-semibold text-zinc-100">Дополнительные аргументы JVM</h2>
          </div>
          <button
            type="button"
            disabled={locked}
            onClick={() => void onUpdateSettings({ jvmArgs: DEFAULT_JVM_ARGS })}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Сбросить G1GC
          </button>
        </div>

        <textarea
          rows={3}
          value={settings.jvmArgs}
          disabled={locked}
          onChange={(e) => void onUpdateSettings({ jvmArgs: e.target.value })}
          className="w-full p-3 rounded-xl bg-[#14161b] border border-white/[0.08] focus:border-accent/70 text-xs font-mono text-zinc-200 focus:outline-none resize-none select-text disabled:opacity-60"
        />
        <p className="text-[11px] text-zinc-500">
          Флаги <code className="text-zinc-400">-Xms</code> и <code className="text-zinc-400">-Xmx</code> подставляются автоматически из слайдера ОЗУ выше.
        </p>
      </section>

      {/* Manifest URL + Integrity Verification */}
      <section className="rounded-2xl bg-[#1d2026] border border-white/[0.07] p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100">Источник манифеста (GitHub Raw)</h2>
            <button
              type="button"
              disabled={locked}
              onClick={() => void onUpdateSettings({ manifestUrl: DEFAULT_MANIFEST_URL })}
              className="text-xs text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              По умолчанию
            </button>
          </div>
          <input
            type="url"
            value={settings.manifestUrl}
            disabled={locked}
            onChange={(e) => void onUpdateSettings({ manifestUrl: e.target.value })}
            className="w-full h-10 px-3 rounded-xl bg-[#14161b] border border-white/[0.08] focus:border-accent/70 text-xs font-mono text-zinc-300 focus:outline-none select-text disabled:opacity-60"
          />
        </div>

        <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-zinc-100">Целостность файлов</div>
            <p className="text-xs text-zinc-400">
              Принудительная сверка всех SHA-256 хешей и переустановка битых библиотек Minecraft и NeoForge.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={locked}
              onClick={() => void onResetSettings()}
              className="h-10 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-xs font-medium text-zinc-300 border border-white/[0.07] transition-colors cursor-pointer disabled:opacity-50"
            >
              Сбросить все настройки
            </button>

            <button
              type="button"
              disabled={locked}
              onClick={() => void handleVerifyAllClick()}
              className="h-10 px-4 rounded-xl bg-accent/15 hover:bg-accent/25 text-xs font-semibold text-accent-text border border-accent/30 transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>Перепроверить файлы</span>
            </button>
          </div>
        </div>

        {isBusy && progress && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-zinc-300">
              <span>{progress.message}</span>
              <span className="font-mono text-zinc-400">{progress.percent}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#111317] overflow-hidden">
              <div
                className="h-full bg-accent transition-all duration-200"
                style={{
                  width: `${Math.max(2, Math.min(100, progress.percent))}%`,
                  boxShadow: '0 0 10px var(--theme-accent-glow)'
                }}
              />
            </div>
          </div>
        )}

        {verifySummary && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-accent/10 border border-accent/25 text-xs text-accent-text">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{verifySummary}</span>
          </div>
        )}

        {verifyError && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 whitespace-pre-line select-text">
            {verifyError}
          </div>
        )}
      </section>

      {/* Launcher Auto-Updater */}
      <section className="rounded-2xl bg-[#1d2026] border border-white/[0.07] p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-sm font-medium text-zinc-100">
            Обновления 22Craft Launcher (v{systemInfo.appVersion})
          </div>
          <p className="text-xs text-zinc-400">
            {updaterState?.status === 'downloaded'
              ? `Версия v${updaterState.availableVersion} загружена и готова к установке.`
              : updaterState?.status === 'available' || updaterState?.status === 'downloading'
                ? `Загрузка обновления v${updaterState.availableVersion} (${updaterState.downloadPercent ?? 0}%)...`
                : updaterState?.status === 'checking'
                  ? 'Проверка обновлений на GitHub Releases...'
                  : updaterState?.status === 'not_available'
                    ? 'Установлена последняя версия лаунчера.'
                    : 'Автоматическая проверка обновлений через GitHub Releases.'}
          </p>
        </div>

        {updaterState?.status === 'downloaded' ? (
          <button
            type="button"
            onClick={onQuitAndInstallUpdate}
            className="h-10 px-4 rounded-xl bg-accent hover:bg-accent-hover text-xs font-semibold text-accent-contrast transition-colors inline-flex items-center gap-2 cursor-pointer accent-glow"
          >
            <RotateCw className="w-4 h-4" />
            <span>Обновить и перезапустить</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={updaterState?.status === 'checking' || updaterState?.status === 'downloading'}
            onClick={() => void onCheckLauncherUpdate()}
            className="h-10 px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-xs font-medium text-zinc-200 border border-white/[0.07] transition-colors inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-4 h-4 ${updaterState?.status === 'checking' ? 'animate-spin' : ''}`}
            />
            <span>Проверить обновления</span>
          </button>
        )}
      </section>
    </div>
  );
}
