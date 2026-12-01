import { describe, expect, it } from 'vitest';
import { calendarIcs } from '../lib/calendar-ics.js';

const createdAt = new Date('2027-01-02T03:04:05.678Z');

describe('calendarIcs', () => {
  it('exports distinct all-day events on the supplied dates and marks unverified deadlines', () => {
    const events = [
      { kind: 'FILING_DEADLINE', date: '2027-03-28', title: 'PIT-38 2026 — Termin złożenia', unverifiedNote: 'Termin niepotwierdzony' },
      { kind: 'PAYMENT_DEADLINE', date: '2027-03-28', title: 'PIT-38 2026 — Payment deadline' },
    ];

    expect(calendarIcs(2026, events, createdAt).split('\r\n')).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Finoryt//PIT-38 Calendar//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:finoryt-pit38-2026-FILING_DEADLINE@finoryt',
      'DTSTAMP:20270102T030405Z',
      'DTSTART;VALUE=DATE:20270328',
      'SUMMARY:PIT-38 2026 — Termin złożenia',
      'TRANSP:TRANSPARENT',
      'STATUS:TENTATIVE',
      'DESCRIPTION:Termin niepotwierdzony',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:finoryt-pit38-2026-PAYMENT_DEADLINE@finoryt',
      'DTSTAMP:20270102T030405Z',
      'DTSTART;VALUE=DATE:20270328',
      'SUMMARY:PIT-38 2026 — Payment deadline',
      'TRANSP:TRANSPARENT',
      'STATUS:CONFIRMED',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
  });

  it('escapes text values and folds long lines by UTF-8 byte length', () => {
    const prefix = 'ż'.repeat(42);
    const file = calendarIcs(2026, [{ kind: 'REVIEW_OPERATIONS', date: '2027-03-28', title: `${prefix}, a; b\\c\r\nnext` }], createdAt);
    const lines = file.split('\r\n');

    expect(lines.some((line) => line.startsWith(' '))).toBe(true);
    expect(lines.every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true);
    expect(file.replaceAll('\r\n ', '')).toContain(`SUMMARY:${prefix}\\, a\\; b\\\\c\\nnext\r\n`);
  });
});
