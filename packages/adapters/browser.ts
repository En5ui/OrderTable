import fs from 'node:fs';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright';

export interface BrowserSessionOptions {
  headless?: boolean;
  profileDir?: string;
  timeoutMs?: number;
}

export interface InteractiveBrowserHandle {
  context: BrowserContext;
  page: Page;
}

const DEFAULT_TIMEOUT_MS = 60_000;

export function resolveProfileDir(customDir?: string): string {
  const dir = path.resolve(
    customDir || process.env.BROWSER_PROFILE_DIR || './data/browser-profile'
  );
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function randomDelay(minMs = 1000, maxMs = 3000): Promise<void> {
  const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 啟動帶有本機登入設定檔的 Chromium/Chrome（Persistent Context）。
 * 優先嘗試本機已安裝的 Chrome / Edge，若無則使用 Playwright 內建 Chromium，
 * 讓 Windows 使用者即使未額外下載 Chromium 也能直接使用。
 */
export async function launchPersistentBrowser(
  options: BrowserSessionOptions = {}
): Promise<BrowserContext> {
  const headless =
    options.headless !== undefined ? options.headless : process.env.HEADLESS !== 'false';
  const profileDir = resolveProfileDir(options.profileDir);

  const baseLaunchOpts = {
    headless,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    viewport: { width: 1280, height: 860 },
    args: ['--disable-blink-features=AutomationControlled'],
  };

  const candidates: Array<{ channel?: 'chrome' | 'msedge' }> = [
    {},
    { channel: 'chrome' },
    { channel: 'msedge' },
  ];

  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const context = await chromium.launchPersistentContext(profileDir, {
        ...baseLaunchOpts,
        ...candidate,
      });
      context.setDefaultTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      return context;
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `無法啟動瀏覽器（請確認已安裝 Chrome/Edge 或執行 npx playwright install chromium）：${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`
  );
}

export async function withBrowserPage<T>(
  options: BrowserSessionOptions,
  fn: (page: Page, context: BrowserContext) => Promise<T>
): Promise<T> {
  const context = await launchPersistentBrowser(options);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    return await fn(page, context);
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * 開啟可見瀏覽器視窗供使用者本機登入（EZTABLE / inline），
 * 登入後的 Cookie 會保存在 profileDir，後續檢查與輔助下訂會自動沿用。
 */
export async function openLoginWindow(
  targetUrl: string,
  profileDir?: string
): Promise<InteractiveBrowserHandle> {
  const context = await launchPersistentBrowser({
    headless: false,
    profileDir,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  return { context, page };
}

export interface PageGuardCheck {
  blocked: boolean;
  manualRequired: boolean;
  reason?: string;
}

/**
 * 依規格偵測 429 / 封鎖 / CAPTCHA / 登入或簡訊驗證，遇到時停止檢查並回報，不嘗試破解。
 */
export async function inspectPageGuards(
  page: Page,
  httpStatus?: number | null
): Promise<PageGuardCheck> {
  if (httpStatus === 429) {
    return {
      blocked: true,
      manualRequired: false,
      reason: '平台回應 HTTP 429（請求過於頻繁），本輪停止該平台後續查詢',
    };
  }
  if (httpStatus === 403) {
    return {
      blocked: true,
      manualRequired: true,
      reason: '平台回應 HTTP 403（存取受限或反機器人阻擋），需要人工確認',
    };
  }

  const bodyText = await page
    .evaluate(() => (document.body?.innerText || '').slice(0, 3000))
    .catch(() => '');
  const lower = bodyText.toLowerCase();

  if (
    lower.includes('verify you are human') ||
    lower.includes('access to this page has been denied') ||
    lower.includes('cloudflare') ||
    lower.includes('recaptcha') ||
    lower.includes('turnstile') ||
    bodyText.includes('按壓不放以確認您是人類') ||
    bodyText.includes('請完成驗證') ||
    bodyText.includes('我不是機器人')
  ) {
    return {
      blocked: true,
      manualRequired: true,
      reason: '訂位頁面出現驗證碼（CAPTCHA），需要人工處理',
    };
  }

  if (bodyText.includes('簡訊驗證') || bodyText.includes('手機驗證碼')) {
    return {
      blocked: false,
      manualRequired: true,
      reason: '訂位頁面要求手機簡訊驗證，需要人工處理',
    };
  }

  return { blocked: false, manualRequired: false };
}
