export type BookingPlatform = 'inline' | 'eztable' | 'unknown';

export type MealPeriod = 'lunch' | 'afternoon_tea' | 'dinner';

export type BookingMode =
  | 'notify_only'
  | 'assisted'
  | 'auto_if_no_deposit'
  | 'manual_reminder';

export type CheckRunStatus = 'available' | 'unavailable' | 'error' | 'manual_required';

export type ContactGender = 'male' | 'female' | 'other';

export interface TrackerBranch {
  id: number;
  tracker_id: number;
  branch_name: string;
  is_selected: boolean;
  last_seen_at: string;
}

export interface TrackerDate {
  id: number;
  tracker_id: number;
  date: string; // YYYY-MM-DD (Asia/Taipei)
}

export interface TrackerSettings {
  tracker_id: number;
  meal_periods: MealPeriod[];
  party_size: number;
}

export interface Tracker {
  id: number;
  name: string;
  booking_url: string;
  platform: BookingPlatform;
  is_active: boolean;
  email_notify: boolean;
  booking_mode: BookingMode;
  created_at: string;
  branches: TrackerBranch[];
  dates: TrackerDate[];
  settings: TrackerSettings;
}

export interface CreateTrackerInput {
  name: string;
  booking_url: string;
  platform?: BookingPlatform;
  email_notify?: boolean;
  booking_mode?: BookingMode;
}

export interface UpdateTrackerInput {
  name?: string;
  booking_url?: string;
  platform?: BookingPlatform;
  is_active?: boolean;
  email_notify?: boolean;
  booking_mode?: BookingMode;
}

export interface UpdateTrackerSettingsInput {
  meal_periods?: MealPeriod[];
  party_size?: number;
}

export interface SyncBranchesResult {
  tracker: Tracker;
  addedBranches: string[];
  removedBranches: string[];
}

export interface CheckRun {
  id: number;
  tracker_id: number;
  branch_name: string;
  date: string;
  meal_period: MealPeriod;
  party_size: number;
  status: CheckRunStatus;
  slots: string[];
  error: string | null;
  checked_at: string;
}

export interface FoundSlot {
  id: number;
  tracker_id: number;
  branch_name: string;
  date: string;
  meal_period: MealPeriod;
  slot_time: string;
  party_size: number;
  notified_at: string | null;
  created_at: string;
}

export interface GlobalSettings {
  notify_email: string;
  check_interval_minutes: number;
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  smtp_pass: string;
  booking_contact_name: string;
  booking_contact_gender: ContactGender;
  booking_contact_phone: string;
  booking_contact_email: string;
}

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
  notify_email: '',
  check_interval_minutes: 60,
  smtp_host: 'smtp.gmail.com',
  smtp_port: 587,
  smtp_user: '',
  smtp_pass: '',
  booking_contact_name: '',
  booking_contact_gender: 'male',
  booking_contact_phone: '',
  booking_contact_email: '',
};

/**
 * 依規格辨識訂位網址所屬平台：
 * - 包含 eztable.com -> eztable
 * - 包含 inline.app 或 inline 訂位頁特徵 -> inline
 * - 無法判定 -> unknown（由使用者手動選擇）
 */
export function detectPlatformFromUrl(rawUrl: string): BookingPlatform {
  const lower = rawUrl.trim().toLowerCase();
  if (!lower) return 'unknown';

  try {
    const parsed = new URL(lower);
    const host = parsed.hostname;
    if (host.includes('eztable.com')) {
      return 'eztable';
    }
    if (host.includes('inline.app') || parsed.pathname.includes('/booking/')) {
      return 'inline';
    }
  } catch {
    if (lower.includes('eztable.com')) return 'eztable';
    if (lower.includes('inline.app')) return 'inline';
  }

  return 'unknown';
}

export function getTaipeiNowIso(): string {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return formatter.format(now).replace(' ', 'T') + '+08:00';
}

export function getTaipeiTodayStr(): string {
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];

export function formatDateWithWeekday(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const weekday = WEEKDAY_ZH[utcDate.getUTCDay()];
  return `${dateStr}（${weekday}）`;
}
