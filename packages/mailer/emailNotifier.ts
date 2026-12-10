import nodemailer, { type Transporter } from 'nodemailer';
import {
  formatDateWithWeekday,
  type FoundSlot,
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

export function readSmtpConfigFromEnv(): SmtpConfig | null {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  if (!host || !user || !pass) return null;
  return {
    host,
    port: Number.isFinite(port) ? port : 587,
    user,
    pass,
    from: (process.env.SMTP_FROM || user).trim(),
  };
}

export function buildAvailabilityEmail(
  tracker: Tracker,
  slots: FoundSlot[],
  extraNote?: string
): { subject: string; text: string } {
  if (slots.length === 1) {
    const s = slots[0];
    const dateLabel = formatDateWithWeekday(s.date);
    const mealLabel = MEAL_LABELS[s.meal_period];
    const subject = `${tracker.name} ${s.branch_name} ${dateLabel}${mealLabel}有空位`;
    const lines = [
      `${tracker.name} ${s.branch_name}`,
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
    lines.push(
      `- ${s.branch_name}｜${formatDateWithWeekday(s.date)}｜${MEAL_LABELS[s.meal_period]} ${s.slot_time}（${s.party_size} 人）`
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

  async sendSlotsNotification(
    toEmail: string,
    tracker: Tracker,
    slots: FoundSlot[],
    extraNote?: string
  ): Promise<EmailSendResult> {
    const recipient = (toEmail || process.env.NOTIFY_EMAIL || '').trim();
    if (!recipient) {
      return { sent: false, error: '未設定通知 Email 地址（請在全域設定或 .env 填入 NOTIFY_EMAIL）' };
    }
    if (slots.length === 0) {
      return { sent: true };
    }

    let transporter = this.customTransporter;
    let from = 'ordertable@localhost';

    if (!transporter) {
      const smtp = readSmtpConfigFromEnv();
      if (!smtp) {
        return {
          sent: false,
          error: '尚未設定 SMTP 環境變數（SMTP_HOST / SMTP_USER / SMTP_PASS）',
        };
      }
      from = smtp.from || smtp.user;
      transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.port === 465,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
      });
    }

    const { subject, text } = buildAvailabilityEmail(tracker, slots, extraNote);

    try {
      await transporter.sendMail({
        from,
        to: recipient,
        subject,
        text,
      });
      return { sent: true };
    } catch (err) {
      return {
        sent: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
