import type { MealPeriod } from '../shared/types';
import { inspectPageGuards, randomDelay, withBrowserPage } from './browser';
import type {
  BookingPlatformAdapter,
  CheckAvailabilityInput,
  CheckAvailabilityResult,
} from './types';

/**
 * inline 頁面選擇器與文字比對設定集中區（網站改版時只需調整此區）
 */
export const INLINE_CONFIG = {
  branchLinkSelectors: [
    'a[href*="/booking/"]',
    '[data-cy="branch-list"] a',
    '[data-testid*="branch"] a',
    '[class*="branch"] a',
  ],
  branchDropdownSelectors: [
    'select[name*="branch"]',
    'select[id*="branch"]',
    '[data-cy="branch-selector"] option',
  ],
  branchCardTitleSelectors: [
    '[data-cy="branch-name"]',
    '[data-testid*="branch-name"]',
    'a[href*="/booking/"] h2',
    'a[href*="/booking/"] h3',
    'a[href*="/booking/"] [class*="name"]',
    'a[href*="/booking/"] [class*="title"]',
  ],
  singleBranchTitleSelector: 'h1, [data-cy="restaurant-name"], header h2',
  partySizeSelectSelector: '#adult-picker, select[name*="adult"], select[id*="adult"], select[aria-label*="人數"]',
  datePickerTriggerSelector: '#date-picker, [data-cy="date-picker"], button[aria-label*="日期"]',
  timeSlotButtonSelector: 'button[data-cy*="time"], button.time-slot, button[class*="time"], button',
  ignoredTexts: ['立即訂位', '線上訂位', '訂位', '候位', '外帶', '菜單', '登入', 'English', '繁體中文'],
  mealPeriodTimeRanges: {
    lunch: { start: '11:00', end: '14:29', keywords: ['午餐', '中餐', 'Lunch'] },
    afternoon_tea: { start: '14:30', end: '16:59', keywords: ['下午茶', '下午餐', 'Afternoon'] },
    dinner: { start: '17:00', end: '22:30', keywords: ['晚餐', 'Dinner'] },
  } as Record<MealPeriod, { start: string; end: string; keywords: string[] }>,
  fullKeywords: ['已滿', '候補', '額滿', '無可訂位時間', '沒有可預訂'],
};

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function filterSlotsByMealPeriod(slots: string[], mealPeriod: MealPeriod): string[] {
  const range = INLINE_CONFIG.mealPeriodTimeRanges[mealPeriod];
  const startMin = toMinutes(range.start);
  const endMin = toMinutes(range.end);
  return Array.from(
    new Set(
      slots.filter((s) => {
        if (!/^\d{1,2}:\d{2}$/.test(s)) return false;
        const mins = toMinutes(s);
        return mins >= startMin && mins <= endMin;
      })
    )
  ).sort();
}

