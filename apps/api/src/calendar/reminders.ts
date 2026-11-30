/**
 * Daily tax reminders via the Telegram bot (#48). Idempotent: each reminder is claimed in
 * ReminderDelivery (unique per user/key/channel) before sending; a failed send releases the claim.
 * Messages never contain amounts.
 */
import type { PrismaClient } from '@finoryt/database';
import { warsawLocalDate } from '@finoryt/shared';
import { defaultTaxYear } from '../bot/services.js';
import { calendarFor, DEFAULT_OFFSETS, dueReminders, type CalendarEventKind, type DueReminder } from './calendar.js';

export const REMINDERS_JOB = 'reminders.daily';

export interface ReminderSender {
  send(telegramUserId: bigint, text: string): Promise<void>;
}

const TEXT: Record<CalendarEventKind, { pl: string; en: string }> = {
  DOWNLOAD_STATEMENTS: { pl: 'pobierz roczne wyciągi z giełd i banków oraz zsynchronizuj konta', en: 'download annual statements from exchanges and banks and sync your accounts' },
  FILING_OPENS: { pl: 'otwiera się okno składania PIT-38', en: 'the PIT-38 filing window opens' },
  REVIEW_OPERATIONS: { pl: 'sprawdź operacje oczekujące na decyzję i przelicz PIT-38', en: 'review pending operations and recalculate PIT-38' },
  FILING_DEADLINE: { pl: 'termin złożenia PIT-38', en: 'PIT-38 filing deadline' },
  PAYMENT_DEADLINE: { pl: 'termin zapłaty podatku', en: 'tax payment deadline' },
};

export function reminderText(r: DueReminder, locale: 'pl' | 'en', reviewCount: number): string {
  const when =
    r.daysBefore === 0 ? (locale === 'pl' ? 'Dziś' : 'Today') : locale === 'pl' ? `Za ${r.daysBefore} dn. (${r.event.date})` : `In ${r.daysBefore} day(s) (${r.event.date})`;
  const lines = [`⏰ PIT-38 ${r.event.taxYear}: ${when} — ${TEXT[r.event.kind][locale]}.`];
  if (!r.event.verified) lines.push(locale === 'pl' ? 'Termin niepotwierdzony — sprawdź na podatki.gov.pl.' : 'Date not yet confirmed — check podatki.gov.pl.');
  if (reviewCount > 0) lines.push(locale === 'pl' ? `Do sprawdzenia: ${reviewCount}` : `To review: ${reviewCount}`);
  return lines.join('\n');
}

export class ReminderService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly sender: ReminderSender,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async runDaily(): Promise<{ sent: number; failed: number }> {
    const today = warsawLocalDate(this.now());
    const links = await this.prisma.telegramLink.findMany({ where: { revokedAt: null, remindersEnabled: true } });
    let sent = 0;
    let failed = 0;
    for (const link of links) {
      const year = link.taxYear ?? defaultTaxYear(this.now());
      const delivered = await this.prisma.reminderDelivery.findMany({ where: { userId: link.userId, channel: 'telegram' }, select: { key: true } });
      const due = dueReminders(calendarFor(year), today, link.reminderOffsets.length ? link.reminderOffsets : [...DEFAULT_OFFSETS], new Set(delivered.map((d) => d.key)));
      for (const reminder of due) {
        try {
          await this.prisma.reminderDelivery.create({ data: { userId: link.userId, key: reminder.key, channel: 'telegram' } });
        } catch {
          continue; // already claimed by a parallel run
        }
        const reviewCount = await this.prisma.classification.count({
          where: { supersededAt: null, reviewStatus: 'NEEDS_REVIEW', event: { userId: link.userId, status: 'ACTIVE', localDate: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) } } },
        });
        try {
          await this.sender.send(link.telegramUserId, reminderText(reminder, link.locale === 'en' ? 'en' : 'pl', reviewCount));
          sent++;
        } catch {
          failed++;
          await this.prisma.reminderDelivery.deleteMany({ where: { userId: link.userId, key: reminder.key, channel: 'telegram' } });
        }
      }
    }
    return { sent, failed };
  }
}
