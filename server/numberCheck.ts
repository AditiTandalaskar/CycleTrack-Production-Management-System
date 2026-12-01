/**
 * AI number check.
 *
 * Gemini is told to use only the numbers in the data we send it, but a
 * language model can still round wrongly, mix up two machines, or work out a
 * figure of its own. This check reads every number in the AI's factual text
 * and looks for it in the snapshot the system calculated (the same snapshot
 * that was sent to Gemini). Numbers it cannot find are listed as a warning on
 * the page; the report itself is still shown.
 *
 * Rules:
 *  - A number matches when it equals a snapshot value after rounding to the
 *    decimals the AI wrote ("87.5%" matches 87.46; "87%" matches 87.46).
 *  - Minutes in the snapshot also match when written as hours (210 → 3.5).
 *  - Negative changes match when written without the sign ("down 120").
 *  - Not checked: dates, months and years; machine, part and operation codes
 *    (CNC-02, OP-10); ordinals (1st, 2nd); small counting words 0–3 such as
 *    "2 to 3 actions"; plant facts given in the prompt (8 h, 12 h shifts).
 *  - Only factual sections are checked. Suggestions and next-shift actions
 *    contain targets and ideas, not facts, so they are skipped.
 *
 * Pure functions (no database), so they are easy to test.
 */

export interface ExtractedNumber {
  /** The number as written, e.g. "1,250" or "87.5%". */
  raw: string;
  value: number;
  decimals: number;
  isPercent: boolean;
}

export interface NumberCheckResult {
  numbers_checked: number;
  numbers_matched: number;
  unmatched: Array<{ raw: string; sentence: string }>;
}

/** Facts stated in the report prompts themselves (8 productive hours, 12-hour shifts). */
export const PROMPT_CONSTANTS = [8, 12];

/** Integers up to this size are usually counting words, not measurements. */
const SMALL_COUNT_LIMIT = 3;

const MONTHS =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

/** Blank out tokens whose digits are not measurements. */
function stripNonMeasurements(text: string): string {
  return (
    text
      // ISO dates and month keys: 2026-11-30, 2026-11
      .replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, ' ')
      // Month names are matched with a capital letter only, so the verb "may" is not a month.
      // "30 Nov 2026", "November 2026", "Nov 30, 2026"
      .replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTHS}\\.?(?:,?\\s+\\d{4})?\\b`, 'g'), ' ')
      .replace(new RegExp(`\\b${MONTHS}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,\\s*\\d{4})?\\b`, 'g'), ' ')
      .replace(new RegExp(`\\b${MONTHS}\\.?,?\\s+\\d{4}\\b`, 'g'), ' ')
      // Codes: CNC-02, VMC1, OP-10, MMF-02, CNC-02/OP-20
      .replace(/\b[A-Z]{2,}[-_]?\d+[A-Za-z0-9-]*\b/g, ' ')
      // Plant name used in the prompts
      .replace(/\bPlant\s+\d+\b/gi, ' ')
      // Ordinals: 1st, 2nd, 3rd, 4th
      .replace(/\b\d+(?:st|nd|rd|th)\b/gi, ' ')
  );
}

export function extractNumbers(text: string): ExtractedNumber[] {
  const cleaned = stripNonMeasurements(text);
  const out: ExtractedNumber[] = [];
  // 1,23,456 or 1,234,567 or 1234 or 12.5, optionally followed by %
  const re = /(?<![\w.])(\d{1,3}(?:,\d{2,3})+|\d+)(\.\d+)?(\s?%|\s?percent\b)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    const intPart = m[1].replace(/,/g, '');
    const frac = m[2] ?? '';
    const value = Number(intPart + frac);
    if (!Number.isFinite(value)) continue;
    const decimals = frac ? frac.length - 1 : 0;
    const isPercent = Boolean(m[3]);
    if (!isPercent && decimals === 0 && value <= SMALL_COUNT_LIMIT) continue;
    // Years written alone ("in 2026")
    if (!isPercent && decimals === 0 && value >= 1900 && value <= 2100 && !m[1].includes(',')) continue;
    out.push({ raw: m[0].trim(), value, decimals, isPercent });
  }
  return out;
}

/** Every number the system calculated, plus the forms a report may write them in. */
export function collectKnownNumbers(snapshot: unknown, extra: number[] = PROMPT_CONSTANTS): number[] {
  const known = new Set<number>(extra);
  const add = (v: number) => {
    known.add(v);
    known.add(Math.abs(v));
  };
  const walk = (node: unknown, key: string) => {
    if (typeof node === 'number' && Number.isFinite(node)) {
      add(node);
      if (/minute|_min$|_min_/.test(key)) add(node / 60);
      return;
    }
    if (typeof node === 'string') {
      // Free text such as operator notes may be quoted in the report.
      if (key === 'source_signature') return;
      for (const n of extractNumbers(node)) add(n.value);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, key);
      return;
    }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) walk(v, k);
    }
  };
  walk(snapshot, '');
  return Array.from(known);
}

export function numberMatches(n: ExtractedNumber, known: number[]): boolean {
  const tolerance = 0.5 * 10 ** -n.decimals + 1e-9;
  return known.some((v) => Math.abs(n.value - v) <= tolerance);
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Check the factual sentences of a report against the snapshot it was written from. */
export function checkReportNumbers(factualTexts: string[], snapshot: unknown): NumberCheckResult {
  const known = collectKnownNumbers(snapshot);
  let checked = 0;
  let matched = 0;
  const unmatched: NumberCheckResult['unmatched'] = [];
  for (const text of factualTexts) {
    if (typeof text !== 'string') continue;
    for (const sentence of splitSentences(text)) {
      for (const n of extractNumbers(sentence)) {
        checked += 1;
        if (numberMatches(n, known)) {
          matched += 1;
        } else {
          unmatched.push({ raw: n.raw, sentence: sentence.length > 220 ? `${sentence.slice(0, 217)}…` : sentence });
        }
      }
    }
  }
  return { numbers_checked: checked, numbers_matched: matched, unmatched };
}

/** The parts of a daily report that state facts. Next-shift actions are ideas, so they are skipped. */
export function dailyFactualTexts(report: { headline?: string; summary_lines?: string[] }): string[] {
  return [report.headline ?? '', ...(report.summary_lines ?? [])];
}

/** The parts of a monthly report that state facts. Fixes and growth suggestions are skipped. */
export function monthlyFactualTexts(report: {
  executive_summary?: string;
  what_went_well?: string[];
  what_went_wrong?: string[];
  downtime_root_causes?: Array<{ impact_summary?: string }>;
}): string[] {
  return [
    report.executive_summary ?? '',
    ...(report.what_went_well ?? []),
    ...(report.what_went_wrong ?? []),
    ...(report.downtime_root_causes ?? []).map((r) => r.impact_summary ?? ''),
  ];
}
