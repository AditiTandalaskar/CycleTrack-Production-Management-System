import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { NumberCheckResult } from '../types.ts';

/** Shows the AI number check result above a report. */
export function NumberCheckNote({ check, sections }: { check: NumberCheckResult; sections: string }) {
  const notFound = check.unmatched.length;
  const explanation = (
    <p className="mt-1 text-xs opacity-90">
      AI number check: every number in the {sections} is compared with the system's own calculations. A number it
      cannot find may be wrong, so check it before sharing. Suggestions and actions are ideas, so they are not checked.
    </p>
  );

  if (notFound === 0) {
    return (
      <div
        role="status"
        className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200"
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {check.numbers_checked === 0
            ? 'No numbers to check in this report.'
            : `All ${check.numbers_checked} numbers match the system's data.`}
        </div>
        {explanation}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200"
    >
      <div className="flex items-center gap-2 text-sm font-semibold">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        {notFound} of {check.numbers_checked} numbers were not found in the system's data (highlighted below).
      </div>
      {explanation}
      <ul className="mt-2 space-y-1 text-xs">
        {check.unmatched.map((u, idx) => (
          <li key={idx}>
            <span className="font-mono font-bold">“{u.raw}”</span> in: <span className="italic">{u.sentence}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Renders text with the numbers that failed the check marked in amber. */
export function CheckedText({ text, check }: { text: string; check: NumberCheckResult | undefined }) {
  const raws = Array.from(new Set((check?.unmatched ?? []).map((u) => u.raw))).filter(Boolean);
  if (raws.length === 0) return <>{text}</>;
  const re = new RegExp(`(?<![\\w.,])(${raws.map(escapeRegExp).join('|')})(?![\\w]|[.,]\\d)`, 'g');
  const parts = text.split(re);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark
            key={idx}
            title="Not found in the system's data"
            className="px-0.5 rounded bg-amber-200 dark:bg-amber-700/60 text-inherit"
          >
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </>
  );
}