export class InlineAdapter implements BookingPlatformAdapter {
  async detectBranches(bookingUrl: string): Promise<string[]> {
    return withBrowserPage({}, async (page) => {
      const response = await page.goto(bookingUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });

      await randomDelay(1500, 3000);

      const guard = await inspectPageGuards(page, response?.status());
      if (guard.blocked || guard.manualRequired) {
        throw new Error(
          `${guard.reason || 'inline 頁面要求人工驗證'}（請於本機桌面程式點擊「開啟 inline 視窗」確認後再重試）`
        );
      }

      if (response && response.status() >= 400) {
        throw new Error(`無法開啟 inline 訂位頁（HTTP ${response.status()}）`);
      }

      const branches = await page.evaluate((cfg) => {
        const results: string[] = [];
        const seen = new Set<string>();

        const addCandidate = (raw: string | null | undefined) => {
          const text = (raw || '').replace(/\s+/g, ' ').trim();
          if (!text || text.length < 2 || text.length > 80) return;
          if (cfg.ignoredTexts.includes(text)) return;
          if (!seen.has(text)) {
            seen.add(text);
            results.push(text);
          }
        };

        for (const sel of cfg.branchCardTitleSelectors) {
          document.querySelectorAll(sel).forEach((el) => addCandidate(el.textContent));
        }

        if (results.length === 0) {
          for (const sel of cfg.branchDropdownSelectors) {
            document.querySelectorAll(sel).forEach((el) => {
              if (el.tagName === 'SELECT') {
                Array.from((el as HTMLSelectElement).options).forEach((opt) =>
                  addCandidate(opt.textContent)
                );
              } else {
                addCandidate(el.textContent);
              }
            });
          }
        }

        if (results.length === 0) {
          for (const sel of cfg.branchLinkSelectors) {
            document.querySelectorAll(sel).forEach((el) => {
              const href = el.getAttribute('href') || '';
              const parts = href.split('?')[0].split('/').filter(Boolean);
              if (parts.length >= 3 && parts[0] === 'booking') {
                const firstLine = (el.textContent || '')
                  .split('\n')
                  .map((s) => s.trim())
                  .find((s) => s.length >= 2 && !cfg.ignoredTexts.includes(s));
                addCandidate(firstLine);
              }
            });
          }
        }

        if (results.length === 0) {
          const titleEl = document.querySelector(cfg.singleBranchTitleSelector);
          addCandidate(titleEl?.textContent);
        }

        return results;
      }, INLINE_CONFIG);

      if (branches.length === 0) {
        throw new Error('已開啟 inline 頁面，但未能辨識出分店清單，請確認網址是否正確');
      }

      return branches;
    });
  }

  async checkAvailability(input: CheckAvailabilityInput): Promise<CheckAvailabilityResult> {
    return withBrowserPage({}, async (page) => {
      const response = await page.goto(input.bookingUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });

      await randomDelay(1200, 2400);

      const guard = await inspectPageGuards(page, response?.status());
      if (guard.blocked || guard.manualRequired) {
        return {
          available: false,
          slots: [],
          manualRequired: guard.manualRequired,
          error: guard.reason || 'inline 頁面需要人工確認',
        };
      }

      // 若目前頁面為多店清單，點擊對應分店進入該分店訂位頁
      const branchLink = page
        .locator('a[href*="/booking/"]')
        .filter({ hasText: input.branchName })
        .first();
      if ((await branchLink.count()) > 0) {
        await branchLink.click();
        await page.waitForLoadState('domcontentloaded');
        await randomDelay(1500, 2600);
      }

      // 選擇人數
      const partySelect = page.locator(INLINE_CONFIG.partySizeSelectSelector).first();
      if ((await partySelect.count()) > 0) {
        await partySelect.selectOption(String(input.partySize)).catch(async () => {
          await partySelect.selectOption({ label: `${input.partySize}位大人` }).catch(() => {});
        });
        await randomDelay(1000, 1800);
      }

      // 選擇日期（嘗試點擊日曆元件或 data-date 屬性）
      const dateTrigger = page.locator(INLINE_CONFIG.datePickerTriggerSelector).first();
      if ((await dateTrigger.count()) > 0) {
        await dateTrigger.click().catch(() => {});
        await randomDelay(800, 1400);
      }

      const dayCell = page
        .locator(`[data-date="${input.date}"], [data-cy="bt-cal-day"][data-date="${input.date}"]`)
        .first();
      if ((await dayCell.count()) > 0) {
        await dayCell.click();
        await randomDelay(1200, 2200);
      }

      // 讀取頁面上所有非停用的時段按鈕
      const allSlots = await page.evaluate((fullKeywords) => {
        const found: string[] = [];
        const buttons = Array.from(document.querySelectorAll('button'));
        for (const btn of buttons) {
          if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
          const cls = (btn.className || '').toLowerCase();
          if (cls.includes('disabled') || cls.includes('full')) continue;
          const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
          if (fullKeywords.some((kw) => text.includes(kw))) continue;
          const match = text.match(/\b(\d{1,2}:\d{2})\b/);
          if (match) {
            found.push(match[1].padStart(5, '0'));
          }
        }
        return Array.from(new Set(found));
      }, INLINE_CONFIG.fullKeywords);

      const matchedSlots = filterSlotsByMealPeriod(allSlots, input.mealPeriod);
      return {
        available: matchedSlots.length > 0,
        slots: matchedSlots,
      };
    });
  }
}
