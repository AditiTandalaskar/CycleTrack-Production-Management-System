/**
 * Output forecast: the plant's good output for each of the next working days.
 *
 * Two models, so the better one has to prove it is better:
 *  - Baseline ("same weekday last week"): next Tuesday = the most recent
 *    Tuesday. Simple, and hard to beat when the plant is steady.
 *  - Holt-Winters (triple exponential smoothing): learns the usual level, the
 *    trend (rising or falling) and the weekly pattern (e.g. Mondays slower).
 *    The trend is damped so a short rise is not projected forever.
 *
 * Backtest: for each of the last few weeks, both models are trained only on
 * the days before that week and asked to predict it; the result is compared
 * with what really happened. The error is MAPE (mean absolute percentage
 * error). The model with the lower MAPE is the one shown.
 *
 * Working days are Monday to Saturday. A day with no entries (Sunday, a
 * festival holiday) is simply not in the series, so it never counts as zero
 * output. Today is left out because its entries are not complete yet.
 *
 * Abnormal days: a day with less than half of a normal (median) day's output
 * is usually a half-holiday, a shutdown or a day whose entries were not all
 * filled in. Such a day would teach the model a false drop, and MAPE divides
 * by the actual output, so one 150-piece day against a usual 4,800 makes the
 * error explode. These days are left out of learning and scoring, and the page
 * lists them so nothing is hidden.
 *
 * Pure functions (no database), so they are easy to test.
 */

export interface DailyPoint {
  date: string; // YYYY-MM-DD
  value: number;
}

export interface HoltWintersParams {
  alpha: number; // how fast the level follows new days
  beta: number; // how fast the trend changes
  gamma: number; // how fast the weekly pattern changes
  phi: number; // trend damping (1 = no damping)
}

export interface ForecastRow {
  date: string;
  weekday: string;
  baseline: number;
  holt_winters: number;
  forecast: number;
}

export interface BacktestResult {
  weeks_tested: number;
  days_tested: number;
  baseline_mape: number | null;
  holt_winters_mape: number | null;
}

export type ForecastResult =
  | {
      status: 'not_enough_data';
      working_days_available: number;
      working_days_needed: number;
      days_left_out: DailyPoint[];
    }
  | {
      status: 'ok';
      horizon_days: number;
      working_days_available: number;
      working_days_needed: number;
      /** Days below half of a normal day, left out of learning and scoring. */
      days_left_out: DailyPoint[];
      chosen_model: 'holt_winters' | 'baseline';
      /** MAPE of the chosen model in the backtest: how far off it usually is. */
      typical_error_percent: number | null;
      backtest: BacktestResult;
      params: HoltWintersParams;
      history: DailyPoint[];
      forecast: ForecastRow[];
    };

