import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Transporter } from 'nodemailer';
import type { BookingPlatformAdapter } from '../packages/adapters/types';
import { CheckEngine } from '../packages/checker/checkEngine';
import { MonitoringScheduler } from '../packages/checker/scheduler';
import { CheckRunRepository } from '../packages/db/checkRunRepo';
import { openDatabase } from '../packages/db/database';
import { TrackerRepository } from '../packages/db/trackerRepo';
import { EmailNotifier } from '../packages/mailer/emailNotifier';

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'order-table-sched-test-'));
  return path.join(dir, 'test.sqlite');
}

test('MonitoringScheduler sends email once per slot, retries on failure, and skips paused trackers', async () => {
  const db = await openDatabase(makeTempDbPath());
  const trackerRepo = new TrackerRepository(db);
  const checkRunRepo = new CheckRunRepository(db);

  trackerRepo.updateGlobalSettings({ notify_email: 'owner@example.com' });

  const activeTracker = trackerRepo.createTracker({
    name: '旭集',
    booking_url: 'https://tw.eztable.com/channel/3378',
    booking_mode: 'notify_only',
  });
  trackerRepo.syncBranches(activeTracker.id, ['旭集 - 台北信義店']);
  trackerRepo.setBranchSelected(activeTracker.id, '旭集 - 台北信義店', true);
  trackerRepo.updateSettings(activeTracker.id, { meal_periods: ['afternoon_tea'], party_size: 2 });
  trackerRepo.toggleDate(activeTracker.id, '2099-12-17');
  trackerRepo.setTrackerActive(activeTracker.id, true);

  const pausedTracker = trackerRepo.createTracker({
    name: '島語',
    booking_url: 'https://inline.app/booking/-NeqTSgDQOAYi30lg4a7:inline-live-3',
    booking_mode: 'notify_only',
  });
  trackerRepo.syncBranches(pausedTracker.id, ['台北漢來店']);
  trackerRepo.setBranchSelected(pausedTracker.id, '台北漢來店', true);
  trackerRepo.updateSettings(pausedTracker.id, { meal_periods: ['dinner'], party_size: 2 });
  trackerRepo.toggleDate(pausedTracker.id, '2099-12-17');
  // 保持 is_active = false

  const mockAdapter: BookingPlatformAdapter = {
    async detectBranches() {
      return [];
    },
    async checkAvailability() {
      return { available: true, slots: ['14:30'] };
    },
  };

  let failFirstSend = true;
  const sentEmails: Array<{ to: string; subject: string; text: string }> = [];
  const fakeTransporter = {
    async sendMail(mail: { to: string; subject: string; text: string }) {
      if (failFirstSend) {
        failFirstSend = false;
        throw new Error('SMTP temporary error');
      }
      sentEmails.push(mail);
      return { messageId: 'ok' };
    },
  } as unknown as Transporter;

  const checkEngine = new CheckEngine(trackerRepo, checkRunRepo, {
    adapterResolver: () => mockAdapter,
  });
  const notifier = new EmailNotifier(fakeTransporter);
  const scheduler = new MonitoringScheduler(trackerRepo, checkRunRepo, checkEngine, notifier);

  // 第一輪：寄信失敗 -> 不應標記 notified_at，且只執行 activeTracker（跳過 pausedTracker）
  const r1 = await scheduler.runActiveCycle();
  assert.equal(r1.length, 1);
  assert.equal(r1[0].trackerId, activeTracker.id);
  assert.equal(sentEmails.length, 0);
  assert.equal(checkRunRepo.listUnnotifiedSlots(activeTracker.id).length, 1);

  // 第二輪：重試寄信成功 -> 收到 1 封 email，且標記 notified_at
  await scheduler.runActiveCycle();
  assert.equal(sentEmails.length, 1);
  assert.match(sentEmails[0].subject, /旭集/);
  assert.match(sentEmails[0].text, /14:30/);
  assert.equal(checkRunRepo.listUnnotifiedSlots(activeTracker.id).length, 0);

  // 第三輪：同一空位不應寄第二封 email
  await scheduler.runActiveCycle();
  assert.equal(sentEmails.length, 1);

  db.close();
});
