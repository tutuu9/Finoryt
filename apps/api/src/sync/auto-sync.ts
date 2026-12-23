/**
 * Scheduled automatic sync (FIN-054, #50). An hourly job looks at every account with stored credentials, queues the
 * normal `sync.account` job for the ones that are due and reports failures to a linked Telegram account.
 *
 * The decision depends only on the stored run journal, so a missed or repeated tick changes nothing.
 * Overlapping runs are impossible: `SyncRunsService.start` relies on the index "SyncRun_one_active_per_account".
 */
import { HttpException } from '@nestjs/common';
import type { PrismaClient, SyncRun } from '@finoryt/database';
import type { Logger } from '@finoryt/integrations';
import type { ReminderSender } from '../calendar/reminders.js';
import { STALE_AFTER_MS, type SyncRunsService } from './sync.module.js';
import type { SyncSource } from './sync.service.js';

export const AUTO_SYNC_JOB = 'sync.schedule';
/** Hourly, away from the full hour. */
export const AUTO_SYNC_CRON = '17 * * * *';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * Days between two complete syncs: far below TRADE_HISTORY, so several failures in a row lose nothing.
 * MEXC is synced daily also because an asset bought and sold between two syncs can be missed.
 */
export const AUTO_SYNC_INTERVAL_DAYS: Readonly<Record<SyncSource, number>> = { OKX_EU: 7, BYBIT_EU: 7, MEXC: 1 };

/** The user usually starts the first sync by hand right after saving a key. */
const FIRST_SYNC_DELAY_MS = HOUR_MS;
/** One more attempt confirms that the exchange really rejects the key. */
const KEY_ATTEMPTS = 2;
const KEY_ERRORS: ReadonlySet<string> = new Set(['KEY_REJECTED', 'KEY_NOT_READ_ONLY']);

/** Exchange limits are per IP address, so accounts of one exchange start one after another. */
const MAX_PER_SOURCE = 5;
const SPACING_SECONDS = 5 * 60;

export type RunSummary = Pick<SyncRun, 'id' | 'status' | 'trigger' | 'startedAt' | 'finishedAt' | 'periodTo' | 'errorCode'>;

export interface SyncState {
  /** The queued or running run. */
  active: RunSummary | undefined;
  lastCompleteAt: Date | undefined;
  /** Runs with the current key since the last complete one that failed or missed a dataset, oldest first. */
  failures: RunSummary[];
}

/** Only a run that downloaded every dataset has a `periodTo`. */
const isComplete = (run: RunSummary): boolean => (run.status === 'SUCCEEDED' || run.status === 'PARTIAL') && run.periodTo !== null;
const isActive = (run: RunSummary): boolean => run.status === 'QUEUED' || run.status === 'RUNNING';

/** `runs`: oldest first. */
export function syncState(runs: readonly RunSummary[], keyStoredAt: Date): SyncState {
  const last = runs.findLastIndex(isComplete);
  return {
    active: runs.find(isActive),
    lastCompleteAt: runs[last]?.periodTo ?? undefined,
    failures: runs.slice(last + 1).filter((r) => !isActive(r) && r.startedAt > keyStoredAt),
  };
}

/** The exchange keeps rejecting the key: only a new key or a successful manual sync helps. */
export function isPaused({ failures }: SyncState): boolean {
  const latest = failures.slice(-KEY_ATTEMPTS);
  return latest.length === KEY_ATTEMPTS && latest.every((r) => KEY_ERRORS.has(r.errorCode ?? ''));
}

