import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import type { ForecastDailyPoint, ForecastExplanation, ForecastPayload } from '../types.ts';
import { CheckedText, NumberCheckNote } from './NumberCheck.tsx';

const card = 'bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden';
const muted = 'text-[#556F8C] dark:text-[#9FB8D6]';
const MODEL_LABEL = { holt_winters: 'Holt-Winters', baseline: 'Same weekday last week' } as const;

function shortDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

function pcs(n: number) {
  return n.toLocaleString('en-IN');
}

function LeftOutNote({ days }: { days: ForecastDailyPoint[] }) {
  if (days.length === 0) return null;
  const shown = days.slice(-8);
  return (
    <p className={`text-xs ${muted}`}>
      <b>{days.length}</b> {days.length === 1 ? 'day was' : 'days were'} left out because output was below half of a
      normal day (usually a half-holiday, a shutdown or entries not filled in):{' '}
      {shown.map((d) => `${shortDate(d.date)} (${pcs(d.value)} pcs)`).join(', ')}
      {days.length > shown.length ? ` and ${days.length - shown.length} earlier` : ''}.
    </p>
  );
}

function ForecastChart({ data }: { data: Extract<ForecastPayload, { status: 'ok' }> }) {
  const [hover, setHover] = useState<number | null>(null);
  const points = [
    ...data.history.map((h) => ({ date: h.date, value: h.value, kind: 'actual' as const })),
    ...data.forecast.map((f) => ({ date: f.date, value: f.forecast, kind: 'forecast' as const })),
  ];
  const W = 680;
  const H = 240;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 36;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxVal = Math.max(1, ...points.map((p) => p.value));
  const step = maxVal > 2000 ? 1000 : maxVal > 500 ? 250 : 50;
  const yMax = Math.ceil(maxVal / step) * step;
  const x = (i: number) => padL + (plotW * i) / Math.max(1, points.length - 1);
  const y = (v: number) => padT + plotH * (1 - v / yMax);
  const firstForecast = data.history.length;
  const actualPath = points
    .slice(0, firstForecast)
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`)
    .join(' ');
  const forecastPath = points
    .slice(firstForecast - 1)
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(firstForecast - 1 + i).toFixed(1)},${y(p.value).toFixed(1)}`)
    .join(' ');
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const labelEvery = Math.ceil(points.length / 8);
  const hovered = hover !== null ? points[hover] : null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2 text-xs text-[#3E5673] dark:text-[#B4C8E0]">
        <div className="flex items-center gap-5">
          <span className="inline-flex items-center gap-1.5">
            <svg width="22" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="22" y2="3" strokeWidth="2" className="stroke-[#0284C7] dark:stroke-[#38BDF8]" />
            </svg>
            Actual good output (pcs)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="22" height="6" aria-hidden="true">
              <line
                x1="0"
                y1="3"
                x2="22"
                y2="3"
                strokeWidth="2"
                strokeDasharray="4 3"
                className="stroke-[#0B1F3A] dark:stroke-[#E2E8F0]"
              />
            </svg>
            Forecast (pcs)
          </span>
        </div>
        <div className="font-mono text-[#0B1F3A] dark:text-white min-h-[1rem]">
          {hovered
            ? `${shortDate(hovered.date)}: ${pcs(hovered.value)} pcs ${hovered.kind === 'forecast' ? '(forecast)' : '(actual)'}`
            : ''}
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Actual and forecast daily good output">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} y1={y(yMax * t)} x2={W - padR} y2={y(yMax * t)} stroke="currentColor" strokeOpacity="0.12" />
            <text
              x={padL - 8}
              y={y(yMax * t) + 4}
              textAnchor="end"
              fontSize="11"
              fontFamily="JetBrains Mono, monospace"
              fill="currentColor"
              opacity="0.7"
            >
              {Math.round(yMax * t)}
            </text>
          </g>
        ))}
        <rect
          x={x(firstForecast) - plotW / Math.max(1, points.length - 1) / 2}
          y={padT}
          width={W - padR - (x(firstForecast) - plotW / Math.max(1, points.length - 1) / 2)}
          height={plotH}
          fill="currentColor"
          fillOpacity="0.04"
        />
        <path d={actualPath} fill="none" strokeWidth="2" className="stroke-[#0284C7] dark:stroke-[#38BDF8]" />
        <path
          d={forecastPath}
          fill="none"
          strokeWidth="2"
          strokeDasharray="5 4"
          className="stroke-[#0B1F3A] dark:stroke-[#E2E8F0]"
        />
        {points.map((p, i) => (
          <g key={p.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect
              x={x(i) - plotW / points.length / 2}
              y={padT}
              width={plotW / points.length}
              height={plotH}
              fill="transparent"
            />
            {(hover === i || p.kind === 'forecast') && (
              <circle
                cx={x(i)}
                cy={y(p.value)}
                r={hover === i ? 5 : 3.5}
                strokeWidth="2"
                className={
                  p.kind === 'forecast'
                    ? 'fill-white dark:fill-[#0D1E36] stroke-[#0B1F3A] dark:stroke-[#E2E8F0]'
                    : 'fill-[#0284C7] dark:fill-[#38BDF8] stroke-white dark:stroke-[#0D1E36]'
                }
              />
            )}
            {i % labelEvery === 0 || i === firstForecast ? (
              <text
                x={x(i)}
                y={H - 12}
                textAnchor="middle"
                fontSize="10.5"
                fontFamily="JetBrains Mono, monospace"
                fill="currentColor"
                opacity="0.75"
              >
                {shortDate(p.date)}
              </text>
            ) : null}
          </g>
        ))}
      </svg>
    </div>
  );
}

