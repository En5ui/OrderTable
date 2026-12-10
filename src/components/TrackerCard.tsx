import React, { useEffect, useState } from 'react';
import type {
  BookingMode,
  BookingPlatform,
  MealPeriod,
  SyncBranchesResult,
  Tracker,
} from '../../packages/shared/types';
import { MultiDateCalendar } from './MultiDateCalendar';

import type { CheckTrackerSummary } from '../../packages/checker/checkEngine';

interface TrackerCardProps {
  tracker: Tracker;
  onUpdateTracker: (
    id: number,
    input: {
      name?: string;
      booking_url?: string;
      platform?: BookingPlatform;
      email_notify?: boolean;
      booking_mode?: BookingMode;
    }
  ) => Promise<void>;
  onToggleActive: (tracker: Tracker) => Promise<void>;
  onDelete: (tracker: Tracker) => Promise<void>;
  onDetectBranches: (id: number) => Promise<SyncBranchesResult>;
  onCheckNow: (id: number) => Promise<CheckTrackerSummary>;
  onSetBranchSelected: (id: number, branchName: string, isSelected: boolean) => Promise<void>;
  onAddBranch: (id: number, branchName: string) => Promise<void>;
  onOpenExternal: (url: string) => Promise<void>;
  onToggleDate: (id: number, dateStr: string) => Promise<void>;
  onClearAllDates: (id: number) => Promise<void>;
  onUpdateSettings: (
    id: number,
    input: { meal_periods?: MealPeriod[]; party_size?: number }
  ) => Promise<void>;
}

const PLATFORM_LABELS: Record<BookingPlatform, string> = {
  inline: 'inline',
  eztable: 'EZTABLE',
  unknown: '未辨識平台',
};

const MEAL_OPTIONS: Array<{ value: MealPeriod; label: string }> = [
  { value: 'lunch', label: '午餐' },
  { value: 'afternoon_tea', label: '下午茶' },
  { value: 'dinner', label: '晚餐' },
];

const BOOKING_MODE_LABELS: Record<BookingMode, string> = {
  auto_if_no_deposit: '半自動＋免訂金自動送出（EZTABLE 推薦）',
  assisted: '純半自動開窗預填（停在確認前）',
  manual_reminder: '一般 Chrome 定時提醒（inline 推薦，不被擋）',
  notify_only: '僅發通知（不自動開窗）',
};

