import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { BookingPlatformAdapter } from '../packages/adapters/types';
import { CheckEngine } from '../packages/checker/checkEngine';
import { CheckRunRepository } from '../packages/db/checkRunRepo';
import { openDatabase } from '../packages/db/database';
import { TrackerRepository } from '../packages/db/trackerRepo';

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'order-table-check-test-'));
  return path.join(dir, 'test.sqlite');
}

test('CheckEngine isolates single-combo failures, skips past dates, and deduplicates found_slots', async () => {
  const db = await openDatabase(makeTempDbPath());
  const trackerRepo = new TrackerRepository(db);
  const checkRunRepo = new CheckRunRepository(db);

  const tracker = trackerRepo.createTracker({
    name: '旭集',
    booking_url: 'https://tw.eztable.com/channel/3378',
  });
  trackerRepo.syncBranches(tracker.id, ['旭集 - 台北信義店', '旭集 - 台北天母店']);
  trackerRepo.setBranchSelected(tracker.id, '旭集 - 台北信義店', true);
  trackerRepo.setBranchSelected(tracker.id, '旭集 - 台北天母店', true);
  trackerRepo.updateSettings(tracker.id, { meal_periods: ['afternoon_tea'], party_size: 2 });

  // 一個過去日期（應被自動略過）+ 一個未來日期
  trackerRepo.toggleDate(tracker.id, '2020-01-01');
  trackerRepo.toggleDate(tracker.id, '2099-12-17');

  const mockAdapter: BookingPlatformAdapter = {
    async detectBranches() {
      return [];
    },
    async checkAvailability(input) {
      if (input.branchName.includes('台北信義店')) {
        return { available: true, slots: ['14:30'] };
      }
      throw new Error('模擬網路逾時');
    },
  };

  const engine = new CheckEngine(trackerRepo, checkRunRepo, {
    adapterResolver: () => mockAdapter,
  });

  // 第一輪檢查：兩家分店 × 1 個未來日期 × 1 餐期 = 2 組
  const round1 = await engine.checkTracker(tracker.id);
  assert.equal(round1.totalCombinations, 2);
  assert.equal(round1.checkedCount, 2);
  assert.equal(round1.availableCount, 1);
  assert.equal(round1.errorCount, 1);
  assert.equal(round1.newUnnotifiedSlots.length, 1);
  assert.equal(round1.newUnnotifiedSlots[0].slot_time, '14:30');

  // 標記已通知後，第二輪檢查同一空位不應再重複成為新通知
  checkRunRepo.markSlotsNotified(round1.newUnnotifiedSlots.map((s) => s.id));
  const round2 = await engine.checkTracker(tracker.id);
  assert.equal(round2.availableCount, 1);
  assert.equal(round2.newUnnotifiedSlots.length, 0);

  // 檢查紀錄可查詢並包含兩輪共 4 筆
  const runs = checkRunRepo.listCheckRuns({ trackerId: tracker.id, limit: 50 });
  assert.equal(runs.length, 4);
  assert.equal(runs[0].tracker_name, '旭集');

  db.close();
});