export function ForecastPanel() {
  const [data, setData] = useState<ForecastPayload | null>(null);
  const [error, setError] = useState('');
  const [explaining, setExplaining] = useState(false);
  const [explanation, setExplanation] = useState<ForecastExplanation | null>(null);
  const [explainError, setExplainError] = useState('');

  useEffect(() => {
    apiRequest<ForecastPayload>('/api/forecast')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load the forecast.'));
  }, []);

  async function explain() {
    setExplaining(true);
    setExplainError('');
    try {
      setExplanation(await apiRequest<ForecastExplanation>('/api/forecast/explain', { method: 'POST' }));
    } catch (err) {
      setExplainError(err instanceof Error ? err.message : 'Unable to explain the forecast.');
    } finally {
      setExplaining(false);
    }
  }

  return (
    <section className={card}>
      <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152] flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Output Forecast (Next 6 Working Days)</h3>
          <p className={`text-xs mt-0.5 ${muted}`}>
            Expected plant-wide good output for each working day (Mon–Sat), from all past entries; it does not follow
            the filters above. Two models are tested on past weeks they had not seen, and the one with the lower MAPE
            (mean absolute percentage error: how far off it was on average) is used.
          </p>
        </div>
        {data?.status === 'ok' && (
          <button
            type="button"
            onClick={explain}
            disabled={explaining}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold disabled:opacity-60 shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {explaining ? 'Explaining…' : 'Explain this forecast'}
          </button>
        )}
      </div>

      {error && <div className={`p-6 text-sm ${muted}`}>{error}</div>}
      {!data && !error && <div className={`p-6 text-sm ${muted}`}>Loading forecast…</div>}

      {data?.status === 'not_enough_data' && (
        <div className={`p-6 text-sm ${muted}`}>
          The forecast needs at least <b>{data.working_days_needed}</b> working days of entries (3 weeks to learn from
          and 1 week to test on). There are <b>{data.working_days_available}</b> so far.
          <div className="mt-2">
            <LeftOutNote days={data.days_left_out} />
          </div>
        </div>
      )}

      {data?.status === 'ok' && (
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D]">
              <div className={`text-xs font-medium ${muted}`}>Model used</div>
              <div className="mt-1 text-base font-bold text-[#0B1F3A] dark:text-white">{MODEL_LABEL[data.chosen_model]}</div>
              <div className={`mt-1 text-xs ${muted}`}>Lower backtest error wins</div>
            </div>
            <div className="p-4 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D]">
              <div className={`text-xs font-medium ${muted}`}>Typical error</div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#0B1F3A] dark:text-white">
                {data.typical_error_percent === null ? '–' : `±${data.typical_error_percent}%`}
              </div>
              <div className={`mt-1 text-xs ${muted}`}>Average miss per day in the backtest</div>
            </div>
            <div className="p-4 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D]">
              <div className={`text-xs font-medium ${muted}`}>Backtest MAPE</div>
              <div className="mt-1 text-sm font-mono tabular-nums text-[#0B1F3A] dark:text-white">
                Holt-Winters {data.backtest.holt_winters_mape ?? '–'}%
                <br />
                Baseline {data.backtest.baseline_mape ?? '–'}%
              </div>
              <div className={`mt-1 text-xs ${muted}`}>Lower is better</div>
            </div>
            <div className="p-4 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D]">
              <div className={`text-xs font-medium ${muted}`}>Tested on</div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#0B1F3A] dark:text-white">
                {data.backtest.weeks_tested} weeks
              </div>
              <div className={`mt-1 text-xs ${muted}`}>
                {data.backtest.days_tested} working days, from {data.working_days_available} normal days of history
              </div>
            </div>
          </div>

          <ForecastChart data={data} />

          <div className="overflow-x-auto border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                  <th className="py-2.5 px-4">Day</th>
                  <th className="py-2.5 px-3 text-right">Forecast (pcs)</th>
                  <th className="py-2.5 px-3 text-right">Holt-Winters</th>
                  <th className="py-2.5 px-4 text-right">Same weekday last week</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                {data.forecast.map((f) => (
                  <tr key={f.date}>
                    <td className="py-2 px-4 font-mono text-xs">
                      {f.weekday} {shortDate(f.date)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">{pcs(f.forecast)}</td>
                    <td className={`py-2 px-3 text-right font-mono tabular-nums ${muted}`}>{pcs(f.holt_winters)}</td>
                    <td className={`py-2 px-4 text-right font-mono tabular-nums ${muted}`}>{pcs(f.baseline)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LeftOutNote days={data.days_left_out} />
          <p className={`text-xs ${muted}`}>
            Holt-Winters learns the usual level, whether output is rising or falling, and the weekly pattern. Festival
            holidays and planned shutdowns are not known in advance, so check the forecast against the plan for those
            days.
          </p>

          {explainError && (
            <div role="alert" className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-sm text-red-800 dark:text-red-200">
              {explainError}
            </div>
          )}
          {explanation && (
            <div className="space-y-3 p-4 rounded-lg border border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC]/60 dark:bg-[#09182D]">
              <div className="text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6]">
                AI explanation (Gemini explains the numbers above; it does not make its own forecast)
              </div>
              <NumberCheckNote check={explanation.number_check} sections="explanation" />
              <ul className="space-y-1.5 text-sm text-[#0B1F3A] dark:text-[#E2E8F0]">
                {explanation.lines.map((line, idx) => (
                  <li key={idx}>
                    <CheckedText text={line} check={explanation.number_check} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
