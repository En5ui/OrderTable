import { getPlatformAdapter } from '../adapters';
import type { BookingPlatformAdapter, CheckAvailabilityResult } from '../adapters/types';
import type { CheckRunRepository } from '../db/checkRunRepo';
import type { TrackerRepository } from '../db/trackerRepo';
import type {
  BookingPlatform,
  CheckRun,
  FoundSlot,
  MealPeriod,
  Tracker,
} from '../shared/types';
import { getTaipeiTodayStr } from '../shared/types';

export interface CheckTrackerSummary {
  trackerId: number;
  trackerName: string;
  skippedReason?: string;
  manualReminderTriggered?: boolean;
  totalCombinations: number;
  checkedCount: number;
  availableCount: number;
  errorCount: number;
  runs: CheckRun[];
  newUnnotifiedSlots: FoundSlot[];
}

export interface CheckEngineOptions {
  perCombinationTimeoutMs?: number;
  adapterResolver?: (platform: BookingPlatform) => BookingPlatformAdapter;
}

const DEFAULT_COMBINATION_TIMEOUT_MS = 60_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} 查詢逾時（超過 ${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);

    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export class CheckEngine {
  private readonly runningTrackers = new Set<number>();
  private readonly perCombinationTimeoutMs: number;
  private readonly resolveAdapter: (platform: BookingPlatform) => BookingPlatformAdapter;

  constructor(
    private readonly trackerRepo: TrackerRepository,
    private readonly checkRunRepo: CheckRunRepository,
    options: CheckEngineOptions = {}
  ) {
    this.perCombinationTimeoutMs =
      options.perCombinationTimeoutMs ?? DEFAULT_COMBINATION_TIMEOUT_MS;
    this.resolveAdapter = options.adapterResolver ?? getPlatformAdapter;
  }

  isTrackerRunning(trackerId: number): boolean {
    return this.runningTrackers.has(trackerId);
  }

  async checkTracker(trackerId: number): Promise<CheckTrackerSummary> {
    const tracker = this.trackerRepo.getTrackerById(trackerId);
    if (!tracker) {
      throw new Error(`找不到追蹤器 #${trackerId}`);
    }

    if (this.runningTrackers.has(trackerId)) {
      return {
        trackerId,
        trackerName: tracker.name,
        skippedReason: '上一輪檢查尚未完成，跳過此次重複執行',
        totalCombinations: 0,
        checkedCount: 0,
        availableCount: 0,
        errorCount: 0,
        runs: [],
        newUnnotifiedSlots: [],
      };
    }

    this.runningTrackers.add(trackerId);
    try {
      return await this.runCombinations(tracker);
    } finally {
      this.runningTrackers.delete(trackerId);
    }
  }

  private async runCombinations(tracker: Tracker): Promise<CheckTrackerSummary> {
    const today = getTaipeiTodayStr();
    const selectedBranches = tracker.branches.filter((b) => b.is_selected);
    const validDates = tracker.dates.map((d) => d.date).filter((d) => d >= today);
    const mealPeriods = tracker.settings.meal_periods;

    if (selectedBranches.length === 0 || validDates.length === 0 || mealPeriods.length === 0) {
      return {
        trackerId: tracker.id,
        trackerName: tracker.name,
        skippedReason:
          selectedBranches.length === 0
            ? '未勾選分店'
            : validDates.length === 0
              ? '無今天或未來的指定日期'
              : '未勾選餐期',
        totalCombinations: 0,
        checkedCount: 0,
        availableCount: 0,
        errorCount: 0,
        runs: [],
        newUnnotifiedSlots: [],
      };
    }

    if (tracker.booking_mode === 'manual_reminder') {
      const run = this.checkRunRepo.recordCheckRun({
        tracker_id: tracker.id,
        branch_name: selectedBranches.map((b) => b.branch_name).join('、'),
        date: validDates[0],
        meal_period: mealPeriods[0],
        party_size: tracker.settings.party_size,
        status: 'manual_required',
        slots: [],
        error: '已發送一般 Chrome 桌面提醒（不透過自動化瀏覽器，避免被 inline 攔截）',
      });
      return {
        trackerId: tracker.id,
        trackerName: tracker.name,
        manualReminderTriggered: true,
        totalCombinations: 1,
        checkedCount: 1,
        availableCount: 0,
        errorCount: 0,
        runs: [run],
        newUnnotifiedSlots: [],
      };
    }

    const adapter = this.resolveAdapter(tracker.platform);
    const combinations: Array<{ branchName: string; date: string; mealPeriod: MealPeriod }> = [];
    for (const branch of selectedBranches) {
      for (const date of validDates) {
        for (const mealPeriod of mealPeriods) {
          combinations.push({ branchName: branch.branch_name, date, mealPeriod });
        }
      }
    }

    const runs: CheckRun[] = [];
    const newUnnotifiedSlots: FoundSlot[] = [];
    let availableCount = 0;
    let errorCount = 0;

    for (const combo of combinations) {
      let result: CheckAvailabilityResult | null = null;
      let errMsg: string | null = null;
      let status: CheckRun['status'] = 'unavailable';

      try {
        result = await withTimeout(
          adapter.checkAvailability({
            bookingUrl: tracker.booking_url,
            branchName: combo.branchName,
            date: combo.date,
            mealPeriod: combo.mealPeriod,
            partySize: tracker.settings.party_size,
          }),
          this.perCombinationTimeoutMs,
          `${combo.branchName} ${combo.date}`
        );

        if (result.manualRequired) {
          status = 'manual_required';
          errMsg = result.error ?? '需要人工處理（登入、驗證碼或簡訊驗證）';
          errorCount += 1;
        } else if (result.error) {
          status = 'error';
          errMsg = result.error;
          errorCount += 1;
        } else if (result.available && result.slots.length > 0) {
          status = 'available';
          availableCount += 1;
        } else {
          status = 'unavailable';
        }
      } catch (err) {
        status = 'error';
        errMsg = err instanceof Error ? err.message : String(err);
        errorCount += 1;
      }

      const slots = result?.slots ?? [];
      const run = this.checkRunRepo.recordCheckRun({
        tracker_id: tracker.id,
        branch_name: combo.branchName,
        date: combo.date,
        meal_period: combo.mealPeriod,
        party_size: tracker.settings.party_size,
        status,
        slots,
        error: errMsg,
      });
      runs.push(run);

      if (status === 'available') {
        for (const slotTime of slots) {
          const { isNewUnnotified, slot } = this.checkRunRepo.recordFoundSlotIfNew({
            tracker_id: tracker.id,
            branch_name: combo.branchName,
            date: combo.date,
            meal_period: combo.mealPeriod,
            slot_time: slotTime,
            party_size: tracker.settings.party_size,
          });
          if (isNewUnnotified) {
            newUnnotifiedSlots.push(slot);
          }
        }
      }

      // 若遇到 HTTP 429 頻率限制，本輪立即停止後續查詢（不重試硬打）
      if (errMsg && errMsg.includes('429')) {
        break;
      }
    }

    return {
      trackerId: tracker.id,
      trackerName: tracker.name,
      totalCombinations: combinations.length,
      checkedCount: runs.length,
      availableCount,
      errorCount,
      runs,
      newUnnotifiedSlots,
    };
  }
}
