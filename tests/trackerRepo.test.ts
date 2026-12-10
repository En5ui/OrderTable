import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDatabase } from '../packages/db/database';
import { TrackerRepository } from '../packages/db/trackerRepo';

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'order-table-test-'));
  return path.join(dir, 'test.sqlite');
}

test('creates all 6 spec tables and unique index on found_slots', async () => {
  const dbPath = makeTempDbPath();
  const db = await openDatabase(dbPath);

  const tables = db
    .all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    )
    .map((r) => r.name);

  for (const expected of [
    'trackers',
    'tracker_branches',
    'tracker_dates',
    'tracker_settings',
    'check_runs',
    'found_slots',
  ]) {
    assert.ok(tables.includes(expected), `Missing table: ${expected}`);
  }

  const repo = new TrackerRepository(db);
  const tracker = repo.createTracker({
    name: '旭集',
    booking_url: 'https://tw.eztable.com/channel/3378',
  });

  db.run(
    `INSERT INTO found_slots (tracker_id, branch_name, date, meal_period, slot_time, party_size, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [tracker.id, '台北信義店', '2026-12-17', 'afternoon_tea', '14:30', 2, '2026-12-10T10:00:00+08:00']
  );

  assert.throws(() => {
    db.run(
      `INSERT INTO found_slots (tracker_id, branch_name, date, meal_period, slot_time, party_size, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [tracker.id, '台北信義店', '2026-12-17', 'afternoon_tea', '14:30', 2, '2026-12-10T11:00:00+08:00']
    );
  });

  db.close();
});

test('supports tracker CRUD, activation guardrails, cascade delete, and persistence', async () => {
  const dbPath = makeTempDbPath();
  const db1 = await openDatabase(dbPath);
  const repo1 = new TrackerRepository(db1);

  const ez = repo1.createTracker({
    name: '旭集',
    booking_url: 'https://tw.eztable.com/channel/3378',
  });
  assert.equal(ez.platform, 'eztable');
  assert.equal(ez.is_active, false);
  assert.equal(ez.booking_mode, 'auto_if_no_deposit');
  assert.equal(ez.settings.party_size, 2);
  assert.deepEqual(ez.dates, []);
  assert.deepEqual(ez.settings.meal_periods, []);

  // 未勾選分店或餐期時不可恢復監控
  assert.throws(() => repo1.setTrackerActive(ez.id, true), /分店/);

  // 辨識分店後，新分店預設不勾選
  const sync1 = repo1.syncBranches(ez.id, ['台北信義店', '台北天母店', '高雄義享店']);
  assert.equal(sync1.tracker.branches.length, 3);
  assert.ok(sync1.tracker.branches.every((b) => !b.is_selected));

  // 勾選兩家分店
  repo1.setBranchSelected(ez.id, '台北信義店', true);
  repo1.setBranchSelected(ez.id, '台北天母店', true);

  // 仍未選餐期，不可恢復監控
  assert.throws(() => repo1.setTrackerActive(ez.id, true), /餐期/);

  // 設定餐期與人數後即可恢復監控
  repo1.updateSettings(ez.id, { meal_periods: ['afternoon_tea', 'dinner'], party_size: 4 });
  const resumed = repo1.setTrackerActive(ez.id, true);
  assert.equal(resumed.is_active, true);

  // 重新辨識分店：保留原勾選，新增的預設不勾選，消失的被移除
  const sync2 = repo1.syncBranches(ez.id, ['台北信義店', '竹北遠百店']);
  assert.deepEqual(sync2.removedBranches.sort(), ['台北天母店', '高雄義享店'].sort());
  assert.deepEqual(sync2.addedBranches, ['竹北遠百店']);
  const branchMap = new Map(sync2.tracker.branches.map((b) => [b.branch_name, b.is_selected]));
  assert.equal(branchMap.get('台北信義店'), true);
  assert.equal(branchMap.get('竹北遠百店'), false);

  // 多選日期與清空日期
  repo1.toggleDate(ez.id, '2026-12-17');
  repo1.toggleDate(ez.id, '2026-12-18');
  repo1.toggleDate(ez.id, '2026-12-19');
  const withDates = repo1.getTrackerById(ez.id)!;
  assert.deepEqual(
    withDates.dates.map((d) => d.date),
    ['2026-12-17', '2026-12-18', '2026-12-19']
  );

  // 關閉並重新開啟資料庫驗證持久化
  db1.close();

  const db2 = await openDatabase(dbPath);
  const repo2 = new TrackerRepository(db2);
  const reloadedEz = repo2.getTrackerById(ez.id)!;
  assert.equal(reloadedEz.is_active, true);
  assert.equal(reloadedEz.settings.party_size, 4);
  assert.deepEqual(reloadedEz.settings.meal_periods, ['afternoon_tea', 'dinner']);
  assert.equal(reloadedEz.dates.length, 3);

  // 清空所有日期
  const cleared = repo2.clearAllDates(ez.id);
  assert.equal(cleared.clearedCount, 3);
  assert.equal(cleared.tracker.dates.length, 0);

  // 全域設定持久化
  repo2.updateGlobalSettings({
    notify_email: 'user@example.com',
    check_interval_minutes: 30,
    booking_contact_name: '王小明',
    booking_contact_phone: '0912345678',
  });
  const gs = repo2.getGlobalSettings();
  assert.equal(gs.notify_email, 'user@example.com');
  assert.equal(gs.check_interval_minutes, 30);
  assert.equal(gs.booking_contact_name, '王小明');

  // 刪除追蹤器一併刪除 check_runs
  db2.run(
    `INSERT INTO check_runs (tracker_id, branch_name, date, meal_period, party_size, status, slots, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [ez.id, '台北信義店', '2026-12-17', 'afternoon_tea', 2, 'unavailable', '[]', '2026-12-10T10:00:00+08:00']
  );
  assert.equal(repo2.deleteTracker(ez.id), true);
  assert.equal(db2.all('SELECT * FROM check_runs WHERE tracker_id = ?', [ez.id]).length, 0);

  db2.close();
});