/** When the next scheduled sync may start; null while paused. */
export function nextSyncAt(source: SyncSource, keyStoredAt: Date, state: SyncState): Date | null {
  // A run abandoned by a crashed worker is released by the next start.
  if (state.active) return new Date(state.active.startedAt.getTime() + STALE_AFTER_MS);
  if (isPaused(state)) return null;
  const interval = AUTO_SYNC_INTERVAL_DAYS[source] * DAY_MS;
  const latest = state.failures.at(-1);
  if (latest) {
    const backoff = HOUR_MS * 4 ** (state.failures.length - 1); // 1 h, 4 h, 16 h, …
    return new Date((latest.finishedAt ?? latest.startedAt).getTime() + Math.min(backoff, interval));
  }
  return new Date(state.lastCompleteAt ? state.lastCompleteAt.getTime() + interval : keyStoredAt.getTime() + FIRST_SYNC_DELAY_MS);
}

export interface Candidate {
  id: string;
  userId: string;
  source: SyncSource;
  nextSyncAt: Date | null;
}

/** Accounts to queue now, the longest overdue first. The rest of a crowded exchange waits for the next tick. */
export function selectDue(candidates: readonly Candidate[], now: Date): (Candidate & { delaySeconds: number })[] {
  const queued = new Map<SyncSource, number>();
  return candidates
    .filter((c): c is Candidate & { nextSyncAt: Date } => c.nextSyncAt !== null && c.nextSyncAt <= now)
    .sort((a, b) => a.nextSyncAt.getTime() - b.nextSyncAt.getTime())
    .flatMap((c) => {
      const position = queued.get(c.source) ?? 0;
      queued.set(c.source, position + 1);
      return position < MAX_PER_SOURCE ? [{ ...c, delaySeconds: position * SPACING_SECONDS }] : [];
    });
}

export async function loadSyncState(prisma: PrismaClient, accountId: string, keyStoredAt: Date): Promise<SyncState> {
  const select = { id: true, status: true, trigger: true, startedAt: true, finishedAt: true, periodTo: true, errorCode: true } as const;
  const complete = await prisma.syncRun.findFirst({
    where: { accountId, origin: 'API', status: { in: ['SUCCEEDED', 'PARTIAL'] }, periodTo: { not: null } },
    orderBy: { startedAt: 'desc' },
    select,
  });
  const later = await prisma.syncRun.findMany({
    where: { accountId, origin: 'API', ...(complete && { startedAt: { gt: complete.startedAt } }) },
    orderBy: { startedAt: 'asc' },
    select,
  });
  return syncState(complete ? [complete, ...later] : later, keyStoredAt);
}

type NoticeKind = 'KEY_REJECTED' | 'KEY_NOT_READ_ONLY' | 'INCOMPLETE' | 'FAILED';

function noticeKind(run: RunSummary): NoticeKind {
  if (run.errorCode === 'KEY_REJECTED' || run.errorCode === 'KEY_NOT_READ_ONLY') return run.errorCode;
  return run.status === 'PARTIAL' ? 'INCOMPLETE' : 'FAILED';
}

const NOTICE: Record<NoticeKind, { pl: string; en: string }> = {
  KEY_REJECTED: { pl: 'giełda nie przyjmuje klucza API', en: 'the exchange does not accept the API key' },
  KEY_NOT_READ_ONLY: { pl: 'klucz API nie jest już tylko do odczytu', en: 'the API key is no longer read-only' },
  INCOMPLETE: { pl: 'nie udało się pobrać wszystkich danych', en: 'some data could not be downloaded' },
  FAILED: { pl: 'nie udało się pobrać danych', en: 'the data could not be downloaded' },
};

