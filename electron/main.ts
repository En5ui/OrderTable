import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, shell, Tray } from 'electron';
import { getPlatformAdapter } from '../packages/adapters';
import { openLoginWindow } from '../packages/adapters/browser';
import { BookingAssistant } from '../packages/checker/bookingAssistant';
import { CheckEngine } from '../packages/checker/checkEngine';
import { MonitoringScheduler, type SlotNotificationEvent } from '../packages/checker/scheduler';
import { CheckRunRepository } from '../packages/db/checkRunRepo';
import { openDatabase, type SqliteDatabaseWrapper } from '../packages/db/database';
import { TrackerRepository } from '../packages/db/trackerRepo';
import { EmailNotifier } from '../packages/mailer/emailNotifier';
import type {
  CreateTrackerInput,
  GlobalSettings,
  Tracker,
  UpdateTrackerInput,
  UpdateTrackerSettingsInput,
} from '../packages/shared/types';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let dbWrapper: SqliteDatabaseWrapper | null = null;
let trackerRepo: TrackerRepository | null = null;
let checkRunRepo: CheckRunRepository | null = null;
let checkEngine: CheckEngine | null = null;
let scheduler: MonitoringScheduler | null = null;

function loadDotEnvIfPresent(): void {
  const candidates = [
    path.join(process.cwd(), '.env'),
    path.join(app.getPath('userData'), '.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

function resolveDbPath(): string {
  if (process.env.DATABASE_URL) {
    return path.resolve(process.env.DATABASE_URL);
  }
  return path.join(app.getPath('userData'), 'order-table.sqlite');
}

function resolveProfilePath(): string {
  return process.env.BROWSER_PROFILE_DIR
    ? path.resolve(process.env.BROWSER_PROFILE_DIR)
    : path.join(app.getPath('userData'), 'browser-profile');
}

function showDesktopNotification(event: SlotNotificationEvent): void {
  if (!Notification.isSupported()) return;
  const first = event.slots[0];
  const title = `🎉 ${event.tracker.name} 有空位！`;
  const bodyParts = [
    `${first.branch_name} ${first.date} ${first.slot_time}（共 ${event.slots.length} 個時段）`,
  ];
  if (event.assistResult?.message) {
    bodyParts.push(event.assistResult.message);
  }
  const n = new Notification({
    title,
    body: bodyParts.join('\n'),
  });
  n.on('click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  n.show();
}

function showManualReminderNotification(tracker: Tracker): void {
  if (!Notification.isSupported()) return;
  const branches = tracker.branches
    .filter((b) => b.is_selected)
    .map((b) => b.branch_name)
    .join('、');
  const dates = tracker.dates.map((d) => d.date).slice(0, 3).join('、');
  const n = new Notification({
    title: `⏰ ${tracker.name} 訂位檢查提醒`,
    body: `點擊此通知，立即用一般 Chrome 開啟訂位頁！\n分店：${branches || '全部'}｜日期：${dates || '未指定'}`,
  });
  n.on('click', () => {
    void shell.openExternal(tracker.booking_url);
  });
  n.show();
}

function createTray(): void {
  // 產生簡易內嵌圖示（16x16 藍色方塊 PNG），避免缺少外部圖示檔導致 Windows Tray 失敗
  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIklEQVR42mP8z8DwnwEIwDiqYVQDDQYGBv9HNWASQw8AAK9aBwV+q8qMAAAAAElFTkSuQmCC';
  const icon = nativeImage.createFromBuffer(Buffer.from(pngBase64, 'base64'));
  tray = new Tray(icon);
  tray.setToolTip('OrderTable 餐廳訂位追蹤（背景監控中）');

  const menu = Menu.buildFromTemplate([
    {
      label: '顯示主視窗',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        } else {
          createWindow();
        }
      },
    },
    {
      label: '立即檢查所有監控中餐廳',
      click: () => {
        void scheduler?.runActiveCycle();
      },
    },
    { type: 'separator' },
    {
      label: '結束 OrderTable',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function registerIpcHandlers(
  repo: TrackerRepository,
  runsRepo: CheckRunRepository,
  sched: MonitoringScheduler
): void {
  ipcMain.handle('trackers:list', () => repo.listTrackers());
  ipcMain.handle('trackers:get', (_event, id: number) => repo.getTrackerById(id));
  ipcMain.handle('trackers:create', (_event, input: CreateTrackerInput) => repo.createTracker(input));
  ipcMain.handle('trackers:update', (_event, id: number, input: UpdateTrackerInput) =>
    repo.updateTracker(id, input)
  );
  ipcMain.handle('trackers:setActive', (_event, id: number, isActive: boolean) =>
    repo.setTrackerActive(id, isActive)
  );
  ipcMain.handle('trackers:delete', (_event, id: number) => repo.deleteTracker(id));

  ipcMain.handle('trackers:detectBranches', async (_event, id: number) => {
    const tracker = repo.getTrackerById(id);
    if (!tracker) {
      throw new Error(`找不到追蹤器 #${id}`);
    }
    const adapter = getPlatformAdapter(tracker.platform);
    const branchNames = await adapter.detectBranches(tracker.booking_url);
    return repo.syncBranches(id, branchNames);
  });

  // 手動「立即檢查」與定時排程共用同一套通知、去重與輔助下訂邏輯
  ipcMain.handle('trackers:checkNow', (_event, id: number) =>
    sched.runSingleTrackerWithNotifications(id)
  );
  ipcMain.handle(
    'checkRuns:list',
    (_event, options?: { trackerId?: number; limit?: number }) => runsRepo.listCheckRuns(options)
  );
  ipcMain.handle('scheduler:status', () => sched.getStatus());

  ipcMain.handle(
    'trackers:setBranchSelected',
    (_event, id: number, branchName: string, isSelected: boolean) =>
      repo.setBranchSelected(id, branchName, isSelected)
  );
  ipcMain.handle('trackers:addBranch', (_event, id: number, branchName: string) =>
    repo.addManualBranch(id, branchName)
  );
  ipcMain.handle('trackers:toggleDate', (_event, id: number, dateStr: string) =>
    repo.toggleDate(id, dateStr)
  );
  ipcMain.handle('trackers:clearAllDates', (_event, id: number) => repo.clearAllDates(id));
  ipcMain.handle(
    'trackers:updateSettings',
    (_event, id: number, input: UpdateTrackerSettingsInput) => repo.updateSettings(id, input)
  );

  ipcMain.handle('settings:get', () => repo.getGlobalSettings());
  ipcMain.handle('settings:update', (_event, partial: Partial<GlobalSettings>) => {
    const updated = repo.updateGlobalSettings(partial);
    sched.restartWithNewInterval(updated.check_interval_minutes);
    return updated;
  });
  ipcMain.handle('settings:sendTestEmail', (_event, partial?: Partial<GlobalSettings>) => {
    const merged = partial ? repo.updateGlobalSettings(partial) : repo.getGlobalSettings();
    return new EmailNotifier().sendTestEmail(merged);
  });

  ipcMain.handle('browser:openLogin', async (_event, targetUrl: string) => {
    await openLoginWindow(targetUrl, resolveProfilePath());
    return { opened: true };
  });
  ipcMain.handle('browser:openExternal', async (_event, targetUrl: string) => {
    await shell.openExternal(targetUrl);
    return { opened: true };
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'OrderTable — 餐廳訂位追蹤系統',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  // 關閉視窗時縮小到系統匣持續背景監控，除非使用者從右鍵選單點「結束 OrderTable」
  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  loadDotEnvIfPresent();
  process.env.BROWSER_PROFILE_DIR = resolveProfilePath();
  dbWrapper = await openDatabase(resolveDbPath());
  trackerRepo = new TrackerRepository(dbWrapper);
  checkRunRepo = new CheckRunRepository(dbWrapper);
  checkEngine = new CheckEngine(trackerRepo, checkRunRepo);

  const emailNotifier = new EmailNotifier();
  const bookingAssistant = new BookingAssistant(trackerRepo);
  scheduler = new MonitoringScheduler(
    trackerRepo,
    checkRunRepo,
    checkEngine,
    emailNotifier,
    bookingAssistant,
    showDesktopNotification,
    showManualReminderNotification
  );

  registerIpcHandlers(trackerRepo, checkRunRepo, scheduler);
  createWindow();
  createTray();

  // 服務啟動時自動恢復排程，不需使用者重新設定
  scheduler.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else {
      mainWindow?.show();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !tray) {
    app.quit();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  scheduler?.stop();
  dbWrapper?.close();
});