export function TrackerCard({
  tracker,
  onUpdateTracker,
  onToggleActive,
  onDelete,
  onDetectBranches,
  onCheckNow,
  onSetBranchSelected,
  onAddBranch,
  onOpenExternal,
  onToggleDate,
  onClearAllDates,
  onUpdateSettings,
}: TrackerCardProps) {
  const [urlInput, setUrlInput] = useState(tracker.booking_url);
  const [nameInput, setNameInput] = useState(tracker.name);
  const [platformInput, setPlatformInput] = useState<BookingPlatform>(tracker.platform);
  const [manualBranchName, setManualBranchName] = useState('');
  const [detectStatus, setDetectStatus] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkSummaryMsg, setCheckSummaryMsg] = useState<string | null>(null);

  useEffect(() => {
    setUrlInput(tracker.booking_url);
    setNameInput(tracker.name);
    setPlatformInput(tracker.platform);
  }, [tracker.booking_url, tracker.name, tracker.platform]);

  const selectedBranchesCount = tracker.branches.filter((b) => b.is_selected).length;
  const selectedMealsCount = tracker.settings.meal_periods.length;

  let disableActivateReason: string | null = null;
  if (!tracker.is_active) {
    if (selectedBranchesCount === 0) {
      disableActivateReason = '請先辨識或手動新增並至少勾選一家分店';
    } else if (selectedMealsCount === 0) {
      disableActivateReason = '請至少勾選一個餐期';
    }
  }

  async function handleSaveBasicInfo() {
    setSavingUrl(true);
    try {
      await onUpdateTracker(tracker.id, {
        name: nameInput,
        booking_url: urlInput,
        platform: platformInput,
      });
      if (tracker.booking_mode !== 'manual_reminder') {
        await handleDetectBranchesClick();
      }
    } finally {
      setSavingUrl(false);
    }
  }

  async function handleDetectBranchesClick() {
    setDetecting(true);
    setDetectStatus('正在開啟訂位頁辨識分店...');
    try {
      const result = await onDetectBranches(tracker.id);
      const removedMsg =
        result.removedBranches.length > 0
          ? `；已移除不存在分店：${result.removedBranches.join('、')}`
          : '';
      setDetectStatus(`辨識成功（共 ${result.tracker.branches.length} 家分店${removedMsg}）`);
    } catch (err) {
      setDetectStatus(`辨識失敗：${err instanceof Error ? err.message : '未知錯誤'}`);
    } finally {
      setDetecting(false);
    }
  }

  async function handleAddManualBranchClick() {
    const trimmed = manualBranchName.trim();
    if (!trimmed) return;
    await onAddBranch(tracker.id, trimmed);
    setManualBranchName('');
  }

  async function handleCheckNowClick() {
    setChecking(true);
    setCheckSummaryMsg('正在執行檢查...');
    try {
      const summary = await onCheckNow(tracker.id);
      if (summary.skippedReason) {
        setCheckSummaryMsg(`已跳過：${summary.skippedReason}`);
      } else if (summary.manualReminderTriggered) {
        setCheckSummaryMsg('已送出桌面提醒，並可點「用一般瀏覽器開啟」直接查看訂位頁！');
        await onOpenExternal(tracker.booking_url);
      } else {
        setCheckSummaryMsg(
          `檢查完成：共 ${summary.checkedCount}/${summary.totalCombinations} 組，找到 ${summary.availableCount} 組有空位，失敗 ${summary.errorCount} 組`
        );
      }
    } catch (err) {
      setCheckSummaryMsg(`檢查失敗：${err instanceof Error ? err.message : '未知錯誤'}`);
    } finally {
      setChecking(false);
    }
  }

  function handleMealToggle(period: MealPeriod) {
    const current = new Set(tracker.settings.meal_periods);
    if (current.has(period)) {
      current.delete(period);
    } else {
      current.add(period);
    }
    void onUpdateSettings(tracker.id, { meal_periods: Array.from(current) });
  }

  function handlePartySizeChange(val: string) {
    const num = Math.max(1, Math.floor(Number(val) || 1));
    void onUpdateSettings(tracker.id, { party_size: num });
  }

  return (
    <article className="card tracker-card">
      {/* 標題列 */}
      <div className="tracker-header">
        <div className="tracker-title-group">
          <h3 className="tracker-title">{tracker.name}</h3>
          <span className={`badge badge-${tracker.platform}`}>
            {PLATFORM_LABELS[tracker.platform]}
          </span>
          <span className={`badge ${tracker.is_active ? 'badge-active' : 'badge-paused'}`}>
            {tracker.is_active ? '監控中' : '已暫停'}
          </span>
        </div>

        <div className="tracker-actions">
          <button
            type="button"
            className={`btn btn-sm ${tracker.is_active ? '' : 'btn-primary'}`}
            disabled={Boolean(disableActivateReason)}
            title={disableActivateReason ?? undefined}
            onClick={() => void onToggleActive(tracker)}
          >
            {tracker.is_active ? '暫停監控' : '恢復監控'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={() => void onDelete(tracker)}
          >
            刪除
          </button>
        </div>
      </div>

      {disableActivateReason && (
        <div className="activate-hint">尚未啟用監控：{disableActivateReason}。</div>
      )}

      {/* 訂位網址欄位 */}
      <div className="card-section">
        <div className="url-row">
          <div className="field">
            <label>餐廳名稱</label>
            <input
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
            />
          </div>
          <div className="field">
            <label>訂位網址</label>
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
            />
          </div>
          <div className="field">
            <label>平台</label>
            <select
              value={platformInput}
              onChange={(e) => setPlatformInput(e.target.value as BookingPlatform)}
            >
              <option value="eztable">EZTABLE</option>
              <option value="inline">inline</option>
              <option value="unknown">未辨識</option>
            </select>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={savingUrl}
            onClick={() => void handleSaveBasicInfo()}
          >
            {savingUrl ? '儲存中...' : '儲存網址'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={detecting}
            onClick={() => void handleDetectBranchesClick()}
          >
            {detecting ? '辨識中...' : '重新辨識分店'}
          </button>
        </div>
        {detectStatus && <div className="status-line">{detectStatus}</div>}
      </div>

      {/* 分店清單 */}
      <div className="card-section">
        <div className="section-label">
          分店清單（已勾選 {selectedBranchesCount} / {tracker.branches.length} 家；新辨識分店預設不勾選）
        </div>
        {tracker.branches.length === 0 ? (
          <p className="muted-text">
            尚未辨識分店，請點上方「重新辨識分店」，或直接在下方手動新增分店名稱（inline 餐廳推薦手動新增）。
          </p>
        ) : (
          <div className="checkbox-group">
            {tracker.branches.map((branch) => (
              <label key={branch.id} className="checkbox-pill">
                <input
                  type="checkbox"
                  checked={branch.is_selected}
                  onChange={(e) =>
                    void onSetBranchSelected(tracker.id, branch.branch_name, e.target.checked)
                  }
                />
                <span>{branch.branch_name}</span>
              </label>
            ))}
          </div>
        )}

        <div className="action-bar-left" style={{ marginTop: '10px' }}>
          <input
            type="text"
            placeholder="手動輸入分店名稱（例如：台北漢來店）"
            value={manualBranchName}
            onChange={(e) => setManualBranchName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleAddManualBranchClick();
              }
            }}
            style={{
              height: '34px',
              padding: '0 10px',
              border: '1px solid var(--border)',
              borderRadius: '8px',
              fontSize: '13px',
              minWidth: '240px',
            }}
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={!manualBranchName.trim()}
            onClick={() => void handleAddManualBranchClick()}
          >
            手動新增分店
          </button>
        </div>
      </div>

      {/* 日曆區 */}
      <div className="card-section">
        <div className="section-label">監控日期（點擊月曆多選，不預設任何日期）</div>
        <MultiDateCalendar
          selectedDates={tracker.dates.map((d) => d.date)}
          onToggleDate={(dateStr) => void onToggleDate(tracker.id, dateStr)}
          onClearAllDates={() => void onClearAllDates(tracker.id)}
        />
      </div>

      {/* 條件列：餐期與人數 */}
      <div className="card-section conditions-row">
        <div>
          <div className="section-label">餐期（套用至所有指定日期，可複選）</div>
          <div className="checkbox-group">
            {MEAL_OPTIONS.map((opt) => (
              <label key={opt.value} className="checkbox-pill">
                <input
                  type="checkbox"
                  checked={tracker.settings.meal_periods.includes(opt.value)}
                  onChange={() => handleMealToggle(opt.value)}
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="field party-size-field">
          <label htmlFor={`party-size-${tracker.id}`}>人數（最小 1 人）</label>
          <input
            id={`party-size-${tracker.id}`}
            type="number"
            min={1}
            max={20}
            value={tracker.settings.party_size}
            onChange={(e) => handlePartySizeChange(e.target.value)}
          />
        </div>
      </div>

      {/* 操作列 */}
      <div className="card-section action-bar">
        <div className="action-bar-left">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={checking}
            onClick={() => void handleCheckNowClick()}
          >
            {checking
              ? '檢查中...'
              : tracker.booking_mode === 'manual_reminder'
                ? '立即開啟提醒'
                : '立即檢查'}
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void onOpenExternal(tracker.booking_url)}
          >
            用一般 Chrome 開啟訂位頁 ↗
          </button>

          <label className="inline-toggle">
            <input
              type="checkbox"
              checked={tracker.email_notify}
              onChange={(e) =>
                void onUpdateTracker(tracker.id, { email_notify: e.target.checked })
              }
            />
            <span>有空位時寄出 Email 通知</span>
          </label>
        </div>

        <div className="field mode-select-inline">
          <label htmlFor={`mode-${tracker.id}`}>監控／發現空位模式</label>
          <select
            id={`mode-${tracker.id}`}
            value={tracker.booking_mode}
            onChange={(e) =>
              void onUpdateTracker(tracker.id, { booking_mode: e.target.value as BookingMode })
            }
          >
            <option value="auto_if_no_deposit">{BOOKING_MODE_LABELS.auto_if_no_deposit}</option>
            <option value="assisted">{BOOKING_MODE_LABELS.assisted}</option>
            <option value="manual_reminder">{BOOKING_MODE_LABELS.manual_reminder}</option>
            <option value="notify_only">{BOOKING_MODE_LABELS.notify_only}</option>
          </select>
        </div>
      </div>
      {checkSummaryMsg && <div className="status-line">{checkSummaryMsg}</div>}
    </article>
  );
}
