import { describe, expect, it } from 'vitest';
import { calendarFor, dueReminders } from '../src/calendar/calendar.js';
import { reminderText } from '../src/calendar/reminders.js';

describe('calendarFor', () => {
  it('2025 deadlines come from the verified rule set', () => {
    const c = calendarFor(2025);
    expect(c.find((e) => e.kind === 'FILING_DEADLINE')).toMatchObject({ date: '2026-04-30', verified: true });
    expect(c.find((e) => e.kind === 'FILING_OPENS')?.date).toBe('2026-02-15');
    expect(c.find((e) => e.kind === 'REVIEW_OPERATIONS')?.date).toBe('2026-03-31');
  });
  it('2026 deadlines are flagged unverified; unsupported years have none', () => {
    expect(calendarFor(2026).find((e) => e.kind === 'PAYMENT_DEADLINE')).toMatchObject({ date: '2027-04-30', verified: false });
    expect(calendarFor(2030)).toEqual([]);
  });
});

describe('dueReminders', () => {
  const events = calendarFor(2026);
  it('fires at each offset and on the day itself, once', () => {
    expect(dueReminders(events, '2027-03-31', [30, 7, 1], new Set()).map((r) => r.key).sort()).toEqual(['2026:FILING_DEADLINE:30', '2026:PAYMENT_DEADLINE:30', '2026:REVIEW_OPERATIONS:0']);
    expect(dueReminders(events, '2027-04-30', [30, 7, 1], new Set(['2026:FILING_DEADLINE:0'])).map((r) => r.key)).toEqual(['2026:PAYMENT_DEADLINE:0']);
    expect(dueReminders(events, '2027-04-10', [30, 7, 1], new Set())).toEqual([]);
  });
  it('reminder text has no amounts and warns about unverified dates', () => {
    const [r] = dueReminders(events, '2027-04-23', [7], new Set());
    const text = reminderText(r!, 'pl', 3);
    expect(text).toContain('Za 7 dn. (2027-04-30)');
    expect(text).toContain('niepotwierdzony');
    expect(text).toContain('Do sprawdzenia: 3');
  });
});
