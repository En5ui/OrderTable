import type {
  BookingMode,
  BookingPlatform,
  ContactGender,
  CreateTrackerInput,
  GlobalSettings,
  MealPeriod,
  SyncBranchesResult,
  Tracker,
  TrackerBranch,
  TrackerDate,
  TrackerSettings,
  UpdateTrackerInput,
  UpdateTrackerSettingsInput,
} from '../shared/types';
import {
  DEFAULT_GLOBAL_SETTINGS,
  detectPlatformFromUrl,
  getTaipeiNowIso,
} from '../shared/types';
import type { SqliteDatabaseWrapper } from './database';

interface TrackerRow {
  id: number;
  name: string;
  booking_url: string;
  platform: string;
  is_active: number;
  email_notify: number;
  booking_mode: string;
  created_at: string;
}

interface BranchRow {
  id: number;
  tracker_id: number;
  branch_name: string;
  is_selected: number;
  last_seen_at: string;
}

interface DateRow {
  id: number;
  tracker_id: number;
  date: string;
}

interface SettingsRow {
  tracker_id: number;
  meal_periods: string;
  party_size: number;
}

interface AppSettingRow {
  key: string;
  value: string;
}

const VALID_MEAL_PERIODS = new Set<MealPeriod>(['lunch', 'afternoon_tea', 'dinner']);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function validateBookingUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error('訂位網址不可為空');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('訂位網址格式錯誤，請輸入完整的 http:// 或 https:// 網址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('訂位網址必須以 http:// 或 https:// 開頭');
  }
  return trimmed;
}

export class TrackerRepository {
  constructor(private readonly db: SqliteDatabaseWrapper) {}

  listTrackers(): Tracker[] {
    const rows = this.db.all<TrackerRow>('SELECT * FROM trackers ORDER BY id DESC');
    return rows.map((row) => this.hydrateTracker(row));
  }

  getTrackerById(id: number): Tracker | undefined {
    const row = this.db.get<TrackerRow>('SELECT * FROM trackers WHERE id = ?', [id]);
    if (!row) return undefined;
    return this.hydrateTracker(row);
  }

  createTracker(input: CreateTrackerInput): Tracker {
    const name = input.name.trim();
    if (!name) {
      throw new Error('餐廳名稱不可為空');
    }
    const bookingUrl = validateBookingUrl(input.booking_url);
    const platform: BookingPlatform =
      input.platform && input.platform !== 'unknown'
        ? input.platform
        : detectPlatformFromUrl(bookingUrl);
    const emailNotify = input.email_notify === undefined ? 1 : input.email_notify ? 1 : 0;
    // 預設採用情況 B：半自動＋免訂金自動送出（有訂金／驗證碼仍自動開窗停住交給人工）
    const bookingMode: BookingMode = input.booking_mode ?? 'auto_if_no_deposit';
    const createdAt = getTaipeiNowIso();

    this.db.run(
      `INSERT INTO trackers (name, booking_url, platform, is_active, email_notify, booking_mode, created_at)
       VALUES (?, ?, ?, 0, ?, ?, ?)`,
      [name, bookingUrl, platform, emailNotify, bookingMode, createdAt]
    );

    const trackerId = this.db.lastInsertRowId();

    // 預設人數 2 人、不預設任何餐期與日期
    this.db.run(
      `INSERT INTO tracker_settings (tracker_id, meal_periods, party_size)
       VALUES (?, '[]', 2)`,
      [trackerId]
    );

    this.db.save();
    return this.getTrackerById(trackerId)!;
  }

  updateTracker(id: number, input: UpdateTrackerInput): Tracker {
    const existing = this.getTrackerById(id);
    if (!existing) {
      throw new Error(`找不到追蹤器 #${id}`);
    }

    const name = input.name !== undefined ? input.name.trim() : existing.name;
    if (!name) {
      throw new Error('餐廳名稱不可為空');
    }

    const bookingUrl =
      input.booking_url !== undefined ? validateBookingUrl(input.booking_url) : existing.booking_url;

    let platform: BookingPlatform = input.platform ?? existing.platform;
    if (input.booking_url !== undefined && input.platform === undefined) {
      platform = detectPlatformFromUrl(bookingUrl);
    }

    if (input.is_active === true) {
      this.assertCanActivate(existing);
    }

    const isActive =
      input.is_active !== undefined ? (input.is_active ? 1 : 0) : existing.is_active ? 1 : 0;
    const emailNotify =
      input.email_notify !== undefined ? (input.email_notify ? 1 : 0) : existing.email_notify ? 1 : 0;
    const bookingMode: BookingMode = input.booking_mode ?? existing.booking_mode;

    this.db.run(
      `UPDATE trackers
       SET name = ?, booking_url = ?, platform = ?, is_active = ?, email_notify = ?, booking_mode = ?
       WHERE id = ?`,
      [name, bookingUrl, platform, isActive, emailNotify, bookingMode, id]
    );

    this.db.save();
    return this.getTrackerById(id)!;
  }