/** Account name and reason only: no amounts, keys or exchange messages (chats are stored on Telegram servers). */
export function noticeText(account: { label: string; source: string }, kind: NoticeKind, locale: 'pl' | 'en'): string {
  const pl = locale === 'pl';
  const lines = [pl ? `⚠️ Automatyczna synchronizacja „${account.label}”: ${NOTICE[kind].pl}.` : `⚠️ Automatic sync of “${account.label}”: ${NOTICE[kind].en}.`];
  if (!KEY_ERRORS.has(kind)) {
    lines.push(pl ? 'Finoryt spróbuje ponownie. Szczegóły są w aplikacji, w sekcji „Giełdy i klucze API”.' : 'Finoryt will try again. See “Exchanges and API keys” in the app for details.');
    return lines.join('\n');
  }
  if (kind === 'KEY_REJECTED' && account.source === 'MEXC') {
    lines.push(pl ? 'Klucze MEXC bez przypisanego adresu IP wygasają po 90 dniach.' : 'MEXC keys without a linked IP address expire after 90 days.');
  }
  lines.push(
    pl
      ? 'Utwórz nowy klucz tylko do odczytu i zapisz go w aplikacji Finoryt, nie na czacie. Bez działającego klucza automatyczna synchronizacja zostanie wstrzymana.'
      : 'Create a new read-only key and save it in the Finoryt app, not in this chat. Without a working key, automatic sync will be paused.',
  );
  return lines.join('\n');
}

export class AutoSyncService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly runs: Pick<SyncRunsService, 'start'>,
    /** null: no Telegram bot is configured. */
    private readonly sender: ReminderSender | null,
    private readonly logger: Logger = { info: () => undefined, warn: () => undefined },
    private readonly now: () => Date = () => new Date(),
  ) {}

  async tick(): Promise<{ queued: number; notified: number }> {
    const accounts = await this.prisma.exchangeAccount.findMany({
      where: { autoSync: true, source: { in: Object.keys(AUTO_SYNC_INTERVAL_DAYS) as SyncSource[] }, credential: { is: { revokedAt: null } } },
      select: { id: true, userId: true, source: true, label: true, credential: { select: { createdAt: true } } },
    });
    const candidates: Candidate[] = [];
    let notified = 0;
    for (const account of accounts) {
      if (!account.credential) continue;
      const source = account.source as SyncSource;
      const keyStoredAt = account.credential.createdAt;
      const state = await loadSyncState(this.prisma, account.id, keyStoredAt);
      candidates.push({ id: account.id, userId: account.userId, source, nextSyncAt: nextSyncAt(source, keyStoredAt, state) });
      if (await this.notify(account, state.failures)) notified++;
    }

    let queued = 0;
    for (const { id, userId, delaySeconds } of selectDue(candidates, this.now())) {
      try {
        await this.runs.start(userId, id, { trigger: 'SCHEDULE', delaySeconds });
        queued++;
      } catch (error) {
        // Started by the user, or removed, since the accounts were read; the next tick decides again.
        if (!(error instanceof HttpException)) throw error;
        this.logger.warn(`Scheduled sync not queued: ${(error.getResponse() as { code?: string }).code ?? error.name}`);
      }
    }
    return { queued, notified };
  }

  /** One message per series of failures and reason, claimed before sending like the tax reminders. */
  private async notify(account: { id: string; userId: string; source: string; label: string }, failures: readonly RunSummary[]): Promise<boolean> {
    const first = failures[0];
    const latest = failures.at(-1);
    // The result of a sync started by hand is already on the user's screen.
    if (!this.sender || !first || latest?.trigger !== 'SCHEDULE') return false;
    const links = await this.prisma.telegramLink.findMany({ where: { userId: account.userId, revokedAt: null } });
    if (links.length === 0) return false;

    const kind = noticeKind(latest);
    const claim = { userId: account.userId, key: `sync-failed:${first.id}:${kind}`, channel: 'telegram' };
    const { count } = await this.prisma.reminderDelivery.createMany({ data: [claim], skipDuplicates: true });
    if (count === 0) return false;

    let delivered = false;
    for (const link of links) {
      try {
        await this.sender.send(link.telegramUserId, noticeText(account, kind, link.locale === 'en' ? 'en' : 'pl'));
        delivered = true;
      } catch {
        this.logger.warn('A sync failure notice could not be sent; the next tick tries again.');
      }
    }
    if (!delivered) await this.prisma.reminderDelivery.deleteMany({ where: claim });
    return delivered;
  }
}
