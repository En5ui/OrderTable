import type { Page } from 'playwright';
import { inspectPageGuards, launchPersistentBrowser, randomDelay } from '../adapters/browser';
import { EztableAdapter } from '../adapters/eztable';
import type { TrackerRepository } from '../db/trackerRepo';
import type { FoundSlot, GlobalSettings, Tracker } from '../shared/types';

export interface BookingAssistResult {
  action: 'skipped' | 'opened_for_handover' | 'auto_submitted' | 'failed';
  message: string;
}

const PAYMENT_KEYWORDS = [
  '信用卡',
  '卡號',
  '刷卡',
  '付款',
  '預付',
  '訂金',
  '支付',
  'tappay',
  'card number',
  'cvv',
  'checkout',
  'credit card',
];

const SUBMIT_BUTTON_TEXTS = ['確認訂位', '完成訂位', '送出訂位', '立即訂位', '確認預約'];

async function detectRequiresPaymentOrLogin(page: Page): Promise<{
  requiresPayment: boolean;
  requiresLoginOrVerification: boolean;
  reason?: string;
}> {
  const guard = await inspectPageGuards(page);
  if (guard.blocked || guard.manualRequired) {
    return {
      requiresPayment: false,
      requiresLoginOrVerification: true,
      reason: guard.reason || '頁面需要人工驗證',
    };
  }

  const bodyText = await page
    .evaluate(() => (document.body?.innerText || '').slice(0, 5000))
    .catch(() => '');
  const lower = bodyText.toLowerCase();

  for (const kw of PAYMENT_KEYWORDS) {
    if (lower.includes(kw)) {
      return {
        requiresPayment: true,
        requiresLoginOrVerification: false,
        reason: `偵測到付款／訂金／綁卡項目（${kw}），自動停在付款前交由你確認`,
      };
    }
  }

  if (bodyText.includes('請先登入') || bodyText.includes('會員登入')) {
    return {
      requiresPayment: false,
      requiresLoginOrVerification: true,
      reason: '偵測到需要登入會員，已保留視窗交由你登入完成',
    };
  }

  return { requiresPayment: false, requiresLoginOrVerification: false };
}

async function prefillContactForm(page: Page, settings: GlobalSettings): Promise<boolean> {
  let filledAny = false;

  if (settings.booking_contact_name) {
    const nameInput = page
      .locator(
        'input[name*="name" i], input[id*="name" i], input[placeholder*="姓名"], input[autocomplete="name"]'
      )
      .first();
    if ((await nameInput.count()) > 0 && (await nameInput.isVisible().catch(() => false))) {
      await nameInput.fill(settings.booking_contact_name).catch(() => {});
      filledAny = true;
    }
  }

  if (settings.booking_contact_phone) {
    const phoneInput = page
      .locator(
        'input[type="tel"], input[name*="phone" i], input[name*="mobile" i], input[placeholder*="手機"], input[placeholder*="電話"]'
      )
      .first();
    if ((await phoneInput.count()) > 0 && (await phoneInput.isVisible().catch(() => false))) {
      await phoneInput.fill(settings.booking_contact_phone).catch(() => {});
      filledAny = true;
    }
  }

  if (settings.booking_contact_email) {
    const emailInput = page
      .locator(
        'input[type="email"], input[name*="email" i], input[placeholder*="Email" i], input[placeholder*="信箱"]'
      )
      .first();
    if ((await emailInput.count()) > 0 && (await emailInput.isVisible().catch(() => false))) {
      await emailInput.fill(settings.booking_contact_email).catch(() => {});
      filledAny = true;
    }
  }

  return filledAny;
}

/**
 * 階段六：桌面程式輔助下訂（情況 A 半自動開窗預填 / 情況 B 免訂金免驗證第一時間自動送出）
 * - 絕不自動付款或自動綁卡；只要偵測到訂金／信用卡／簡訊驗證／CAPTCHA／登入，
 *   一律停在最後一步並保留可見 Chrome 視窗讓使用者 5 秒接手。
 */
