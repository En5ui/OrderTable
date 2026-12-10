import React, { useEffect, useState } from 'react';
import type { CheckTrackerSummary } from '../packages/checker/checkEngine';
import type { SchedulerStatus } from '../packages/checker/scheduler';
import type { CheckRunWithTracker } from '../packages/db/checkRunRepo';
import {
  DEFAULT_GLOBAL_SETTINGS,
  type BookingMode,
  type BookingPlatform,
  type GlobalSettings,
  type MealPeriod,
  type SyncBranchesResult,
  type Tracker,
} from '../packages/shared/types';
import { trackerApi } from './api';
import { CheckRunsPanel } from './components/CheckRunsPanel';
import { GlobalSettingsPanel } from './components/GlobalSettingsPanel';
import { TrackerCard } from './components/TrackerCard';

export function App() {
  const [trackers, setTrackers] = useState<Tracker[]>([]);
  const [globalSettings, setGlobalSettings] = useState<GlobalSettings>(DEFAULT_GLOBAL_SETTINGS);
  const [checkRuns, setCheckRuns] = useState<CheckRunWithTracker[]>([]);
  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus | null>(null);
  const [runsFilter, setRunsFilter] = useState<number | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [bookingUrl, setBookingUrl] = useState('');
  const [platform, setPlatform] = useState<BookingPlatform>('unknown');
  const [bookingMode, setBookingMode] = useState<BookingMode>('auto_if_no_deposit');
  const [submitting, setSubmitting] = useState(false);

  async function loadCheckRuns(filter: number | 'all' = runsFilter) {
    try {
      const runs = await trackerApi.listCheckRuns({
        trackerId: filter === 'all' ? undefined : filter,
        limit: 50,
      });
      setCheckRuns(runs);
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法讀取檢查紀錄');
    }
  }

  async function loadInitialData() {
    try {
      setError(null);
      const [list, settings, runs, sched] = await Promise.all([
        trackerApi.list(),
        trackerApi.getGlobalSettings(),
        trackerApi.listCheckRuns({ limit: 50 }),
        trackerApi.getSchedulerStatus().catch(() => null),
      ]);
      setTrackers(list);
      setGlobalSettings(settings);
      setCheckRuns(runs);
      setSchedulerStatus(sched);
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法讀取資料');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadInitialData();
  }, []);

  function replaceTracker(updated: Tracker) {
    setTrackers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const created = await trackerApi.create({
        name,
        booking_url: bookingUrl,
        platform: platform === 'unknown' ? undefined : platform,
        booking_mode: bookingMode,
      });
      setTrackers((prev) => [created, ...prev]);
      setName('');
      setBookingUrl('');
      setPlatform('unknown');
      setBookingMode('auto_if_no_deposit');
    } catch (err) {
      setError(err instanceof Error ? err.message : '新增追蹤器失敗');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateTracker(
    id: number,
    input: {
      name?: string;
      booking_url?: string;
      platform?: BookingPlatform;
      email_notify?: boolean;
      booking_mode?: BookingMode;
    }
  ) {
    setError(null);
    try {
      const updated = await trackerApi.update(id, input);
      replaceTracker(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新追蹤器失敗');
    }
  }

  async function handleToggleActive(tracker: Tracker) {
    setError(null);
    try {
      const updated = await trackerApi.setActive(tracker.id, !tracker.is_active);
      replaceTracker(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : '切換監控狀態失敗');
    }
  }

  async function handleDelete(tracker: Tracker) {
    const confirmed = window.confirm(
      `確定要刪除「${tracker.name}」嗎？這會一併刪除該追蹤器的分店、日期設定與所有檢查紀錄。`
    );
    if (!confirmed) return;

    setError(null);
    try {
      await trackerApi.delete(tracker.id);
      setTrackers((prev) => prev.filter((t) => t.id !== tracker.id));
      await loadCheckRuns(runsFilter === tracker.id ? 'all' : runsFilter);
      if (runsFilter === tracker.id) setRunsFilter('all');
    } catch (err) {
      setError(err instanceof Error ? err.message : '刪除追蹤器失敗');
    }
  }

  async function handleDetectBranches(id: number): Promise<SyncBranchesResult> {
    setError(null);
    const result = await trackerApi.detectBranches(id);
    replaceTracker(result.tracker);
    return result;
  }

  async function handleCheckNow(id: number): Promise<CheckTrackerSummary> {
    setError(null);
    const summary = await trackerApi.checkNow(id);
    await loadCheckRuns(runsFilter);
    return summary;
  }

  async function handleSetBranchSelected(id: number, branchName: string, isSelected: boolean) {
    setError(null);
    try {
      const updated = await trackerApi.setBranchSelected(id, branchName, isSelected);
      replaceTracker(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新分店勾選失敗');
    }
  }

  async function handleAddBranch(id: number, branchName: string) {
    setError(null);
    try {
      const updated = await trackerApi.addBranch(id, branchName);
      replaceTracker(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : '手動新增分店失敗');
    }
  }

  async function handleOpenExternal(targetUrl: string) {
    setError(null);
    try {
      await trackerApi.openExternalBrowser(targetUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法開啟一般瀏覽器');
    }
  }

  async function handleToggleDate(id: number, dateStr: string) {
    setError(null);
    try {
      const updated = await trackerApi.toggleDate(id, dateStr);
      replaceTracker(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新日期失敗');
    }
  }

  async function handleClearAllDates(id: number) {
    setError(null);
    try {
      const { tracker } = await trackerApi.clearAllDates(id);
      replaceTracker(tracker);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清空日期失敗');
    }
  }

  async function handleUpdateSettings(
    id: number,
    input: { meal_periods?: MealPeriod[]; party_size?: number }
  ) {
    setError(null);
    try {
      const updated = await trackerApi.updateSettings(id, input);
      replaceTracker(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新餐期或人數失敗');
    }
  }

  async function handleSaveGlobalSettings(partial: Partial<GlobalSettings>) {
    setError(null);
    try {
      const updated = await trackerApi.updateGlobalSettings(partial);
      setGlobalSettings(updated);
      const sched = await trackerApi.getSchedulerStatus().catch(() => null);
      setSchedulerStatus(sched);
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存全域設定失敗');
    }
  }

  async function handleSendTestEmail(partial: Partial<GlobalSettings>) {
    setError(null);
    const res = await trackerApi.sendTestEmail(partial);
    const updated = await trackerApi.getGlobalSettings().catch(() => null);
    if (updated) setGlobalSettings(updated);
    return res;
  }

  async function handleOpenLoginWindow(targetUrl: string) {
    setError(null);
    try {
      await trackerApi.openLoginWindow(targetUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法開啟登入視窗');
    }
  }

  function handleRunsFilterChange(nextFilter: number | 'all') {
    setRunsFilter(nextFilter);
    void loadCheckRuns(nextFilter);
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1>OrderTable 餐廳訂位追蹤</h1>
          <p className="app-subtitle">
            支援 inline 與 EZTABLE 空位監控、通知與半自動／免訂金第一時間搶訂（時區：Asia/Taipei）
          </p>
        </div>
        {schedulerStatus && (
          <div className="badge badge-active" title="關閉視窗會縮小到右下角系統匣持續背景監控">
            排程運作中 · 每 {schedulerStatus.intervalMinutes} 分鐘
            {schedulerStatus.nextRunAt
              ? `（下次 ${schedulerStatus.nextRunAt.slice(11, 16)}）`
              : ''}
          </div>
        )}
      </header>

      {error && <div className="error-banner">{error}</div>}

      <GlobalSettingsPanel
        settings={globalSettings}
        onSave={handleSaveGlobalSettings}
        onSendTestEmail={handleSendTestEmail}
        onOpenLoginWindow={handleOpenLoginWindow}
      />

      <section className="card create-form">
        <h2>新增餐廳追蹤器</h2>
        <form onSubmit={handleCreate}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="restaurant-name">餐廳名稱</label>
              <input
                id="restaurant-name"
                type="text"
                placeholder="例如：旭集、島語"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="booking-url">訂位網址（自動辨識 inline / EZTABLE）</label>
              <input
                id="booking-url"
                type="url"
                placeholder="https://tw.eztable.com/channel/3378"
                value={bookingUrl}
                onChange={(e) => setBookingUrl(e.target.value)}
                required
              />
            </div>

            <button className="btn btn-primary" type="submit" disabled={submitting}>
              {submitting ? '新增中...' : '新增追蹤器'}
            </button>
          </div>

          <div className="form-row-secondary">
            <div className="field">
              <label htmlFor="platform-select">平台覆寫（選填，預設自動辨識）</label>
              <select
                id="platform-select"
                value={platform}
                onChange={(e) => setPlatform(e.target.value as BookingPlatform)}
              >
                <option value="unknown">依網址自動辨識</option>
                <option value="eztable">EZTABLE</option>
                <option value="inline">inline</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="booking-mode-select">監控／發現空位模式</label>
              <select
                id="booking-mode-select"
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value as BookingMode)}
              >
                <option value="auto_if_no_deposit">半自動＋免訂金自動送出（EZTABLE 推薦）</option>
                <option value="assisted">純半自動開窗預填（停在確認前）</option>
                <option value="manual_reminder">一般 Chrome 定時提醒（inline 推薦，不被擋）</option>
                <option value="notify_only">僅發通知</option>
              </select>
            </div>
          </div>
        </form>
      </section>

      {loading ? (
        <div className="card empty-state">載入追蹤器中...</div>
      ) : trackers.length === 0 ? (
        <div className="card empty-state">
          尚未建立任何追蹤器。請在上方輸入餐廳名稱與訂位網址開始建立。
        </div>
      ) : (
        <div className="tracker-list">
          {trackers.map((tracker) => (
            <TrackerCard
              key={tracker.id}
              tracker={tracker}
              onUpdateTracker={handleUpdateTracker}
              onToggleActive={handleToggleActive}
              onDelete={handleDelete}
              onDetectBranches={handleDetectBranches}
              onCheckNow={handleCheckNow}
              onSetBranchSelected={handleSetBranchSelected}
              onAddBranch={handleAddBranch}
              onOpenExternal={handleOpenExternal}
              onToggleDate={handleToggleDate}
              onClearAllDates={handleClearAllDates}
              onUpdateSettings={handleUpdateSettings}
            />
          ))}
        </div>
      )}

      <CheckRunsPanel
        runs={checkRuns}
        trackers={trackers}
        selectedTrackerId={runsFilter}
        onFilterChange={handleRunsFilterChange}
        onRefresh={() => void loadCheckRuns(runsFilter)}
      />
    </div>
  );
}
