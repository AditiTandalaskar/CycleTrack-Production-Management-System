/** Output forecast: calendar helpers, both models, MAPE, the backtest and abnormal days. */
import { describe, expect, it } from 'vitest';
import {
  backtest,
  buildForecast,
  fitHoltWinters,
  forecastHoltWinters,
  mape,
  median,
  nextWorkingDays,
  seasonalNaive,
  separateAbnormalDays,
  workingDaysBetween,
  type DailyPoint,
} from '../server/forecast.ts';

/** n working days (Mon–Sat) starting Monday 2026-06-01, value from a function of the day number. */
function series(n: number, value: (i: number, weekday: number) => number): DailyPoint[] {
  return nextWorkingDays('2026-05-31', n).map((date, i) => ({
    date,
    value: value(i, new Date(`${date}T00:00:00Z`).getUTCDay()),
  }));
}

describe('working-day calendar', () => {
  it('skips Sundays', () => {
    // Sat 5 Dec → Mon 7 Dec, Tue 8 Dec (Sun 6 Dec skipped)
    expect(nextWorkingDays('2026-12-05', 2)).toEqual(['2026-12-07', '2026-12-08']);
    // Sat 5 Dec → Tue 8 Dec = Mon + Tue = 2 working days
    expect(workingDaysBetween('2026-12-05', '2026-12-08')).toBe(2);
  });
});

describe('baseline: same weekday last week', () => {
  it('copies the most recent value of the same weekday', () => {
    // one week: Mon 10, Tue 20, … Sat 60
    const week = series(6, (i) => (i + 1) * 10);
    // next Monday and Tuesday → 10 and 20
    expect(seasonalNaive(week, ['2026-06-08', '2026-06-09'])).toEqual([10, 20]);
  });
});

describe('MAPE', () => {
  it('is the average percentage miss', () => {
    // 100 predicted 90 → 10%; 200 predicted 220 → 10%; average 10%
    expect(mape([100, 200], [90, 220])).toBe(10);
  });

  it('skips days with zero actual output and is blank with nothing to score', () => {
    expect(mape([0, 100], [5, 110])).toBe(10);
    expect(mape([0], [5])).toBeNull();
  });
});

describe('Holt-Winters', () => {
  const params = { alpha: 0.3, beta: 0.1, gamma: 0.2, phi: 0.9 };

  it('repeats a perfectly steady weekly pattern exactly', () => {
    // every Monday 800, every other day 1000, for 4 weeks
    const history = series(24, (_i, wd) => (wd === 1 ? 800 : 1000));
    const next = nextWorkingDays(history[history.length - 1].date, 6);
    // the model's one-day-ahead error is 0 every day, so nothing changes and it repeats the pattern
    expect(forecastHoltWinters(fitHoltWinters(history, params), next, params.phi)).toEqual([800, 1000, 1000, 1000, 1000, 1000]);
  });

  it('never forecasts below zero', () => {
    // output falling fast towards zero
    const history = series(24, (i) => Math.max(0, 2400 - i * 100));
    const next = nextWorkingDays(history[history.length - 1].date, 6);
    for (const v of forecastHoltWinters(fitHoltWinters(history, params), next, params.phi)) {
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it('beats the baseline when output is rising steadily', () => {
    // +10 pieces every working day; "same weekday last week" is always 60 pieces behind
    const bt = backtest(series(60, (i) => 1000 + 10 * i));
    expect(bt.holt_winters_mape!).toBeLessThan(bt.baseline_mape!);
  });
});

describe('backtest', () => {
  it('tests whole weeks, keeping at least 3 weeks to learn from', () => {
    // 30 days: week 5 learns from 24 days, week 4 learns from 18, week 3 would have only 12 → stop
    const bt = backtest(series(30, () => 1000));
    expect(bt.weeks_tested).toBe(2);
    expect(bt.days_tested).toBe(12);
    // a flat series is predicted perfectly by both models
    expect(bt.baseline_mape).toBe(0);
    expect(bt.holt_winters_mape).toBe(0);
  });
});

describe('abnormal days', () => {
  it('leaves out days below half of the median day', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    // median 1000 → limit 500: 499 is left out, 500 stays
    const days = series(5, (i) => [1000, 1000, 499, 500, 1000][i]);
    const { normal, left_out } = separateAbnormalDays(days);
    expect(left_out.map((d) => d.value)).toEqual([499]);
    expect(normal).toHaveLength(4);
  });
});

describe('buildForecast', () => {
  it('needs 24 normal working days', () => {
    const r = buildForecast(series(23, () => 1000), '2026-12-31');
    expect(r).toMatchObject({ status: 'not_enough_data', working_days_available: 23, working_days_needed: 24 });
    expect(buildForecast(series(24, () => 1000), '2026-12-31').status).toBe('ok');
  });

  it('does not count abnormal days towards the 24', () => {
    // 24 days, but one is a near-shutdown day
    const r = buildForecast(series(24, (i) => (i === 10 ? 50 : 1000)), '2026-12-31');
    expect(r).toMatchObject({ status: 'not_enough_data', working_days_available: 23 });
    expect(r.days_left_out.map((d) => d.value)).toEqual([50]);
  });

  it('leaves out today (entries not complete) and forecasts the next 6 working days', () => {
    const history = series(30, () => 1000);
    const lastDay = history[history.length - 1].date; // a working day
    const withToday = [...history, { date: nextWorkingDays(lastDay, 1)[0], value: 10 }];
    const r = buildForecast(withToday, lastDay);
    if (r.status !== 'ok') throw new Error('expected a forecast');
    expect(r.days_left_out).toEqual([]);
    expect(r.forecast.map((f) => f.date)).toEqual(nextWorkingDays(lastDay, 6));
    expect(r.forecast.every((f) => f.forecast === 1000)).toBe(true);
  });

  it('uses the model with the lower backtest error', () => {
    const rising = buildForecast(series(60, (i) => 1000 + 10 * i), '2026-12-31');
    if (rising.status !== 'ok') throw new Error('expected a forecast');
    expect(rising.chosen_model).toBe('holt_winters');
    expect(rising.typical_error_percent).toBe(rising.backtest.holt_winters_mape);
    expect(rising.forecast.map((f) => f.forecast)).toEqual(rising.forecast.map((f) => f.holt_winters));
  });
});
