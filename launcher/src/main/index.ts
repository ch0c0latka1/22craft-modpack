import dns from 'node:dns';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { electronApp, is, optimizer } from '@electron-toolkit/utils';
import { app, BrowserWindow, nativeTheme, shell } from 'electron';
import { APP_NAME } from '@shared/constants';
import { registerIpcHandlers } from './ipc-handlers';
import { checkForLauncherUpdates, initAutoUpdater } from './services/auto-updater';
import { logLauncher } from './utils/logger';

dns.setDefaultResultOrder('ipv4first');
app.disableHardwareAcceleration();

let mainWindow: BrowserWindow | null = null;

function hideMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    mainWindow.hide();
  }
}

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
    mainWindow.moveTop();
  }
}

function resolveAppIconPath(): string | undefined {
  const iconNames = process.platform === 'win32' ? ['icon.ico', 'icon.png'] : ['icon.png'];
  const baseDirs = [
    process.resourcesPath ?? '',
    join(app.getAppPath(), 'resources'),
    join(__dirname, '..', '..', 'resources')
  ];

  for (const iconName of iconNames) {
    for (const baseDir of baseDirs) {
      if (!baseDir) continue;
      const candidate = join(baseDir, iconName);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return undefined;
}

function createMainWindow(): BrowserWindow {
  const preloadPath = join(__dirname, '..', 'preload', 'index.cjs');
  if (!existsSync(preloadPath)) {
    console.error('Preload script not found at:', preloadPath);
  }

  const iconPath = resolveAppIconPath();

  const window = new BrowserWindow({
    width: 1020,
    height: 660,
    minWidth: 900,
    minHeight: 580,
    center: true,
    show: true,
    frame: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#111317',
      symbolColor: '#a1a1aa',
      height: 44
    },
    backgroundColor: '#1e1e2e',
    title: APP_NAME,
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  window.setOpacity(1);
  window.center();
  window.show();
  window.focus();
  window.moveTop();

  console.log('Window state after creation:', {
    isVisible: window.isVisible(),
    bounds: window.getBounds(),
    preloadPath,
    preloadExists: existsSync(preloadPath),
    iconPath
  });

  window.on('closed', () => {
    mainWindow = null;
  });

  window.webContents.on('preload-error', (_event, failedPreloadPath, error) => {
    logLauncher(`Ошибка preload-скрипта (${failedPreloadPath}): ${error.message}`, 'error');
  });

  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    logLauncher(
      `Ошибка загрузки интерфейса (${errorCode}): ${errorDescription} [${validatedURL}]`,
      'error'
    );
  });

  window.webContents.on('render-process-gone', (_event, details) => {
    logLauncher(`Процесс рендера завершился: ${details.reason}`, 'error');
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    void window.loadFile(join(__dirname, '..', 'renderer', 'index.html'));
  }

  if (is.dev) {
    window.webContents.openDevTools({ mode: 'right' });
  }

  return window;
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  console.log('Another instance is already running, quitting.');
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app
    .whenReady()
    .then(() => {
      nativeTheme.themeSource = 'dark';
      electronApp.setAppUserModelId('com.craft22.launcher');

      registerIpcHandlers({
        getMainWindow: () => mainWindow,
        hideMainWindow,
        showMainWindow
      });
      logLauncher(`${APP_NAME} v${app.getVersion()} запущен`);

      app.on('browser-window-created', (_event, window) => {
        optimizer.watchWindowShortcuts(window);
      });

      mainWindow = createMainWindow();
      initAutoUpdater(() => mainWindow);
      void checkForLauncherUpdates(false);

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          mainWindow = createMainWindow();
        }
      });
    })
    .catch((error) => {
      console.error('Failed to initialize Electron app:', error);
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
