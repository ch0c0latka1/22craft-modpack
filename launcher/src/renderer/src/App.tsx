import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, Loader2, RotateCw } from 'lucide-react';
import {
  DEFAULT_FALLBACK_RAM_MB,
  DEFAULT_JVM_ARGS,
  DEFAULT_MANIFEST_URL,
  DEFAULT_THEME,
  LAUNCHER_THEME_IDS,
  MAX_MAIN_LOG_BUFFER,
  resolveEffectiveNeoForgeVersion,
  TARGET_MINECRAFT_VERSION,
  TARGET_NEOFORGE_VERSION
} from '@shared/constants';
import type {
  AccountsState,
  AuthLoginResult,
  ClientModsState,
  LauncherSettings,
  LauncherThemeId,
  LauncherUpdateState,
  LogEntry,
  ModpackStateSummary,
  ModpackSyncResult,
  ProgressEvent,
  SystemInfo
} from '@shared/types';
import { AuthModal } from './components/AuthModal';
import { ClientModsModal } from './components/ClientModsModal';
import { ConsoleView } from './components/ConsoleView';
import { HomeView } from './components/HomeView';
import { SettingsView } from './components/SettingsView';
import { type NavTab, Sidebar } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { getLauncherBridge } from './utils/bridge';

const MAX_RENDERER_LOG_LINES = Math.max(2000, MAX_MAIN_LOG_BUFFER);

const THEME_CACHE_KEY = '22craft-theme';

function isValidThemeId(value: string | null): value is LauncherThemeId {
  return value !== null && (LAUNCHER_THEME_IDS as readonly string[]).includes(value);
}

const BROWSER_FALLBACK_SETTINGS: LauncherSettings = {
  ramMb: DEFAULT_FALLBACK_RAM_MB,
  gameDir: '~/.config/22craft-launcher/instance',
  jvmArgs: DEFAULT_JVM_ARGS,
  manifestUrl: DEFAULT_MANIFEST_URL,
  hideOnLaunch: false,
  autoConnectEnabled: false,
  autoConnectServer: '',
  theme: DEFAULT_THEME
};

const EMPTY_ACCOUNTS_STATE: AccountsState = {
  accounts: [],
  activeAccountId: null
};

const BROWSER_FALLBACK_SYSTEM_INFO: SystemInfo = {
  platform: 'browser',
  arch: 'x64',
  totalMemoryMb: 16384,
  recommendedMaxRamMb: 12288,
  defaultGameDir: '~/.config/22craft-launcher/instance',
  appVersion: '1.1.6'
};