  setTrackerActive(id: number, isActive: boolean): Tracker {
    return this.updateTracker(id, { is_active: isActive });
  }

  deleteTracker(id: number): boolean {
    const existing = this.getTrackerById(id);
    if (!existing) return false;

    this.db.run('DELETE FROM trackers WHERE id = ?', [id]);
    this.db.save();
    return true;
  }

  /**
   * 同步分店清單（規格關鍵規則）：
   * - 新辨識到的分店一律預設不勾選 (is_selected = 0)
   * - 重新辨識時，已勾選且仍存在的分店保留勾選
   * - 已消失的分店從清單與勾選中移除並回報
   */
  syncBranches(trackerId: number, rawBranchNames: string[]): SyncBranchesResult {
    const existing = this.getTrackerById(trackerId);
    if (!existing) {
      throw new Error(`找不到追蹤器 #${trackerId}`);
    }

    const uniqueNames = Array.from(
      new Set(rawBranchNames.map((b) => b.trim()).filter(Boolean))
    );
    const incomingSet = new Set(uniqueNames);
    const existingMap = new Map(existing.branches.map((b) => [b.branch_name, b]));
    const now = getTaipeiNowIso();

    const addedBranches: string[] = [];
    const removedBranches: string[] = [];

    for (const oldBranch of existing.branches) {
      if (!incomingSet.has(oldBranch.branch_name)) {
        this.db.run('DELETE FROM tracker_branches WHERE id = ?', [oldBranch.id]);
        removedBranches.push(oldBranch.branch_name);
      }
    }

    for (const branchName of uniqueNames) {
      const prev = existingMap.get(branchName);
      if (prev) {
        this.db.run('UPDATE tracker_branches SET last_seen_at = ? WHERE id = ?', [now, prev.id]);
      } else {
        this.db.run(
          `INSERT INTO tracker_branches (tracker_id, branch_name, is_selected, last_seen_at)
           VALUES (?, ?, 0, ?)`,
          [trackerId, branchName, now]
        );
        addedBranches.push(branchName);
      }
    }

    // 若移除分店後變成沒有任何勾選分店，自動暫停監控
    const remainingSelected = this.db.get<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM tracker_branches WHERE tracker_id = ? AND is_selected = 1',
      [trackerId]
    );
    if (existing.is_active && Number(remainingSelected?.cnt ?? 0) === 0) {
      this.db.run('UPDATE trackers SET is_active = 0 WHERE id = ?', [trackerId]);
    }

