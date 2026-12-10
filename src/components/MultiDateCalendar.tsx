import React, { useMemo, useState } from 'react';
import { formatDateWithWeekday, getTaipeiTodayStr } from '../../packages/shared/types';

interface MultiDateCalendarProps {
  selectedDates: string[];
  onToggleDate: (dateStr: string) => void;
  onClearAllDates: () => void;
  disabled?: boolean;
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getMonthGrid(year: number, monthIndex: number): Array<string | null> {
  const firstDayOfWeek = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: Array<string | null> = [];

  for (let i = 0; i < firstDayOfWeek; i++) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(`${year}-${pad2(monthIndex + 1)}-${pad2(day)}`);
  }
  return cells;
}

export function MultiDateCalendar({
  selectedDates,
  onToggleDate,
  onClearAllDates,
  disabled,
}: MultiDateCalendarProps) {
  const todayStr = useMemo(() => getTaipeiTodayStr(), []);
  const [todayYear, todayMonth] = useMemo(() => {
    const [y, m] = todayStr.split('-').map(Number);
    return [y, m - 1];
  }, [todayStr]);

  const [viewYear, setViewYear] = useState(todayYear);
  const [viewMonth, setViewMonth] = useState(todayMonth);

  const selectedSet = useMemo(() => new Set(selectedDates), [selectedDates]);
  const cells = useMemo(() => getMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  function handlePrevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function handleNextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  function handleClearClick() {
    if (selectedDates.length === 0) return;
    const confirmed = window.confirm(
      `確定要取消所有已指定的 ${selectedDates.length} 個監控日期嗎？`
    );
    if (confirmed) {
      onClearAllDates();
    }
  }

  const activeCount = selectedDates.filter((d) => d >= todayStr).length;

  return (
    <div className="calendar-section">
      <div className="calendar-box">
        <div className="calendar-nav">
          <button
            type="button"
            className="btn btn-sm"
            onClick={handlePrevMonth}
            disabled={disabled}
          >
            ‹ 上個月
          </button>
          <span className="calendar-month-label">
            {viewYear} 年 {viewMonth + 1} 月
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleNextMonth}
            disabled={disabled}
          >
            下個月 ›
          </button>
        </div>

        <div className="calendar-grid">
          {WEEKDAYS.map((w) => (
            <div key={w} className="calendar-weekday">
              {w}
            </div>
          ))}

          {cells.map((dateStr, idx) => {
            if (!dateStr) {
              return <div key={`empty-${idx}`} className="calendar-cell empty" />;
            }
            const isPast = dateStr < todayStr;
            const isToday = dateStr === todayStr;
            const isSelected = selectedSet.has(dateStr);
            const dayNum = Number(dateStr.slice(8, 10));

            return (
              <button
                key={dateStr}
                type="button"
                className={[
                  'calendar-cell',
                  isSelected ? 'selected' : '',
                  isToday ? 'today' : '',
                  isPast ? 'past' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                disabled={disabled || (isPast && !isSelected)}
                title={
                  isPast
                    ? '過去的日期已失效（若已選取，可再點一次移除）'
                    : isSelected
                      ? '點擊取消監控此日期'
                      : '點擊加入監控'
                }
                onClick={() => onToggleDate(dateStr)}
              >
                {dayNum}
              </button>
            );
          })}
        </div>
      </div>

      <div className="selected-dates-panel">
        <div className="selected-dates-header">
          <strong>
            已指定日期（有效 {activeCount} 天 / 共 {selectedDates.length} 天）
          </strong>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={disabled || selectedDates.length === 0}
            onClick={handleClearClick}
          >
            取消所有日期
          </button>
        </div>

        {selectedDates.length === 0 ? (
          <p className="muted-text">
            尚未指定任何日期（系統不預設日期，請在左側月曆親自點選要監控的日期）。
          </p>
        ) : (
          <ul className="selected-dates-list">
            {selectedDates.map((dateStr) => {
              const isPast = dateStr < todayStr;
              return (
                <li key={dateStr} className={`date-chip ${isPast ? 'expired' : ''}`}>
                  <span>
                    {formatDateWithWeekday(dateStr)}
                    {isPast ? '（已過期，不檢查）' : ''}
                  </span>
                  <button
                    type="button"
                    className="chip-remove"
                    aria-label={`移除 ${dateStr}`}
                    disabled={disabled}
                    onClick={() => onToggleDate(dateStr)}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