function mergeLogsById(existing: LogEntry[], incoming: LogEntry[]): LogEntry[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<number, LogEntry>();
  for (const entry of existing) {
    byId.set(entry.id, entry);
  }
  for (const entry of incoming) {
    byId.set(entry.id, entry);
  }
  const merged = [...byId.values()].sort((a, b) => a.id - b.id);
  return merged.length > MAX_RENDERER_LOG_LINES
    ? merged.slice(merged.length - MAX_RENDERER_LOG_LINES)
    : merged;
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [bridgeAvailable, setBridgeAvailable] = useState<boolean>(() => getLauncherBridge() !== null);
  const [settings, setSettings] = useState<LauncherSettings | null>(() =>
    getLauncherBridge() ? null : BROWSER_FALLBACK_SETTINGS
  );
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(() =>
    getLauncherBridge() ? null : BROWSER_FALLBACK_SYSTEM_INFO
  );
  const [modpackState, setModpackState] = useState<ModpackStateSummary | null>(() =>
    getLauncherBridge()
      ? null
      : {
          status: 'offline',
          installedVersion: null,
          remoteManifest: null,
          changelog: '',
          missingOrOutdatedCount: 0,
          extraModsCount: 0,
          error:
            'IPC-мост Electron (window.launcher) недоступен в браузере. Запустите приложение через Electron.'
        }
  );
  const [isCheckingState, setIsCheckingState] = useState<boolean>(() => getLauncherBridge() !== null);
  const [isBusy, setIsBusy] = useState(false);
  const [isGameRunning, setIsGameRunning] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [errorCount, setErrorCount] = useState(0);
  const [updaterState, setUpdaterState] = useState<LauncherUpdateState | null>(null);
  const [isRestartQueued, setIsRestartQueued] = useState(false);
  const [accountsState, setAccountsState] = useState<AccountsState>(EMPTY_ACCOUNTS_STATE);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [clientModsState, setClientModsState] = useState<ClientModsState | null>(null);
  const [isClientModsModalOpen, setIsClientModsModalOpen] = useState(false);
  const [isClientModsLoading, setIsClientModsLoading] = useState(false);
  const [isClientModsToggling, setIsClientModsToggling] = useState(false);
  const [clientModsError, setClientModsError] = useState<string | null>(null);
  const settingsSeqRef = useRef(0);
  const activeTabRef = useRef<NavTab>('home');

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    const cached = localStorage.getItem(THEME_CACHE_KEY);
    const theme = settings?.theme ?? (isValidThemeId(cached) ? cached : DEFAULT_THEME);
    document.documentElement.dataset.theme = theme;
    if (settings?.theme) {
      localStorage.setItem(THEME_CACHE_KEY, settings.theme);
    }
  }, [settings?.theme]);

  const refreshClientModsState = useCallback(async () => {
    const bridge = getLauncherBridge();
    if (!bridge) return;
    setIsClientModsLoading(true);
    try {
      const nextState = await bridge.mods.getClientState();
      setClientModsState(nextState);
    } catch {
      // Ignore transient client mods scan errors
    } finally {
      setIsClientModsLoading(false);
    }
  }, []);

  const refreshModpackState = useCallback(async () => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      setBridgeAvailable(false);
      setIsCheckingState(false);
      return;
    }

    setIsCheckingState(true);
    try {
      const state = await bridge.modpack.getState();
      setModpackState(state);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setIsCheckingState(false);
    }
    void refreshClientModsState();
  }, [refreshClientModsState]);

  const syncLogHistory = useCallback(async () => {
    const bridge = getLauncherBridge();
    if (!bridge) return;
    try {
      const history = await bridge.logs.getHistory();
      setLogs((prev) => mergeLogsById(prev, history));
    } catch {
      // Ignore transient log history fetch errors
    }
  }, []);

  useEffect(() => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      setBridgeAvailable(false);
      setSettings((prev) => prev ?? BROWSER_FALLBACK_SETTINGS);
      setSystemInfo((prev) => prev ?? BROWSER_FALLBACK_SYSTEM_INFO);
      setIsCheckingState(false);
      return;
    }

    setBridgeAvailable(true);

    void Promise.all([
      bridge.settings.get(),
      bridge.system.getInfo(),
      bridge.game.getState(),
      bridge.logs.getHistory(),
      bridge.updater.getState(),
      bridge.accounts.getState()
    ])
      .then(
        ([
          loadedSettings,
          loadedInfo,
          gameState,
          initialLogs,
          initialUpdater,
          initialAccounts
        ]) => {
          setSettings(loadedSettings);
          setSystemInfo(loadedInfo);
          setIsGameRunning(gameState.running);
          setLogs((prev) => mergeLogsById(prev, initialLogs));
          setUpdaterState(initialUpdater);
          setAccountsState(initialAccounts);
          setErrorCount(
            activeTabRef.current === 'console'
              ? 0
              : initialLogs.filter((entry) => entry.level === 'error').length
          );
        }
      )
      .catch((error) => {
        setErrorMessage(error instanceof Error ? error.message : String(error));
      });

    void refreshModpackState();

    const unsubProgress = bridge.events.onProgress((event) => {
      setProgress(event);
    });

    const unsubLog = bridge.events.onLog((entry) => {
      setLogs((prev) => mergeLogsById(prev, [entry]));
      if (entry.level === 'error' && activeTabRef.current !== 'console') {
        setErrorCount((count) => count + 1);
      }
    });

    const unsubGameState = bridge.events.onGameState((state) => {
      setIsGameRunning(state.running);
      if (!state.running) {
        setClientModsError((prev) => (prev === 'Сначала закройте игру' ? null : prev));
        void refreshModpackState();
      }
    });

    const unsubUpdater = bridge.events.onUpdaterState((state) => {
      setUpdaterState(state);
    });

    const unsubAccounts = bridge.events.onAccountsState((nextAccounts) => {
      setAccountsState(nextAccounts);
    });

    return () => {
      unsubProgress();
      unsubLog();
      unsubGameState();
      unsubUpdater();
      unsubAccounts();
    };
  }, [refreshModpackState]);

  const handleSelectTab = (tab: NavTab) => {
    setActiveTab(tab);
    if (tab === 'console') {
      setErrorCount(0);
      void syncLogHistory();
    }
  };

  const handleUpdateSettings = async (patch: Partial<LauncherSettings>) => {
    const seq = ++settingsSeqRef.current;
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev));

    const bridge = getLauncherBridge();
    if (!bridge) return;

    const updated = await bridge.settings.update(patch);
    if (seq === settingsSeqRef.current) {
      setSettings(updated);
    }
    if (patch.gameDir !== undefined || patch.manifestUrl !== undefined) {
      void refreshModpackState();
    }
  };

  const handleResetSettings = async () => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      setSettings(BROWSER_FALLBACK_SETTINGS);
      return;
    }
    const reset = await bridge.settings.reset();
    setSettings(reset);
    void refreshModpackState();
  };

  const handlePrimaryAction = async () => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      setErrorMessage('Запуск игры невозможен вне окна Electron (отсутствует window.launcher).');
      return;
    }
    if (isBusy || isGameRunning) return;
    setErrorMessage(null);
    setIsBusy(true);

    try {
      await bridge.game.launch();
      setIsGameRunning(true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setIsBusy(false);
      void refreshClientModsState();
    }
  };

  const handleVerifyAll = async (): Promise<ModpackSyncResult | null> => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      throw new Error('Проверка файлов недоступна вне окна Electron (отсутствует window.launcher).');
    }
    if (isBusy || isGameRunning) return null;
    setErrorMessage(null);
    setIsBusy(true);

    try {
      const result = await bridge.modpack.verifyAll();
      await refreshModpackState();
      return result;
    } finally {
      setIsBusy(false);
      void refreshClientModsState();
    }
  };

  const handleKillGame = () => {
    const bridge = getLauncherBridge();
    if (!bridge) return;
    void bridge.game.kill();
  };

  const handleClearLogs = () => {
    setLogs([]);
    setErrorCount(0);
    const bridge = getLauncherBridge();
    if (bridge) {
      void bridge.logs.clear();
    }
  };

  const handleQuitAndInstallUpdate = () => {
    const bridge = getLauncherBridge();
    if (!bridge) return;
    setIsRestartQueued(true);
    void bridge.updater.quitAndInstall();
  };

  const handleCheckLauncherUpdate = async () => {
    const bridge = getLauncherBridge();
    if (!bridge) return;
    const nextState = await bridge.updater.check();
    setUpdaterState(nextState);
  };

  const handleSelectAccount = async (accountId: string) => {
    const bridge = getLauncherBridge();
    if (!bridge) return;
    setErrorMessage(null);
    try {
      const nextState = await bridge.accounts.setActive(accountId);
      setAccountsState(nextState);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const handleRemoveAccount = async (accountId: string) => {
    const bridge = getLauncherBridge();
    if (!bridge) return;
    setErrorMessage(null);
    try {
      const nextState = await bridge.accounts.remove(accountId);
      setAccountsState(nextState);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const handleAuthSuccess = (result: AuthLoginResult) => {
    if (result.state) {
      setAccountsState(result.state);
    }
    setErrorMessage(null);
  };

  const handleOpenClientModsModal = () => {
    setClientModsError(null);
    setIsClientModsModalOpen(true);
    void refreshClientModsState();
  };

  const handleToggleClientMods = async (action: 'enable' | 'disable', modId?: string) => {
    const bridge = getLauncherBridge();
    if (!bridge) {
      setClientModsError('Управление модами недоступно вне окна Electron (отсутствует window.launcher).');
      return;
    }

    if (isGameRunning) {
      setClientModsError('Сначала закройте игру');
      return;
    }

    setClientModsError(null);
    setIsClientModsToggling(true);
    try {
      const result = await bridge.mods.toggleClient({ action, modId });
      setClientModsState(result.state);
      if (!result.ok) {
        setClientModsError(result.error ?? 'Не удалось переключить клиентские моды.');
        return;
      }
      void refreshModpackState();
    } catch (error) {
      setClientModsError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsClientModsToggling(false);
    }
  };

  const activeAccount =
    accountsState.accounts.find((acc) => acc.id === accountsState.activeAccountId) ??
    accountsState.accounts[0] ??
    null;

  const effectiveNeoForgeVersion = resolveEffectiveNeoForgeVersion(
    modpackState?.remoteManifest?.neoforgeVersion
  );

  const subtitle = modpackState?.remoteManifest
    ? `MC ${modpackState.remoteManifest.minecraftVersion} • NeoForge ${effectiveNeoForgeVersion}`
    : `MC ${TARGET_MINECRAFT_VERSION} • NeoForge ${TARGET_NEOFORGE_VERSION}`;

  const showUpdateBanner =
    updaterState !== null &&
    (updaterState.status === 'available' ||
      updaterState.status === 'downloading' ||
      updaterState.status === 'downloaded');

  return (
    <div className="h-screen w-screen flex flex-col bg-[#16181c] text-zinc-100 border border-white/[0.07] overflow-hidden">
      <TitleBar subtitle={subtitle} appVersion={systemInfo?.appVersion} />

      {!bridgeAvailable && (
        <div className="px-4 py-2 bg-amber-500/15 border-b border-amber-500/30 text-amber-200 text-xs flex items-center gap-2 shrink-0">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Режим предпросмотра в браузере: preload-мост Electron (<code>window.launcher</code>) не
            подключён. Скачивание, настройки на диске и запуск Minecraft работают только в окне
            Electron.
          </span>
        </div>
      )}

      {showUpdateBanner && updaterState && (
        <div className="px-4 py-2 bg-accent/10 border-b border-accent/25 text-xs flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 text-zinc-100">
            {updaterState.status === 'downloaded' ? (
              <Download className="w-4 h-4 text-accent-text shrink-0" />
            ) : (
              <Loader2 className="w-4 h-4 text-accent-text animate-spin shrink-0" />
            )}
            <span className="truncate">
              Доступна новая версия <strong>22Craft Launcher v{updaterState.availableVersion}</strong>
              {updaterState.status === 'downloaded'
                ? ' — обновление загружено и готово к установке.'
                : ` — загрузка (${updaterState.downloadPercent ?? 0}%)...`}
            </span>
          </div>

          <button
            type="button"
            onClick={handleQuitAndInstallUpdate}
            disabled={isRestartQueued && updaterState.status !== 'downloaded'}
            className="px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-70 shrink-0"
          >
            <RotateCw
              className={`w-3.5 h-3.5 ${
                isRestartQueued && updaterState.status !== 'downloaded' ? 'animate-spin' : ''
              }`}
            />
            <span>
              {isRestartQueued && updaterState.status !== 'downloaded'
                ? 'Перезапуск после загрузки...'
                : 'Обновить и перезапустить'}
            </span>
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 flex">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          isGameRunning={isGameRunning}
          errorCount={activeTab === 'console' ? 0 : errorCount}
          activeAccount={activeAccount}
        />

        <main className="flex-1 min-w-0 min-h-0 p-5 overflow-hidden">
          {!settings || !systemInfo ? (
            <div className="h-full flex items-center justify-center text-sm text-zinc-400">
              Загрузка конфигурации лаунчера...
            </div>
          ) : activeTab === 'home' ? (
            <HomeView
              accountsState={accountsState}
              onOpenAuthModal={() => setIsAuthModalOpen(true)}
              onSelectAccount={(accountId) => void handleSelectAccount(accountId)}
              onRemoveAccount={(accountId) => void handleRemoveAccount(accountId)}
              modpackState={modpackState}
              clientModsState={clientModsState}
              isCheckingState={isCheckingState}
              onRefreshState={() => void refreshModpackState()}
              onOpenClientModsModal={handleOpenClientModsModal}
              isBusy={isBusy}
              isGameRunning={isGameRunning}
              progress={progress}
              errorMessage={errorMessage}
              onPrimaryAction={() => void handlePrimaryAction()}
              onKillGame={handleKillGame}
              onOpenConsole={() => handleSelectTab('console')}
            />
          ) : activeTab === 'settings' ? (
            <SettingsView
              settings={settings}
              systemInfo={systemInfo}
              isBusy={isBusy}
              isGameRunning={isGameRunning}
              progress={progress}
              updaterState={updaterState}
              onUpdateSettings={handleUpdateSettings}
              onResetSettings={handleResetSettings}
              onVerifyAll={handleVerifyAll}
              onCheckLauncherUpdate={handleCheckLauncherUpdate}
              onQuitAndInstallUpdate={handleQuitAndInstallUpdate}
            />
          ) : (
            <ConsoleView
              logs={logs}
              isGameRunning={isGameRunning}
              onClearLogs={handleClearLogs}
              onKillGame={handleKillGame}
            />
          )}
        </main>
      </div>

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />

      <ClientModsModal
        isOpen={isClientModsModalOpen}
        onClose={() => setIsClientModsModalOpen(false)}
        clientModsState={clientModsState}
        isLoading={isClientModsLoading}
        isToggling={isClientModsToggling}
        isBusy={isBusy}
        errorMessage={clientModsError}
        onToggleAll={(action) => void handleToggleClientMods(action)}
        onToggleSingle={(modId, action) => void handleToggleClientMods(action, modId)}
      />
    </div>
  );
}
