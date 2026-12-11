import nodemailer, { type Transporter } from 'nodemailer';
import {
  formatDateWithWeekday,
  getTaipeiNowIso,
  type FoundSlot,
  type GlobalSettings,
  type MealPeriod,
  type Tracker,
} from '../shared/types';

export interface EmailSendResult {
  sent: boolean;
  error?: string;
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from?: string;
}

const MEAL_LABELS: Record<MealPeriod, string> = {
  lunch: '午餐',
  afternoon_tea: '下午茶',
  dinner: '晚餐',
};

export function resolveSmtpConfig(settings?: Partial<GlobalSettings>): SmtpConfig | null {
  const host = (settings?.smtp_host || process.env.SMTP_HOST || '').trim();
  const user = (settings?.smtp_user || process.env.SMTP_USER || '').trim();
  const pass = (settings?.smtp_pass || process.env.SMTP_PASS || '').replace(/\s+/g, '').trim();
  const port = Number(settings?.smtp_port || process.env.SMTP_PORT || 587);
  if (!host || !user || !pass) return null;
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    user,
    pass,
    from: (process.env.SMTP_FROM || user).trim(),
  };
}

function formatFriendlySmtpError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('535') || raw.toLowerCase().includes('username and password not accepted')) {
    return 'SMTP 驗證失敗（535）：若使用 Gmail，請確認「SMTP 密碼」填的是 Google 16 碼應用程式密碼，而非一般登入密碼。';
  }
  return raw;
}

export function buildAvailabilityEmail(
  tracker: Tracker,
  slots: FoundSlot[],
  extraNote?: string
): { subject: string; text: string } {
  const formatTarget = (branchName: string) =>
    branchName && branchName !== tracker.name ? `${tracker.name} ${branchName}` : tracker.name;

  if (slots.length === 1) {
    const s = slots[0];
    const dateLabel = formatDateWithWeekday(s.date);
    const mealLabel = MEAL_LABELS[s.meal_period];
    const targetLabel = formatTarget(s.branch_name);
    const subject = `${targetLabel} ${dateLabel}${mealLabel}有空位`;
    const lines = [
      targetLabel,
      `日期：${dateLabel}`,
      `餐期：${mealLabel}`,
      `時段：${s.slot_time}`,
      `人數：${s.party_size} 人`,
      `訂位頁：${tracker.booking_url}`,
    ];
    if (extraNote) {
      lines.push('', `處理狀態：${extraNote}`);
    }
    return { subject, text: lines.join('\n') };
  }

  const subject = `${tracker.name} 找到 ${slots.length} 個新空位`;
  const lines: string[] = [`${tracker.name} 本輪發現以下新空位：`, ''];
  for (const s of slots) {
    const branchPrefix = s.branch_name && s.branch_name !== tracker.name ? `${s.branch_name}｜` : '';
    lines.push(
      `- ${branchPrefix}${formatDateWithWeekday(s.date)}｜${MEAL_LABELS[s.meal_period]} ${s.slot_time}（${s.party_size} 人）`
    );
  }
  lines.push('', `訂位頁：${tracker.booking_url}`);
  if (extraNote) {
    lines.push('', `處理狀態：${extraNote}`);
  }
  return { subject, text: lines.join('\n') };
}

export class EmailNotifier {
  private readonly customTransporter?: Transporter;

  constructor(customTransporter?: Transporter) {
    this.customTransporter = customTransporter;
  }

  private getTransport(
    settings?: Partial<GlobalSettings>
  ): { transporter: Transporter; from: string } | { error: string } {
    if (this.customTransporter) {
      return { transporter: this.customTransporter, from: 'ordertable@localhost' };
    }

    const smtp = resolveSmtpConfig(settings);
    if (!smtp) {
      return {
        error: '尚未填寫完整的 SMTP 寄信設定（請於全域設定填入 SMTP 主機、帳號與應用程式密碼）',
      };
    }

    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.port === 465,
      auth: {
        user: smtp.user,
        pass: smtp.pass,
      },
    });
    return { transporter, from: smtp.from || smtp.user };
  }

  async sendTestEmail(settings: Partial<GlobalSettings>): Promise<EmailSendResult> {
    const recipient = (settings.notify_email || settings.smtp_user || process.env.NOTIFY_EMAIL || '').trim();
    if (!recipient) {
      return { sent: false, error: '請先填入「通知 Email 地址」' };
    }

    const transportRes = this.getTransport(settings);
    if ('error' in transportRes) {
      return { sent: false, error: transportRes.error };
    }

    try {
      await transportRes.transporter.sendMail({
        from: transportRes.from,
        to: recipient,
        subject: 'OrderTable 餐廳訂位追蹤 — 測試通知信',
        text: [
          '您好！這是 OrderTable 寄出的測試通知信。',
          '',
          `寄出時間：${getTaipeiNowIso()}`,
          '收到這封信代表您的 Email 通知設定已成功生效，未來監控到空位時將第一時間寄信通知您！',
        ].join('\n'),
      });
      return { sent: true };
    } catch (err) {
      return { sent: false, error: formatFriendlySmtpError(err) };
    }
  }

  async sendSlotsNotification(
    toEmail: string,
    tracker: Tracker,
    slots: FoundSlot[],
    extraNote?: string,
    settings?: Partial<GlobalSettings>
  ): Promise<EmailSendResult> {
    const recipient = (toEmail || process.env.NOTIFY_EMAIL || '').trim();
    if (!recipient) {
      return { sent: false, error: '未設定通知 Email 地址（請於全域設定填入通知 Email）' };
    }
    if (slots.length === 0) {
      return { sent: true };
    }

    const transportRes = this.getTransport(settings);
    if ('error' in transportRes) {
      return { sent: false, error: transportRes.error };
    }

    const { subject, text } = buildAvailabilityEmail(tracker, slots, extraNote);

    try {
      await transportRes.transporter.sendMail({
        from: transportRes.from,
        to: recipient,
        subject,
        text,
      });
      return { sent: true };
    } catch (err) {
      return {
        sent: false,
        error: formatFriendlySmtpError(err),
      };
    }
  }
}
