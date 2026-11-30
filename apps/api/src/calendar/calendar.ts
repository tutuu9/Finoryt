/**
 * Tax calendar for the crypto part of PIT-38 (#37). Deadlines come from the rule-set metadata, which records
 * them from the official source per year — they are never derived by a generic "next business day" rule.
 * Dates are calendar dates in Europe/Warsaw.
 */
import { ruleSetForYear } from '@finoryt/tax-engine';

export type CalendarEventKind = 'DOWNLOAD_STATEMENTS' | 'REVIEW_OPERATIONS' | 'FILING_OPENS' | 'FILING_DEADLINE' | 'PAYMENT_DEADLINE';

export interface CalendarEvent {
  kind: CalendarEventKind;
  taxYear: number;
  date: string; // YYYY-MM-DD, Europe/Warsaw
  /** Whether the date was confirmed from the official source for this year. */
  verified: boolean;
}

export const DEFAULT_OFFSETS = [30, 7, 1] as const;

const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function calendarFor(taxYear: number): CalendarEvent[] {
  const rs = ruleSetForYear(taxYear);
  if (!rs) return [];
  const { filingFrom, filingTo, paymentBy, verified } = rs.deadlines;
  return [
    // Exchanges' annual statements are usually complete in January; download early, before the window opens.
    { kind: 'DOWNLOAD_STATEMENTS', taxYear, date: `${taxYear + 1}-01-15`, verified: true },
    { kind: 'FILING_OPENS', taxYear, date: filingFrom, verified },
    { kind: 'REVIEW_OPERATIONS', taxYear, date: addDays(filingTo, -30), verified: true },
    { kind: 'FILING_DEADLINE', taxYear, date: filingTo, verified },
    { kind: 'PAYMENT_DEADLINE', taxYear, date: paymentBy, verified },
  ];
}

export interface DueReminder {
  event: CalendarEvent;
  daysBefore: number;
  /** Stable key so each reminder is delivered once. */
  key: string;
}

/** Reminders due today: events exactly `offset` days ahead (0 = today) that were not sent yet. */
export function dueReminders(events: readonly CalendarEvent[], today: string, offsets: readonly number[], alreadySent: ReadonlySet<string>): DueReminder[] {
  const due: DueReminder[] = [];
  for (const event of events) {
    const left = daysBetween(today, event.date);
    for (const offset of new Set([...offsets, 0])) {
      if (left !== offset) continue;
      const key = `${event.taxYear}:${event.kind}:${offset}`;
      if (!alreadySent.has(key)) due.push({ event, daysBefore: offset, key });
    }
  }
  return due;
}
