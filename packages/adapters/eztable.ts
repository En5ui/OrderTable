import type { MealPeriod } from '../shared/types';
import { inspectPageGuards, randomDelay, withBrowserPage } from './browser';
import type {
  BookingPlatformAdapter,
  CheckAvailabilityInput,
  CheckAvailabilityResult,
} from './types';

/**
 * EZTABLE 頁面選擇器與文字比對設定集中區（網站改版時只需調整此區）
 */
export const EZTABLE_CONFIG = {
  channelBranchLinkSelector: 'a[href^="/restaurant/"]',
  singleRestaurantTitleSelector: 'h1, [data-testid="restaurant-name"]',
  ignoredLinkTextKeywords: ['評論', '立即訂位', '查看更多', '菜單', '價位', '分店資訊'],
  mealPeriodTimeRanges: {
    lunch: { start: '11:00', end: '14:29', keywords: ['午餐', '中餐', 'Lunch'] },
    afternoon_tea: { start: '14:30', end: '16:59', keywords: ['下午茶', '下午餐', 'Afternoon'] },
    dinner: { start: '17:00', end: '22:30', keywords: ['晚餐', 'Dinner'] },
  } as Record<MealPeriod, { start: string; end: string; keywords: string[] }>,
  fullKeywords: ['已滿', '候補', '額滿', '無可訂時段', '暫無空位'],
};

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function filterEztableSlots(slots: string[], mealPeriod: MealPeriod): string[] {
  const range = EZTABLE_CONFIG.mealPeriodTimeRanges[mealPeriod];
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

export class EztableAdapter implements BookingPlatformAdapter {
  private readonly branchUrlCache = new Map<string, Map<string, string>>();

  async detectBranches(bookingUrl: string): Promise<string[]> {
    const map = await this.fetchBranchMap(bookingUrl);
    return Array.from(map.keys());
  }

  async resolveBranchUrl(bookingUrl: string, branchName: string): Promise<string> {
    if (/\/restaurant\/\d+/.test(bookingUrl)) {
      return bookingUrl.split('?')[0];
    }

    let cached = this.branchUrlCache.get(bookingUrl);
    if (!cached || !cached.has(branchName)) {
      cached = await this.fetchBranchMap(bookingUrl);
    }

    const exact = cached.get(branchName);
    if (exact) return exact;

    for (const [name, url] of cached.entries()) {
      if (name.includes(branchName) || branchName.includes(name)) {
        return url;
      }
    }

    throw new Error(`在 EZTABLE 頁面找不到分店「${branchName}」的訂位連結`);
  }

  async checkAvailability(input: CheckAvailabilityInput): Promise<CheckAvailabilityResult> {
    const branchUrl = await this.resolveBranchUrl(input.bookingUrl, input.branchName);
    const targetUrl = `${branchUrl}?date=${encodeURIComponent(input.date)}&people=${encodeURIComponent(
      String(input.partySize)
    )}`;

    return withBrowserPage({}, async (page) => {
      const response = await page.goto(targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });

      await randomDelay(1800, 3000);

      const guard = await inspectPageGuards(page, response?.status());
      if (guard.blocked || guard.manualRequired) {
        return {
          available: false,
          slots: [],
          manualRequired: guard.manualRequired,
          error: guard.reason || 'EZTABLE 頁面需要人工處理',
        };
      }

      if (response && response.status() >= 400) {
        return {
          available: false,
          slots: [],
          error: `無法開啟 EZTABLE 分店訂位頁（HTTP ${response.status()}）`,
        };
      }

      // 確認人數下拉選單是否已正確套用，若否再手動選取一次
      const peopleSelect = page.locator('select').first();
      if ((await peopleSelect.count()) > 0) {
        const currentVal = await peopleSelect.inputValue().catch(() => '');
        if (currentVal !== String(input.partySize)) {
          await peopleSelect.selectOption(String(input.partySize)).catch(() => {});
          await randomDelay(1000, 1800);
        }
      }

      const rawSlots = await page.evaluate((fullKeywords) => {
        const found: string[] = [];
        const buttons = Array.from(document.querySelectorAll('button'));
        for (const btn of buttons) {
          if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
          const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
          if (!text) continue;
          if (fullKeywords.some((kw) => text.includes(kw))) continue;
          if (/^\d{1,2}:\d{2}$/.test(text)) {
            found.push(text.padStart(5, '0'));
          }
        }
        return Array.from(new Set(found));
      }, EZTABLE_CONFIG.fullKeywords);

      const matchedSlots = filterEztableSlots(rawSlots, input.mealPeriod);
      return {
        available: matchedSlots.length > 0,
        slots: matchedSlots,
      };
    });
  }

  private async fetchBranchMap(bookingUrl: string): Promise<Map<string, string>> {
    return withBrowserPage({}, async (page) => {
      const response = await page.goto(bookingUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });

      await randomDelay(1500, 2800);

      const guard = await inspectPageGuards(page, response?.status());
      if (guard.blocked || guard.manualRequired) {
        throw new Error(guard.reason || 'EZTABLE 頁面受限，需要人工處理');
      }

      if (response && response.status() >= 400) {
        throw new Error(`無法開啟 EZTABLE 訂位頁（HTTP ${response.status()}）`);
      }

      const entries = await page.evaluate((cfg) => {
        const results: Array<{ name: string; url: string }> = [];
        const seen = new Set<string>();

        const brandTitleEl = document.querySelector('h2.title');
        const brandName = (brandTitleEl?.textContent || '').replace(/\s+/g, ' ').trim();

        const recommendHeading = Array.from(document.querySelectorAll('h2, h3')).find((h) =>
          (h.textContent || '').includes('推薦餐廳')
        );

        const links = Array.from(document.querySelectorAll(cfg.channelBranchLinkSelector));
        for (const el of links) {
          if (
            recommendHeading &&
            Boolean(
              recommendHeading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING
            )
          ) {
            continue;
          }
          const href = el.getAttribute('href') || '';
          const cleanPath = href.split('?')[0];
          if (!/^\/restaurant\/\d+$/.test(cleanPath)) continue;
          const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!text) continue;
          if (cfg.ignoredLinkTextKeywords.some((kw) => text.includes(kw))) continue;
          if (!seen.has(text)) {
            seen.add(text);
            results.push({ name: text, url: new URL(cleanPath, window.location.origin).href });
          }
        }

        if (brandName && results.some((r) => r.name.includes(brandName))) {
          return results.filter((r) => r.name.includes(brandName));
        }

        if (results.length === 0) {
          const titleEl = document.querySelector(cfg.singleRestaurantTitleSelector);
          const titleText = (titleEl?.textContent || '').replace(/\s+/g, ' ').trim();
          if (titleText) {
            results.push({ name: titleText, url: window.location.href.split('?')[0] });
          }
        }

        return results;
      }, EZTABLE_CONFIG);

      if (entries.length === 0) {
        throw new Error('已開啟 EZTABLE 頁面，但未能辨識出分店清單，請確認網址是否為有效的餐廳或品牌頁');
      }

      const map = new Map(entries.map((e) => [e.name, e.url]));
      this.branchUrlCache.set(bookingUrl, map);
      return map;
    });
  }
}
