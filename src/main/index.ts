import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog } from 'electron';
import { AppDatabase } from './db/database';
import { getSettings, saveSettings, suggestDefaultBackupDir } from './db/settings-repo';
import { registerIpcHandlers } from './ipc-handlers';
import { checkBackupDirHealth, createBackup } from './services/backup-service';

app.setName('HR Manager Community');

let mainWindow: BrowserWindow | null = null;
let appDb: AppDatabase | null = null;
let allowQuitWithoutBackup = false;
let isHandlingQuit = false;

function resolveAppIconPath(): string | undefined {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    resourcesPath ? path.join(resourcesPath, 'brand', 'icon.png') : '',
    path.resolve(__dirname, '../../build/icon.png'),
    path.resolve(process.cwd(), 'build/icon.png'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

function createMainWindow(): BrowserWindow {
  const iconPath = resolveAppIconPath();
  const win = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1120,
    minHeight: 700,
    title: 'HR Manager Community',
    backgroundColor: '#F5F7FA',
    autoHideMenuBar: true,
    show: false,
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  const appIndexUrl = pathToFileURL(path.join(__dirname, '../../dist/index.html')).href;
  const normalizeUrlForCompare = (u: string): string =>
    process.platform === 'win32' ? u.toLowerCase() : u;

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (devServerUrl) {
      try {
        if (new URL(targetUrl).origin === new URL(devServerUrl).origin) {
          return;
        }
      } catch {
        // Fall through and block invalid URLs
      }
      event.preventDefault();
      return;
    }
    const normTarget = normalizeUrlForCompare(targetUrl);
    const normIndex = normalizeUrlForCompare(appIndexUrl);
    if (normTarget === normIndex || normTarget.startsWith(`${normIndex}#`)) {
      return;
    }
    event.preventDefault();
  });

  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app
    .whenReady()
    .then(() => {
      const dbPath = path.join(app.getPath('userData'), 'data', 'hr_manager.db');
      appDb = new AppDatabase(dbPath);
      appDb.open();

      registerIpcHandlers(appDb, () => mainWindow);
      mainWindow = createMainWindow();

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          mainWindow = createMainWindow();
        }
      });
    })
    .catch((err) => {
      appDb = null;
      allowQuitWithoutBackup = true;
      dialog.showErrorBox(
        'Không thể khởi động cơ sở dữ liệu',
        err instanceof Error ? err.message : String(err),
      );
      app.quit();
    });

  app.on('before-quit', (event) => {
    if (allowQuitWithoutBackup || isHandlingQuit || !appDb) {
      return;
    }

    const settings = getSettings(appDb);
    if (!settings.autoBackupOnClose || !appDb.isDirty || !settings.backupDir) {
      return;
    }

    isHandlingQuit = true;
    try {
      const backupRes = createBackup(appDb, settings.backupDir, settings.maxBackups);
      if (backupRes.ok) {
        allowQuitWithoutBackup = true;
        return;
      }

      event.preventDefault();
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const errDetail = backupRes.message ?? backupRes.error ?? 'Không xác định được lỗi sao lưu.';
      const errCodeLabel = backupRes.errorCode ? ` [${backupRes.errorCode}]` : '';
      const messageOptions: Electron.MessageBoxSyncOptions = {
        type: 'warning',
        title: 'Không thể sao lưu tự động',
        message: `Sao lưu tự động trước khi thoát thất bại${errCodeLabel}.`,
        detail: `Thư mục đã cấu hình: ${settings.backupDir}\nChi tiết: ${errDetail}\n\nBạn muốn xử lý như thế nào trước khi thoát ứng dụng?`,
        buttons: ['Chọn lại thư mục', 'Vẫn thoát', 'Hủy'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      };
      const choice = win
        ? dialog.showMessageBoxSync(win, messageOptions)
        : dialog.showMessageBoxSync(messageOptions);

      if (choice === 0) {
        const openOpts: Electron.OpenDialogSyncOptions = {
          title: 'Chọn lại thư mục sao lưu dữ liệu HR Manager',
          defaultPath: suggestDefaultBackupDir(),
          properties: ['openDirectory', 'createDirectory'],
        };
        const picked = win
          ? dialog.showOpenDialogSync(win, openOpts)
          : dialog.showOpenDialogSync(openOpts);
        if (picked && picked.length > 0) {
          const nextDir = picked[0];
          const health = checkBackupDirHealth(nextDir);
          if (!health.ok) {
            const errOpts: Electron.MessageBoxSyncOptions = {
              type: 'error',
              title: 'Thư mục sao lưu không hợp lệ',
              message: 'Không thể ghi dữ liệu vào thư mục vừa chọn.',
              detail: health.error ?? 'Vui lòng kiểm tra quyền ghi của thư mục.',
              buttons: ['Đóng'],
            };
            if (win) dialog.showMessageBoxSync(win, errOpts);
            else dialog.showMessageBoxSync(errOpts);
            return;
          }

          const prevBackupDir = settings.backupDir;
          const prevCompleted = settings.hasCompletedBackupSetup;
          saveSettings(appDb, { backupDir: nextDir, hasCompletedBackupSetup: true });
          const retryRes = createBackup(appDb, nextDir, settings.maxBackups);
          if (retryRes.ok) {
            allowQuitWithoutBackup = true;
            setImmediate(() => app.quit());
          } else {
            saveSettings(appDb, {
              backupDir: prevBackupDir,
              hasCompletedBackupSetup: prevCompleted,
            });
            const errOpts: Electron.MessageBoxSyncOptions = {
              type: 'error',
              title: 'Sao lưu thất bại',
              message: 'Không thể tạo bản sao lưu tại thư mục vừa chọn.',
              detail:
                retryRes.message ??
                retryRes.error ??
                'Vui lòng kiểm tra quyền ghi của thư mục.',
              buttons: ['Đóng'],
            };
            if (win) dialog.showMessageBoxSync(win, errOpts);
            else dialog.showMessageBoxSync(errOpts);
          }
        }
      } else if (choice === 1) {
        allowQuitWithoutBackup = true;
        setImmediate(() => app.quit());
      }
      // choice === 2 ('Hủy'): stay open
    } finally {
      isHandlingQuit = false;
    }
  });

  app.on('will-quit', () => {
    if (appDb) {
      appDb.close();
      appDb = null;
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
