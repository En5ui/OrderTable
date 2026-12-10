import React, { useEffect, useState } from 'react';
import type { ContactGender, GlobalSettings } from '../../packages/shared/types';

interface GlobalSettingsPanelProps {
  settings: GlobalSettings;
  onSave: (partial: Partial<GlobalSettings>) => Promise<void>;
  onOpenLoginWindow: (targetUrl: string) => Promise<void>;
}

export function GlobalSettingsPanel({
  settings,
  onSave,
  onOpenLoginWindow,
}: GlobalSettingsPanelProps) {
  const [open, setOpen] = useState(false);
  const [notifyEmail, setNotifyEmail] = useState(settings.notify_email);
  const [interval, setIntervalVal] = useState(settings.check_interval_minutes);
  const [contactName, setContactName] = useState(settings.booking_contact_name);
  const [contactGender, setContactGender] = useState<ContactGender>(
    settings.booking_contact_gender
  );
  const [contactPhone, setContactPhone] = useState(settings.booking_contact_phone);
  const [contactEmail, setContactEmail] = useState(settings.booking_contact_email);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setNotifyEmail(settings.notify_email);
    setIntervalVal(settings.check_interval_minutes);
    setContactName(settings.booking_contact_name);
    setContactGender(settings.booking_contact_gender);
    setContactPhone(settings.booking_contact_phone);
    setContactEmail(settings.booking_contact_email);
  }, [settings]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      await onSave({
        notify_email: notifyEmail,
        check_interval_minutes: interval,
        booking_contact_name: contactName,
        booking_contact_gender: contactGender,
        booking_contact_phone: contactPhone,
        booking_contact_email: contactEmail,
      });
      setSavedMsg('全域設定已儲存至本機資料庫');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card global-settings-card">
      <div className="settings-toggle-header">
        <div>
          <h2>全域設定與本機訂位資料</h2>
          <p className="muted-text">
            通知信箱：{settings.notify_email || '未設定'} ｜ 檢查間隔：每{' '}
            {settings.check_interval_minutes} 分鐘 ｜ 訂位人：
            {settings.booking_contact_name || '未填寫'}
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setOpen((v) => !v)}>
          {open ? '收合設定' : '展開設定'}
        </button>
      </div>

      {open && (
        <form className="settings-form" onSubmit={handleSubmit}>
          <div className="settings-group">
            <h3>通知與排程</h3>
            <div className="settings-grid-2">
              <div className="field">
                <label htmlFor="global-notify-email">通知 Email 地址</label>
                <input
                  id="global-notify-email"
                  type="email"
                  placeholder="you@example.com"
                  value={notifyEmail}
                  onChange={(e) => setNotifyEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="global-interval">定時檢查間隔（分鐘，預設 60）</label>
                <input
                  id="global-interval"
                  type="number"
                  min={5}
                  max={1440}
                  value={interval}
                  onChange={(e) => setIntervalVal(Number(e.target.value))}
                />
              </div>
            </div>
            <p className="hint-text">
              SMTP 寄信帳密請設定於本機 <code>.env</code> 檔案（不寫入程式碼與版本控制）。
            </p>
          </div>

          <div className="settings-group">
            <h3>本機訂位人資料（供自動送出與開窗預填使用）</h3>
            <p className="hint-text">
              此區資料<strong>只儲存於你本機電腦的 SQLite 資料庫</strong>，不會上傳至任何伺服器。
            </p>
            <div className="action-bar-left" style={{ marginBottom: '12px' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void onOpenLoginWindow('https://tw.eztable.com/')}
              >
                開啟 EZTABLE 登入視窗（記住登入狀態）
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void onOpenLoginWindow('https://inline.app/')}
              >
                開啟 inline 瀏覽器視窗（本機驗證／登入）
              </button>
            </div>
            <div className="settings-grid-4">
              <div className="field">
                <label htmlFor="contact-name">姓名</label>
                <input
                  id="contact-name"
                  type="text"
                  placeholder="王小明"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="contact-gender">稱謂</label>
                <select
                  id="contact-gender"
                  value={contactGender}
                  onChange={(e) => setContactGender(e.target.value as ContactGender)}
                >
                  <option value="male">先生</option>
                  <option value="female">小姐</option>
                  <option value="other">其他</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="contact-phone">手機號碼</label>
                <input
                  id="contact-phone"
                  type="tel"
                  placeholder="0912345678"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="contact-email">訂位確認 Email</label>
                <input
                  id="contact-email"
                  type="email"
                  placeholder="you@example.com"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="settings-footer">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? '儲存中...' : '儲存全域設定'}
            </button>
            {savedMsg && <span className="success-inline">{savedMsg}</span>}
          </div>
        </form>
      )}
    </section>
  );
}
