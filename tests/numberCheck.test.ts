/** AI number check: real numbers pass, made-up numbers are caught. */
import { describe, expect, it } from 'vitest';
import {
  checkReportNumbers,
  collectKnownNumbers,
  dailyFactualTexts,
  extractNumbers,
  monthlyFactualTexts,
} from '../server/numberCheck.ts';

const snapshot = {
  date: '2026-11-10',
  source_signature: '2:768:650:12:100.00:2026-12-01 03:48:58',
  summary: {
    total_target: 768,
    total_good_output: 650,
    total_rejects: 12,
    overall_production_efficiency: 84.64,
    overall_reject_rate: 1.81,
    total_downtime_minutes: 210,
    machines_active: 1,
  },
  deltas: { good_output_delta: -120 },
  notable_notes: [{ note: 'Insert changed after 450 pcs' }],
};

describe('reading numbers from text', () => {
  it('reads plain, comma, Indian-comma, decimal and percent numbers', () => {
    expect(extractNumbers('Made 1,23,456 parts at 87.5 percent and 1,200 more at 91%').map((n) => n.raw)).toEqual([
      '1,23,456',
      '87.5 percent',
      '1,200',
      '91%',
    ]);
  });

  it('ignores dates, years, codes, ordinals and small counting words', () => {
    const text =
      'On 2026-11-10 (10 Nov 2026, November 2026) CNC-02 ran OP-10 on Plant 1 in the 3rd shift; 2 to 3 actions in 2026.';
    expect(extractNumbers(text)).toEqual([]);
  });

  it('does not treat the word "may" as a month', () => {
    expect(extractNumbers('Output may 20 percent drop').map((n) => n.raw)).toEqual(['20 percent']);
  });
});

describe('numbers the system knows', () => {
  const known = collectKnownNumbers(snapshot);

  it('includes minutes written as hours, changes without their sign, and numbers in notes', () => {
    expect(known).toContain(3.5); // 210 min
    expect(known).toContain(120); // −120 written as "down 120"
    expect(known).toContain(450); // from the operator note
  });

  it('ignores the data fingerprint', () => {
    expect(known).not.toContain(768.65);
    expect(known).not.toContain(3);
  });
});

describe('checking a report', () => {
  it('passes a report that uses only real numbers, allowing rounding', () => {
    const r = checkReportNumbers(
      [
        'Plant made 650 good parts against 768, an efficiency of 84.64%.',
        'Efficiency was about 85%, rejects were 12 (1.8%), and downtime was 3.5 hours.',
        'Output was down 120 parts from last month.',
      ],
      snapshot
    );
    expect(r.unmatched).toEqual([]);
    expect(r.numbers_checked).toBe(8);
    expect(r.numbers_matched).toBe(8);
  });

  it('catches made-up numbers and a wrong rounding', () => {
    const r = checkReportNumbers(
      ['Output rose 37.4% to 9,999 pieces.', 'Efficiency was 84.7%.'],
      snapshot
    );
    // 84.64 rounds to 84.6, not 84.7
    expect(r.unmatched.map((u) => u.raw)).toEqual(['37.4%', '9,999', '84.7%']);
    expect(r.unmatched[0].sentence).toBe('Output rose 37.4% to 9,999 pieces.');
  });

  it('allows the plant facts from the prompt (8 productive hours, 12-hour shifts)', () => {
    expect(checkReportNumbers(['Each 12-hour shift has 8 productive hours.'], snapshot).unmatched).toEqual([]);
  });
});

describe('which parts of a report are checked', () => {
  it('daily: headline and summary lines, not next-shift actions', () => {
    expect(
      dailyFactualTexts({ headline: 'H', summary_lines: ['A', 'B'], priority_actions: ['Cut setup by 20%'] } as never)
    ).toEqual(['H', 'A', 'B']);
  });

  it('monthly: summary, wins, issues and downtime impact, not fixes or growth ideas', () => {
    expect(
      monthlyFactualTexts({
        executive_summary: 'S',
        what_went_well: ['W'],
        what_went_wrong: ['X'],
        downtime_root_causes: [{ impact_summary: 'I', recommended_fix: 'Aim for 50% less' }],
        growth_suggestions: [{ expected_impact: '15% more output' }],
      } as never)
    ).toEqual(['S', 'W', 'X', 'I']);
  });
});
