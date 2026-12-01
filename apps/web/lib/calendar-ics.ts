interface CalendarExportEvent {
  kind: string;
  date: string; // YYYY-MM-DD in Europe/Warsaw, as received from the calendar API.
  title: string;
  unverifiedNote?: string;
}

const encoder = new TextEncoder();

function escapeText(value: string): string {
  return value.replaceAll('\\', '\\\\').replace(/\r\n?|\n/g, '\\n').replaceAll(',', '\\,').replaceAll(';', '\\;');
}

function foldLine(line: string): string {
  let folded = '';
  let bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (bytes + size > 75) {
      folded += '\r\n ';
      bytes = 1;
    }
    folded += character;
    bytes += size;
  }
  return folded;
}

export function calendarIcs(taxYear: number, events: readonly CalendarExportEvent[], createdAt = new Date()): string {
  const timestamp = `${createdAt.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Finoryt//PIT-38 Calendar//EN', 'CALSCALE:GREGORIAN'];

  for (const { kind, date, title, unverifiedNote } of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeText(`finoryt-pit38-${taxYear}-${kind}@finoryt`)}`,
      `DTSTAMP:${timestamp}`,
      // RFC 5545 treats a DATE with no end as one full day, independent of the importer's timezone.
      `DTSTART;VALUE=DATE:${date.replaceAll('-', '')}`,
      `SUMMARY:${escapeText(title)}`,
      'TRANSP:TRANSPARENT',
      `STATUS:${unverifiedNote === undefined ? 'CONFIRMED' : 'TENTATIVE'}`,
    );
    if (unverifiedNote !== undefined) lines.push(`DESCRIPTION:${escapeText(unverifiedNote)}`);
    lines.push('END:VEVENT');
  }

  return [...lines, 'END:VCALENDAR', ''].map(foldLine).join('\r\n');
}