export class BookingAssistant {
  private readonly eztableAdapter = new EztableAdapter();

  constructor(private readonly trackerRepo: TrackerRepository) {}

  async handleFoundSlot(
    tracker: Tracker,
    slot: FoundSlot,
    settings: GlobalSettings
  ): Promise<BookingAssistResult> {
    if (tracker.booking_mode === 'notify_only') {
      return { action: 'skipped', message: '此追蹤器設為僅通知，不自動開窗' };
    }

    try {
      let targetUrl = tracker.booking_url;
      if (tracker.platform === 'eztable') {
        const branchUrl = await this.eztableAdapter.resolveBranchUrl(
          tracker.booking_url,
          slot.branch_name
        );
        targetUrl = `${branchUrl}?date=${encodeURIComponent(slot.date)}&people=${encodeURIComponent(
          String(slot.party_size)
        )}`;
      }

      // 開啟可見 Chrome 視窗（沿用本機 browser-profile 登入狀態），不自動關閉以便使用者接手
      const context = await launchPersistentBrowser({ headless: false });
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await randomDelay(1200, 2000);

      // 若為 inline 多店頁，先點選對應分店
      if (tracker.platform === 'inline') {
        const branchLink = page
          .locator('a[href*="/booking/"]')
          .filter({ hasText: slot.branch_name })
          .first();
        if ((await branchLink.count()) > 0) {
          await branchLink.click().catch(() => {});
          await page.waitForLoadState('domcontentloaded').catch(() => {});
          await randomDelay(1000, 1800);
        }
      }

      // 嘗試點擊目標時段按鈕（例如 14:30）
      const slotBtn = page
        .locator('button')
        .filter({ hasText: new RegExp(`^\\s*${slot.slot_time}\\s*$`) })
        .first();
      if ((await slotBtn.count()) > 0) {
        await slotBtn.click().catch(() => {});
        await randomDelay(1000, 1800);
      }

      // 預填使用者保存在本機的聯絡資料
      await prefillContactForm(page, settings);

      // 安全檢查：是否有付款／訂金／綁卡／登入／簡訊驗證／CAPTCHA
      const safety = await detectRequiresPaymentOrLogin(page);

      if (
        tracker.booking_mode === 'auto_if_no_deposit' &&
        !safety.requiresPayment &&
        !safety.requiresLoginOrVerification &&
        settings.booking_contact_name.trim() &&
        settings.booking_contact_phone.trim()
      ) {
        // 尋找明確的送出訂位按鈕
        for (const label of SUBMIT_BUTTON_TEXTS) {
          const submitBtn = page.locator('button').filter({ hasText: label }).first();
          if ((await submitBtn.count()) > 0 && (await submitBtn.isVisible().catch(() => false))) {
            await submitBtn.click();
            await randomDelay(1500, 2500);
            // 自動暫停該追蹤器，避免下一輪重複訂位
            this.trackerRepo.setTrackerActive(tracker.id, false);
            return {
              action: 'auto_submitted',
              message: `已免訂金自動送出 ${slot.branch_name} ${slot.date} ${slot.slot_time}（已自動暫停此追蹤器避免重複下訂，Chrome 視窗保留供確認）`,
            };
          }
        }
      }

      const reason =
        safety.reason ||
        (tracker.booking_mode === 'auto_if_no_deposit' &&
        (!settings.booking_contact_name.trim() || !settings.booking_contact_phone.trim())
          ? '尚未在全域設定填寫姓名與手機，已改為半自動開窗等待你接手'
          : '已幫你開啟 Chrome 視窗並預填資料，請切至視窗完成最後確認');

      return {
        action: 'opened_for_handover',
        message: reason,
      };
    } catch (err) {
      return {
        action: 'failed',
        message: `輔助開窗失敗：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