    this.db.save();
    return {
      tracker: this.getTrackerById(trackerId)!,
      addedBranches,
      removedBranches,
    };
  }

  setBranchSelected(trackerId: number, branchName: string, isSelected: boolean): Tracker {
    const existing = this.getTrackerById(trackerId);
    if (!existing) {
      throw new Error(`找不到追蹤器 #${trackerId}`);
    }

    this.db.run(
      `UPDATE tracker_branches
       SET is_selected = ?
       WHERE tracker_id = ? AND branch_name = ?`,
      [isSelected ? 1 : 0, trackerId, branchName]
    );

    // 若取消勾選後已無任何勾選分店，自動暫停監控
    if (!isSelected && existing.is_active) {
      const remaining = this.db.get<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM tracker_branches WHERE tracker_id = ? AND is_selected = 1',
        [trackerId]
      );
      if (Number(remaining?.cnt ?? 0) === 0) {
        this.db.run('UPDATE trackers SET is_active = 0 WHERE id = ?', [trackerId]);
      }
    }

    this.db.save();
    return this.getTrackerById(trackerId)!;
  }

  /**
   * 手動新增分店（適用於 inline 等反自動化平台無法自動抓分店時，新增後預設勾選）
   */
  addManualBranch(trackerId: number, rawBranchName: string): Tracker {
    const existing = this.getTrackerById(trackerId);
    if (!existing) {
      throw new Error(`找不到追蹤器 #${trackerId}`);
    }
    const branchName = rawBranchName.trim();
    if (!branchName) {
      throw new Error('分店名稱不可為空');
    }
    const now = getTaipeiNowIso();
    this.db.run(
      `INSERT INTO tracker_branches (tracker_id, branch_name, is_selected, last_seen_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(tracker_id, branch_name) DO UPDATE SET is_selected = 1, last_seen_at = excluded.last_seen_at`,
      [trackerId, branchName, now]
    );
    this.db.save();
    return this.getTrackerById(trackerId)!;
  }

  toggleDate(trackerId: number, dateStr: string): Tracker {
    const existing = this.getTrackerById(trackerId);
    if (!existing) {
      throw new Error(`找不到追蹤器 #${trackerId}`);
    }
    if (!DATE_REGEX.test(dateStr)) {
      throw new Error(`日期格式錯誤：${dateStr}`);
    }

    const found = this.db.get<{ id: number }>(
      'SELECT id FROM tracker_dates WHERE tracker_id = ? AND date = ?',
      [trackerId, dateStr]
    );

    if (found) {
      this.db.run('DELETE FROM tracker_dates WHERE id = ?', [found.id]);
    } else {
      this.db.run('INSERT INTO tracker_dates (tracker_id, date) VALUES (?, ?)', [
        trackerId,
        dateStr,
      ]);
    }

    this.db.save();
    return this.getTrackerById(trackerId)!;
  }

  clearAllDates(trackerId: number): { tracker: Tracker; clearedCount: number } {
    const existing = this.getTrackerById(trackerId);
    if (!existing) {
      throw new Error(`找不到追蹤器 #${trackerId}`);
    }
    const clearedCount = existing.dates.length;
    this.db.run('DELETE FROM tracker_dates WHERE tracker_id = ?', [trackerId]);
    this.db.save();
    return {
      tracker: this.getTrackerById(trackerId)!,
      clearedCount,
    };
  }

  updateSettings(trackerId: number, input: UpdateTrackerSettingsInput): Tracker {
    const existing = this.getTrackerById(trackerId);
    if (!existing) {
      throw new Error(`找不到追蹤器 #${trackerId}`);
    }

    const mealPeriods: MealPeriod[] =
      input.meal_periods !== undefined
        ? Array.from(new Set(input.meal_periods.filter((p) => VALID_MEAL_PERIODS.has(p))))
        : existing.settings.meal_periods;

    const partySize =
      input.party_size !== undefined ? Math.floor(Number(input.party_size)) : existing.settings.party_size;

    if (!Number.isFinite(partySize) || partySize < 1) {
      throw new Error('人數最小為 1 人');
    }

    this.db.run(
      `INSERT INTO tracker_settings (tracker_id, meal_periods, party_size)
       VALUES (?, ?, ?)
       ON CONFLICT(tracker_id) DO UPDATE SET meal_periods = excluded.meal_periods, party_size = excluded.party_size`,
      [trackerId, JSON.stringify(mealPeriods), partySize]
    );

    // 若取消所有餐期，自動暫停監控
    if (existing.is_active && mealPeriods.length === 0) {
      this.db.run('UPDATE trackers SET is_active = 0 WHERE id = ?', [trackerId]);
    }

    this.db.save();
    return this.getTrackerById(trackerId)!;
  }

  getGlobalSettings(): GlobalSettings {
    const rows = this.db.all<AppSettingRow>('SELECT key, value FROM app_settings');
    const map = new Map(rows.map((r) => [r.key, r.value]));

    const intervalRaw = Number(map.get('check_interval_minutes'));
    const smtpPortRaw = Number(map.get('smtp_port'));
    const genderRaw = map.get('booking_contact_gender') as ContactGender | undefined;

    return {
      notify_email: map.get('notify_email') ?? DEFAULT_GLOBAL_SETTINGS.notify_email,
      check_interval_minutes:
        Number.isFinite(intervalRaw) && intervalRaw >= 5
          ? intervalRaw
          : DEFAULT_GLOBAL_SETTINGS.check_interval_minutes,
      smtp_host: map.get('smtp_host') ?? DEFAULT_GLOBAL_SETTINGS.smtp_host,
      smtp_port:
        Number.isFinite(smtpPortRaw) && smtpPortRaw > 0
          ? smtpPortRaw
          : DEFAULT_GLOBAL_SETTINGS.smtp_port,
      smtp_user: map.get('smtp_user') ?? DEFAULT_GLOBAL_SETTINGS.smtp_user,
      smtp_pass: map.get('smtp_pass') ?? DEFAULT_GLOBAL_SETTINGS.smtp_pass,
      booking_contact_name:
        map.get('booking_contact_name') ?? DEFAULT_GLOBAL_SETTINGS.booking_contact_name,
      booking_contact_gender:
        genderRaw === 'male' || genderRaw === 'female' || genderRaw === 'other'
          ? genderRaw
          : DEFAULT_GLOBAL_SETTINGS.booking_contact_gender,
      booking_contact_phone:
        map.get('booking_contact_phone') ?? DEFAULT_GLOBAL_SETTINGS.booking_contact_phone,
      booking_contact_email:
        map.get('booking_contact_email') ?? DEFAULT_GLOBAL_SETTINGS.booking_contact_email,
    };
  }

  updateGlobalSettings(partial: Partial<GlobalSettings>): GlobalSettings {
    const current = this.getGlobalSettings();
    const next: GlobalSettings = {
      ...current,
      ...partial,
    };

    if (!Number.isFinite(next.check_interval_minutes) || next.check_interval_minutes < 5) {
      throw new Error('檢查間隔最少為 5 分鐘');
    }

    const smtpPort = Number(next.smtp_port);
    if (!Number.isFinite(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
      throw new Error('SMTP 連接埠須介於 1–65535');
    }

    // 自動去除 Gmail 應用程式密碼中間可能貼入的空格
    const cleanedPass = next.smtp_pass.replace(/\s+/g, '').trim();

    const entries: Array<[string, string]> = [
      ['notify_email', next.notify_email.trim()],
      ['check_interval_minutes', String(Math.floor(next.check_interval_minutes))],
      ['smtp_host', next.smtp_host.trim() || DEFAULT_GLOBAL_SETTINGS.smtp_host],
      ['smtp_port', String(Math.floor(smtpPort))],
      ['smtp_user', next.smtp_user.trim()],
      ['smtp_pass', cleanedPass],
      ['booking_contact_name', next.booking_contact_name.trim()],
      ['booking_contact_gender', next.booking_contact_gender],
      ['booking_contact_phone', next.booking_contact_phone.trim()],
      ['booking_contact_email', next.booking_contact_email.trim()],
    ];

    for (const [key, value] of entries) {
      this.db.run(
        `INSERT INTO app_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [key, value]
      );
    }

    this.db.save();
    return this.getGlobalSettings();
  }

  /**
   * 階段二模擬分店辨識（階段三將替換為 Playwright 真實訂位頁抓取）
   */
  mockDetectBranchesForTracker(trackerId: number): SyncBranchesResult {
    const tracker = this.getTrackerById(trackerId);
    if (!tracker) {
      throw new Error(`找不到追蹤器 #${trackerId}`);
    }

    const url = tracker.booking_url.toLowerCase();
    let branches: string[];
    if (tracker.platform === 'eztable' || url.includes('eztable.com')) {
      branches = ['台北信義店', '台北天母店', '桃園中茂店', '竹北遠百店', '高雄義享店'];
    } else if (tracker.platform === 'inline' || url.includes('inline.app')) {
      branches = ['台北漢來店', '台北大巨蛋店', '高雄漢神店'];
    } else {
      branches = ['本店（測試分店 A）', '分店 B'];
    }

    return this.syncBranches(trackerId, branches);
  }

  private assertCanActivate(tracker: Tracker): void {
    const selectedBranches = tracker.branches.filter((b) => b.is_selected);
    if (selectedBranches.length === 0) {
      throw new Error('請至少勾選一家分店後，再恢復監控');
    }
    if (tracker.settings.meal_periods.length === 0) {
      throw new Error('請至少勾選一個餐期（午餐／下午茶／晚餐）後，再恢復監控');
    }
  }

  private hydrateTracker(row: TrackerRow): Tracker {
    const branchRows = this.db.all<BranchRow>(
      'SELECT * FROM tracker_branches WHERE tracker_id = ? ORDER BY id ASC',
      [row.id]
    );
    const dateRows = this.db.all<DateRow>(
      'SELECT * FROM tracker_dates WHERE tracker_id = ? ORDER BY date ASC',
      [row.id]
    );
    const settingsRow = this.db.get<SettingsRow>(
      'SELECT * FROM tracker_settings WHERE tracker_id = ?',
      [row.id]
    );

    const branches: TrackerBranch[] = branchRows.map((b) => ({
      id: Number(b.id),
      tracker_id: Number(b.tracker_id),
      branch_name: String(b.branch_name),
      is_selected: Number(b.is_selected) === 1,
      last_seen_at: String(b.last_seen_at),
    }));

    const dates: TrackerDate[] = dateRows.map((d) => ({
      id: Number(d.id),
      tracker_id: Number(d.tracker_id),
      date: String(d.date),
    }));

    let mealPeriods: MealPeriod[] = [];
    if (settingsRow?.meal_periods) {
      try {
        const parsed = JSON.parse(settingsRow.meal_periods);
        if (Array.isArray(parsed)) {
          mealPeriods = parsed as MealPeriod[];
        }
      } catch {
        mealPeriods = [];
      }
    }

    const settings: TrackerSettings = {
      tracker_id: Number(row.id),
      meal_periods: mealPeriods,
      party_size: Number(settingsRow?.party_size ?? 2),
    };

    return {
      id: Number(row.id),
      name: String(row.name),
      booking_url: String(row.booking_url),
      platform: row.platform as BookingPlatform,
      is_active: Number(row.is_active) === 1,
      email_notify: Number(row.email_notify) === 1,
      booking_mode: (row.booking_mode as BookingMode) || 'auto_if_no_deposit',
      created_at: String(row.created_at),
      branches,
      dates,
      settings,
    };
  }
}
