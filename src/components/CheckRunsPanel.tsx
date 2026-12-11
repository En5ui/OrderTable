import React from 'react';
import type { CheckRunWithTracker } from '../../packages/db/checkRunRepo';
import { formatDateWithWeekday, type CheckRunStatus, type MealPeriod, type Tracker } from '../../packages/shared/types';

interface CheckRunsPanelProps {
  runs: CheckRunWithTracker[];
  trackers: Tracker[];
  selectedTrackerId: number | 'all';
  onFilterChange: (trackerId: number | 'all') => void;
  onRefresh: () => void;
}

const MEAL_LABELS: Record<MealPeriod, string> = {
  lunch: '午餐',
  afternoon_tea: '下午茶',
  dinner: '晚餐',
};

const STATUS_LABELS: Record<CheckRunStatus, string> = {
  available: '有空位',
  unavailable: '無空位',
  error: '檢查失敗',
  manual_required: '需人工處理',
};

export function CheckRunsPanel({
  runs,
  trackers,
  selectedTrackerId,
  onFilterChange,
  onRefresh,
}: CheckRunsPanelProps) {
  return (
    <section className="card check-runs-panel">
      <div className="runs-header">
        <div>
          <h2>最近檢查紀錄（預設顯示最新 50 筆）</h2>
          <p className="muted-text">有空位的項目會以綠色醒目標示，並提供直接訂位連結。</p>
        </div>

        <div className="runs-controls">
          <select
            value={selectedTrackerId}
            onChange={(e) =>
              onFilterChange(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
          >
            <option value="all">全部追蹤器</option>
            {trackers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-sm" onClick={onRefresh}>
            重新整理
          </button>
        </div>
      </div>

      {runs.length === 0 ? (
        <p className="muted-text" style={{ marginTop: '12px' }}>
          尚無檢查紀錄。請在追蹤器卡片勾選日期與餐期後，按下「立即檢查」。
        </p>
      ) : (
        <div className="runs-table-wrap">
          <table className="runs-table">
            <thead>
              <tr>
                <th>檢查時間</th>
                <th>餐廳 / 分店</th>
                <th>日期 / 餐期 / 人數</th>
                <th>結果</th>
                <th>時段 / 訊息</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} className={run.status === 'available' ? 'row-available' : ''}>
                  <td className="mono">{run.checked_at.replace('T', ' ').slice(0, 19)}</td>
                  <td>
                    <strong>{run.tracker_name}</strong>
                    {run.branch_name && run.branch_name !== run.tracker_name && (
                      <div className="muted-text">{run.branch_name}</div>
                    )}
                  </td>
                  <td>
                    {formatDateWithWeekday(run.date)}
                    <div className="muted-text">
                      {MEAL_LABELS[run.meal_period]} · {run.party_size} 人
                    </div>
                  </td>
                  <td>
                    <span className={`badge badge-status-${run.status}`}>
                      {STATUS_LABELS[run.status]}
                    </span>
                  </td>
                  <td>
                    {run.status === 'available' ? (
                      <div className="available-cell">
                        <strong>{run.slots.join('、')}</strong>
                        <a
                          className="tracker-url"
                          href={run.booking_url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          前往訂位頁 ↗
                        </a>
                      </div>
                    ) : run.error ? (
                      <span className="error-text">{run.error}</span>
                    ) : (
                      <span className="muted-text">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
