import type { CheckRun, CheckRunStatus, FoundSlot, MealPeriod } from '../shared/types';
import { getTaipeiNowIso } from '../shared/types';
import type { SqliteDatabaseWrapper } from './database';

export interface CheckRunWithTracker extends CheckRun {
  tracker_name: string;
  booking_url: string;
}

export interface CreateCheckRunInput {
  tracker_id: number;
  branch_name: string;
  date: string;
  meal_period: MealPeriod;
  party_size: number;
  status: CheckRunStatus;
  slots: string[];
  error?: string | null;
  checked_at?: string;
}

export interface UpsertFoundSlotInput {
  tracker_id: number;
  branch_name: string;
  date: string;
  meal_period: MealPeriod;
  slot_time: string;
  party_size: number;
}

interface CheckRunRow {
  id: number;
  tracker_id: number;
  branch_name: string;
  date: string;
  meal_period: string;
  party_size: number;
  status: string;
  slots: string;
  error: string | null;
  checked_at: string;
  tracker_name?: string;
  booking_url?: string;
}

interface FoundSlotRow {
  id: number;
  tracker_id: number;
  branch_name: string;
  date: string;
  meal_period: string;
  slot_time: string;
  party_size: number;
  notified_at: string | null;
  created_at: string;
}

function parseSlots(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export class CheckRunRepository {
  constructor(private readonly db: SqliteDatabaseWrapper) {}

  recordCheckRun(input: CreateCheckRunInput): CheckRun {
    const checkedAt = input.checked_at ?? getTaipeiNowIso();
    this.db.run(
      `INSERT INTO check_runs
         (tracker_id, branch_name, date, meal_period, party_size, status, slots, error, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.tracker_id,
        input.branch_name,
        input.date,
        input.meal_period,
        input.party_size,
        input.status,
        JSON.stringify(input.slots),
        input.error ?? null,
        checkedAt,
      ]
    );
    const id = this.db.lastInsertRowId();
    this.db.save();

    return {
      id,
      tracker_id: input.tracker_id,
      branch_name: input.branch_name,
      date: input.date,
      meal_period: input.meal_period,
      party_size: input.party_size,
      status: input.status,
      slots: input.slots,
      error: input.error ?? null,
      checked_at: checkedAt,
    };
  }

  listCheckRuns(options: { trackerId?: number; limit?: number } = {}): CheckRunWithTracker[] {
    const limit = Math.max(1, Math.min(200, options.limit ?? 50));
    const rows =
      options.trackerId !== undefined
        ? this.db.all<CheckRunRow>(
            `SELECT c.*, t.name AS tracker_name, t.booking_url AS booking_url
             FROM check_runs c
             JOIN trackers t ON t.id = c.tracker_id
             WHERE c.tracker_id = ?
             ORDER BY c.id DESC
             LIMIT ?`,
            [options.trackerId, limit]
          )
        : this.db.all<CheckRunRow>(
            `SELECT c.*, t.name AS tracker_name, t.booking_url AS booking_url
             FROM check_runs c
             JOIN trackers t ON t.id = c.tracker_id
             ORDER BY c.id DESC
             LIMIT ?`,
            [limit]
          );

    return rows.map((r) => ({
      id: Number(r.id),
      tracker_id: Number(r.tracker_id),
      branch_name: String(r.branch_name),
      date: String(r.date),
      meal_period: r.meal_period as MealPeriod,
      party_size: Number(r.party_size),
      status: r.status as CheckRunStatus,
      slots: parseSlots(r.slots),
      error: r.error ? String(r.error) : null,
      checked_at: String(r.checked_at),
      tracker_name: String(r.tracker_name ?? ''),
      booking_url: String(r.booking_url ?? ''),
    }));
  }

  /**
   * 寫入 found_slots 並回傳是否為尚未通知的新空位。
   * 依規格以 (tracker_id, branch_name, date, meal_period, slot_time) 去重。
   */
  recordFoundSlotIfNew(input: UpsertFoundSlotInput): { isNewUnnotified: boolean; slot: FoundSlot } {
    const existing = this.db.get<FoundSlotRow>(
      `SELECT * FROM found_slots
       WHERE tracker_id = ? AND branch_name = ? AND date = ? AND meal_period = ? AND slot_time = ?`,
      [input.tracker_id, input.branch_name, input.date, input.meal_period, input.slot_time]
    );

    if (existing) {
      return {
        isNewUnnotified: existing.notified_at === null,
        slot: this.mapFoundSlot(existing),
      };
    }

    const createdAt = getTaipeiNowIso();
    this.db.run(
      `INSERT INTO found_slots
         (tracker_id, branch_name, date, meal_period, slot_time, party_size, notified_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      [
        input.tracker_id,
        input.branch_name,
        input.date,
        input.meal_period,
        input.slot_time,
        input.party_size,
        createdAt,
      ]
    );
    const id = this.db.lastInsertRowId();
    this.db.save();

    return {
      isNewUnnotified: true,
      slot: {
        id,
        tracker_id: input.tracker_id,
        branch_name: input.branch_name,
        date: input.date,
        meal_period: input.meal_period,
        slot_time: input.slot_time,
        party_size: input.party_size,
        notified_at: null,
        created_at: createdAt,
      },
    };
  }

  listUnnotifiedSlots(trackerId?: number): FoundSlot[] {
    const rows =
      trackerId !== undefined
        ? this.db.all<FoundSlotRow>(
            'SELECT * FROM found_slots WHERE tracker_id = ? AND notified_at IS NULL ORDER BY id ASC',
            [trackerId]
          )
        : this.db.all<FoundSlotRow>(
            'SELECT * FROM found_slots WHERE notified_at IS NULL ORDER BY id ASC'
          );
    return rows.map((r) => this.mapFoundSlot(r));
  }

  markSlotsNotified(slotIds: number[], notifiedAt = getTaipeiNowIso()): void {
    if (slotIds.length === 0) return;
    for (const id of slotIds) {
      this.db.run('UPDATE found_slots SET notified_at = ? WHERE id = ?', [notifiedAt, id]);
    }
    this.db.save();
  }

  private mapFoundSlot(row: FoundSlotRow): FoundSlot {
    return {
      id: Number(row.id),
      tracker_id: Number(row.tracker_id),
      branch_name: String(row.branch_name),
      date: String(row.date),
      meal_period: row.meal_period as MealPeriod,
      slot_time: String(row.slot_time),
      party_size: Number(row.party_size),
      notified_at: row.notified_at ? String(row.notified_at) : null,
      created_at: String(row.created_at),
    };
  }
}