export const HORIZON_DAYS = 6;
/** A day below this share of the median day is treated as abnormal. */
export const ABNORMAL_DAY_SHARE = 0.5;
/** 3 weeks to learn from + 1 week to test on. */
export const MIN_TRAIN_DAYS = 18;
export const MIN_DAYS = MIN_TRAIN_DAYS + HORIZON_DAYS;
export const MAX_BACKTEST_WEEKS = 8;
const DAMPING = 0.9;
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toUtc(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function weekdayOf(date: string): number {
  return toUtc(date).getUTCDay();
}

export function addDays(date: string, days: number): string {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The next n working days (Mon–Sat) after the given date. */
export function nextWorkingDays(after: string, n: number): string[] {
  const out: string[] = [];
  let d = after;
  while (out.length < n) {
    d = addDays(d, 1);
    if (weekdayOf(d) !== 0) out.push(d);
  }
  return out;
}

/** Working days (Mon–Sat) after `from`, up to and including `to`. */
export function workingDaysBetween(from: string, to: string): number {
  let count = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) {
    if (weekdayOf(d) !== 0) count += 1;
  }
  return count;
}

/** Baseline: the most recent value on the same weekday (or the last value if that weekday never appears). */
export function seasonalNaive(history: DailyPoint[], futureDates: string[]): number[] {
  return futureDates.map((date) => {
    const wd = weekdayOf(date);
    for (let i = history.length - 1; i >= 0; i--) {
      if (weekdayOf(history[i].date) === wd) return history[i].value;
    }
    return history.length ? history[history.length - 1].value : 0;
  });
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

interface HoltWintersState {
  level: number;
  trend: number;
  season: number[]; // by weekday 0..6
  /** Sum of squared one-day-ahead errors after the first week (used to pick parameters). */
  sse: number;
  lastDate: string;
}

export function fitHoltWinters(history: DailyPoint[], p: HoltWintersParams): HoltWintersState {
  const values = history.map((h) => h.value);
  const firstWeek = values.slice(0, HORIZON_DAYS);
  let level = mean(firstWeek);
  let trend =
    values.length >= 2 * HORIZON_DAYS
      ? (mean(values.slice(HORIZON_DAYS, 2 * HORIZON_DAYS)) - level) / HORIZON_DAYS
      : 0;
  const season = new Array(7).fill(0);
  for (let wd = 0; wd < 7; wd++) {
    const same = history.slice(0, 2 * HORIZON_DAYS).filter((h) => weekdayOf(h.date) === wd);
    if (same.length) season[wd] = mean(same.map((h) => h.value)) - level;
  }

  let sse = 0;
  history.forEach((h, t) => {
    const wd = weekdayOf(h.date);
    const s = season[wd];
    const oneDayAhead = level + p.phi * trend + s;
    if (t >= HORIZON_DAYS) sse += (h.value - oneDayAhead) ** 2;
    const newLevel = p.alpha * (h.value - s) + (1 - p.alpha) * (level + p.phi * trend);
    trend = p.beta * (newLevel - level) + (1 - p.beta) * p.phi * trend;
    season[wd] = p.gamma * (h.value - newLevel) + (1 - p.gamma) * s;
    level = newLevel;
  });

  return { level, trend, season, sse, lastDate: history[history.length - 1].date };
}

export function forecastHoltWinters(state: HoltWintersState, futureDates: string[], phi: number): number[] {
  return futureDates.map((date) => {
    const steps = Math.max(1, workingDaysBetween(state.lastDate, date));
    let damped = 0;
    for (let i = 1; i <= steps; i++) damped += phi ** i;
    return Math.max(0, Math.round(state.level + damped * state.trend + state.season[weekdayOf(date)]));
  });
}

/** Pick the parameters that best predicted each next day of the history itself. */
export function chooseParams(history: DailyPoint[]): HoltWintersParams {
  let best: HoltWintersParams = { alpha: 0.3, beta: 0.05, gamma: 0.1, phi: DAMPING };
  let bestSse = Number.POSITIVE_INFINITY;
  for (const alpha of [0.1, 0.2, 0.3, 0.5, 0.7])
    for (const beta of [0, 0.05, 0.1, 0.2])
      for (const gamma of [0, 0.1, 0.2, 0.3]) {
        const p = { alpha, beta, gamma, phi: DAMPING };
        const { sse } = fitHoltWinters(history, p);
        if (sse < bestSse - 1e-9) {
          bestSse = sse;
          best = p;
        }
      }
  return best;
}

export function holtWinters(history: DailyPoint[], futureDates: string[]): { values: number[]; params: HoltWintersParams } {
  const params = chooseParams(history);
  return { values: forecastHoltWinters(fitHoltWinters(history, params), futureDates, params.phi), params };
}

/** Mean absolute percentage error, in %. Days with 0 actual output are skipped (a % of zero has no meaning). */
export function mape(actual: number[], predicted: number[]): number | null {
  const errors: number[] = [];
  actual.forEach((a, i) => {
    if (a > 0) errors.push(Math.abs(a - predicted[i]) / a);
  });
  return errors.length ? Number(((errors.reduce((s, e) => s + e, 0) / errors.length) * 100).toFixed(1)) : null;
}

/** Train on the days before each of the last few weeks, predict that week, compare with what happened. */
export function backtest(series: DailyPoint[]): BacktestResult {
  const actual: number[] = [];
  const base: number[] = [];
  const hw: number[] = [];
  let weeks = 0;
  for (let k = 1; k <= MAX_BACKTEST_WEEKS; k++) {
    const cut = series.length - k * HORIZON_DAYS;
    if (cut < MIN_TRAIN_DAYS) break;
    const train = series.slice(0, cut);
    const test = series.slice(cut, cut + HORIZON_DAYS);
    const dates = test.map((t) => t.date);
    actual.push(...test.map((t) => t.value));
    base.push(...seasonalNaive(train, dates));
    hw.push(...holtWinters(train, dates).values);
    weeks += 1;
  }
  return {
    weeks_tested: weeks,
    days_tested: actual.length,
    baseline_mape: mape(actual, base),
    holt_winters_mape: mape(actual, hw),
  };
}

/**
 * @param series  daily good output for completed days, oldest first
 * @param lastCompletedDate  yesterday in plant time; the forecast starts after this
 */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Splits days into normal ones and abnormal ones (below half of the median day). */
export function separateAbnormalDays(series: DailyPoint[]): { normal: DailyPoint[]; left_out: DailyPoint[] } {
  const limit = median(series.map((p) => p.value)) * ABNORMAL_DAY_SHARE;
  return {
    normal: series.filter((p) => p.value >= limit),
    left_out: series.filter((p) => p.value < limit),
  };
}

export function buildForecast(series: DailyPoint[], lastCompletedDate: string): ForecastResult {
  const completed = series.filter((p) => p.date <= lastCompletedDate);
  const { normal: history, left_out } = separateAbnormalDays(completed);
  if (history.length < MIN_DAYS) {
    return {
      status: 'not_enough_data',
      working_days_available: history.length,
      working_days_needed: MIN_DAYS,
      days_left_out: left_out,
    };
  }

  const dates = nextWorkingDays(lastCompletedDate, HORIZON_DAYS);
  const base = seasonalNaive(history, dates);
  const hw = holtWinters(history, dates);
  const bt = backtest(history);

  const useHw =
    bt.holt_winters_mape !== null && (bt.baseline_mape === null || bt.holt_winters_mape <= bt.baseline_mape);

  return {
    status: 'ok',
    horizon_days: HORIZON_DAYS,
    working_days_available: history.length,
    working_days_needed: MIN_DAYS,
    days_left_out: left_out,
    chosen_model: useHw ? 'holt_winters' : 'baseline',
    typical_error_percent: useHw ? bt.holt_winters_mape : bt.baseline_mape,
    backtest: bt,
    params: hw.params,
    history: history.slice(-MIN_DAYS),
    forecast: dates.map((date, i) => ({
      date,
      weekday: WEEKDAY_NAMES[weekdayOf(date)],
      baseline: base[i],
      holt_winters: hw.values[i],
      forecast: useHw ? hw.values[i] : base[i],
    })),
  };
}
