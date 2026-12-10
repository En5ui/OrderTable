import type { CheckRunRepository } from '../db/checkRunRepo';
import type { TrackerRepository } from '../db/trackerRepo';
import type { EmailNotifier } from '../mailer/emailNotifier';
import type { FoundSlot, Tracker } from '../shared/types';
import { getTaipeiNowIso } from '../shared/types';
import type { BookingAssistant, BookingAssistResult } from './bookingAssistant';
import type { CheckEngine, CheckTrackerSummary } from './checkEngine';

export interface SchedulerStatus {
  running: boolean;
  intervalMinutes: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

export interface SlotNotificationEvent {
  tracker: Tracker;
  slots: FoundSlot[];
  emailSent: boolean;
  emailError?: string;
  assistResult?: BookingAssistResult;
}

export class MonitoringScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isCycleRunning = false;
  private lastRunAt: string | null = null;
  private nextRunAt: string | null = null;
  private intervalMinutes = 60;

  constructor(
    private readonly trackerRepo: TrackerRepository,
    private readonly checkRunRepo: CheckRunRepository,
    private readonly checkEngine: CheckEngine,
    private readonly emailNotifier: EmailNotifier,
    private readonly bookingAssistant?: BookingAssistant,
    private readonly onSlotsNotified?: (event: SlotNotificationEvent) => void,
    private readonly onManualReminder?: (tracker: Tracker) => void
  ) {}

  start(): void {
    const settings = this.trackerRepo.getGlobalSettings();
    const envInterval = Number(process.env.CHECK_INTERVAL_MINUTES);
    this.intervalMinutes =
      settings.check_interval_minutes || (Number.isFinite(envInterval) && envInterval >= 5 ? envInterval : 60);

    this.scheduleNext();
  }

  restartWithNewInterval(minutes: number): void {
    if (minutes >= 5) {
      this.intervalMinutes = Math.floor(minutes);
      this.scheduleNext();
    }
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextRunAt = null;
  }

  getStatus(): SchedulerStatus {
    return {
      running: this.timer !== null,
      intervalMinutes: this.intervalMinutes,
      lastRunAt: this.lastRunAt,
      nextRunAt: this.nextRunAt,
    };
  }

  /**
   * 執行單一追蹤器檢查並串接通知（手動「立即檢查」與定時排程共用同一套去重與通知邏輯）
   */
  async runSingleTrackerWithNotifications(trackerId: number): Promise<CheckTrackerSummary> {
    const summary = await this.checkEngine.checkTracker(trackerId);
    const tracker = this.trackerRepo.getTrackerById(trackerId);
    if (!tracker) return summary;

    if (summary.manualReminderTriggered) {
      this.onManualReminder?.(tracker);
      return summary;
    }

    // 取出尚未成功通知的空位（包含本輪新發現與先前寄信失敗待重試的空位）
    const unnotified = this.checkRunRepo.listUnnotifiedSlots(tracker.id);
    if (unnotified.length === 0) {
      return summary;
    }

    const globalSettings = this.trackerRepo.getGlobalSettings();

    // 階段六：優先對第一個新空位執行情況 A/B 輔助下訂（若有開啟）
    let assistResult: BookingAssistResult | undefined;
    if (this.bookingAssistant && summary.newUnnotifiedSlots.length > 0) {
      assistResult = await this.bookingAssistant.handleFoundSlot(
        tracker,
        summary.newUnnotifiedSlots[0],
        globalSettings
      );
    }

    let emailSent = false;
    let emailError: string | undefined;

    if (tracker.email_notify) {
      const sendRes = await this.emailNotifier.sendSlotsNotification(
        globalSettings.notify_email,
        tracker,
        unnotified,
        assistResult?.message,
        globalSettings
      );
      emailSent = sendRes.sent;
      emailError = sendRes.error;

      // 依規格：寄信成功後才回填 notified_at，失敗則留待下一輪重試
      if (sendRes.sent) {
        this.checkRunRepo.markSlotsNotified(unnotified.map((s) => s.id));
      } else {
        console.error(`[OrderTable Mailer] 寄信失敗 (${tracker.name}): ${sendRes.error}`);
      }
    } else {
      // 若使用者關閉該追蹤器 email 通知，直接標記已處理避免無限重試
      this.checkRunRepo.markSlotsNotified(unnotified.map((s) => s.id));
    }

    this.onSlotsNotified?.({
      tracker,
      slots: unnotified,
      emailSent,
      emailError,
      assistResult,
    });

    return summary;
  }

  async runActiveCycle(): Promise<CheckTrackerSummary[]> {
    if (this.isCycleRunning) {
      return [];
    }
    this.isCycleRunning = true;
    this.lastRunAt = getTaipeiNowIso();

    try {
      const activeTrackers = this.trackerRepo.listTrackers().filter((t) => t.is_active);
      const summaries: CheckTrackerSummary[] = [];
      for (const tracker of activeTrackers) {
        try {
          const summary = await this.runSingleTrackerWithNotifications(tracker.id);
          summaries.push(summary);
        } catch (err) {
          console.error(`[OrderTable Scheduler] 追蹤器 #${tracker.id} 檢查發生錯誤:`, err);
        }
      }
      return summaries;
    } finally {
      this.isCycleRunning = false;
    }
  }

  private scheduleNext(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    const delayMs = this.intervalMinutes * 60 * 1000;
    const nextDate = new Date(Date.now() + delayMs);
    this.nextRunAt = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
      .format(nextDate)
      .replace(' ', 'T') + '+08:00';

    this.timer = setTimeout(async () => {
      await this.runActiveCycle();
      this.scheduleNext();
    }, delayMs);
  }
}
