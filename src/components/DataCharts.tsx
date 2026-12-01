import { useState } from 'react';
import type { DashboardPayload } from '../types.ts';

/** More days than this are shown as weekly totals, so the bars stay readable. */
export const WEEKLY_CHART_THRESHOLD_DAYS = 60;

type TrendRow = DashboardPayload['daily_trend'][number];

/** Monday of the week a date falls in (YYYY-MM-DD). */
function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const shift = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

/** Sums target and good output per week; efficiency from the sums. */
export function toWeekly(data: TrendRow[]): TrendRow[] {
  const map = new Map<string, TrendRow>();
  for (const d of data) {
    const key = weekStart(d.production_date);
    const w = map.get(key);
    if (w) {
      w.total_target += d.total_target;
      w.total_good_output += d.total_good_output;
    } else {
      map.set(key, { ...d, production_date: key });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => a.production_date.localeCompare(b.production_date))
    .map((w) => ({
      ...w,
      overall_production_efficiency:
        w.total_target > 0 ? Number(((w.total_good_output / w.total_target) * 100).toFixed(2)) : null,
    }));
}

export function DailyTargetVsGoodChart({
  data: rawData,
}: {
  data: DashboardPayload['daily_trend'];
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const weekly = rawData.length > WEEKLY_CHART_THRESHOLD_DAYS;
  const data = weekly ? toWeekly(rawData) : rawData;
  const labelEvery = Math.max(1, Math.ceil(data.length / 14));

  if (data.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
        No production records match the current filters.
      </div>
    );
  }

  const chartWidth = 680;
  const chartHeight = 250;
  const padLeft = 56;
  const padRight = 20;
  const padTop = 24;
  const padBottom = 42;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const maxVal = Math.max(
    100,
    ...data.map((d) => Math.max(d.total_target, d.total_good_output))
  );
  const yMax = Math.ceil(maxVal / 100) * 100;
  const groupW = plotW / data.length;
  const barW = Math.min(24, Math.max(8, groupW * 0.28));

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
        <div className="flex items-center gap-5 text-xs text-[#3E5673] dark:text-[#B4C8E0]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-[#93C5FD] dark:bg-[#1E4976] inline-block" />
            Target Quantity (pcs)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-[#0284C7] dark:bg-[#38BDF8] inline-block" />
            Good Actual Output (pcs)
          </span>
        </div>
        {hoveredIdx !== null && data[hoveredIdx] && (
          <div className="text-xs font-mono text-[#0B1F3A] dark:text-white">
            {weekly ? `Week of ${data[hoveredIdx].production_date}` : data[hoveredIdx].production_date}: Target {data[hoveredIdx].total_target.toLocaleString()} pcs · Good{' '}
            {data[hoveredIdx].total_good_output.toLocaleString()} pcs · Efficiency{' '}
            {data[hoveredIdx].overall_production_efficiency !== null
              ? `${data[hoveredIdx].overall_production_efficiency}%`
              : 'Unavailable'}
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        className="w-full h-auto"
        role="img"
        aria-label="Daily target quantity versus good actual output bar chart"
      >
        {ticks.map((t) => {
          const y = padTop + plotH * (1 - t);
          const val = Math.round(yMax * t);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                y1={y}
                x2={chartWidth - padRight}
                y2={y}
                stroke="currentColor"
                strokeOpacity="0.12"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fontFamily="JetBrains Mono, monospace"
                fill="currentColor"
                opacity="0.7"
              >
                {val}
              </text>
            </g>
          );
        })}

        {data.map((d, idx) => {
          const cx = padLeft + groupW * idx + groupW / 2;
          const targetH = (d.total_target / yMax) * plotH;
          const goodH = (d.total_good_output / yMax) * plotH;
          const isHovered = hoveredIdx === idx;
          return (
            <g
              key={d.production_date}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={cx - groupW / 2 + 2}
                y={padTop}
                width={groupW - 4}
                height={plotH}
                fill="currentColor"
                fillOpacity={isHovered ? 0.05 : 0}
                rx="4"
              />
              <rect
                x={cx - barW - 2}
                y={padTop + plotH - targetH}
                width={barW}
                height={targetH}
                rx="2"
                className="fill-[#93C5FD] dark:fill-[#1E4976]"
              />
              <rect
                x={cx + 2}
                y={padTop + plotH - goodH}
                width={barW}
                height={goodH}
                rx="2"
                className="fill-[#0284C7] dark:fill-[#38BDF8]"
              />
              <text
                x={cx}
                y={chartHeight - 16}
                textAnchor="middle"
                fontSize="10.5"
                fontFamily="JetBrains Mono, monospace"
                fill="currentColor"
                opacity="0.8"
              >
                {idx % labelEvery === 0 ? d.production_date.slice(5) : ''}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function DowntimeByReasonChart({
  data,
}: {
  data: DashboardPayload['downtime_by_reason'];
}) {
  if (data.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
        Zero downtime minutes recorded across the filtered records.
      </div>
    );
  }

  const maxMinutes = Math.max(1, ...data.map((d) => d.total_minutes));

  return (
    <div className="space-y-3">
      {data.map((item) => {
        const pct = Math.min(100, (item.total_minutes / maxMinutes) * 100);
        return (
          <div key={item.reason_code} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-medium text-[#0B1F3A] dark:text-[#F1F6FC] truncate">
                {item.reason_name}
              </span>
              <span className="font-mono text-xs text-[#3E5673] dark:text-[#B4C8E0] whitespace-nowrap shrink-0">
                {item.total_minutes.toFixed(0)} min · {item.stoppage_count}{' '}
                {item.stoppage_count === 1 ? 'event' : 'events'}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-[#E7F0FA] dark:bg-[#13294B] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#0284C7] dark:bg-[#38BDF8] transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
