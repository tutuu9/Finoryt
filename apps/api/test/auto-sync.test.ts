/** When is an account synced automatically, and what is the user told (#50)? */
import { describe, expect, it } from 'vitest';
import { TRADE_HISTORY } from '@finoryt/integrations';
import { AUTO_SYNC_INTERVAL_DAYS, isPaused, nextSyncAt, noticeText, selectDue, syncState, type RunSummary } from '../src/sync/auto-sync.js';

const at = (time: string): Date => new Date(`${time}:00Z`);
const KEY_STORED = at('2026-12-01T10:00');

let n = 0;
const run = (started: string, data: Partial<RunSummary>): RunSummary => ({ id: `run-${++n}`, status: 'SUCCEEDED', trigger: 'SCHEDULE', startedAt: at(started), finishedAt: at(started), periodTo: null, errorCode: null, ...data });
const complete = (time: string, status: 'SUCCEEDED' | 'PARTIAL' = 'SUCCEEDED') => run(time, { status, periodTo: at(time) });
const incomplete = (time: string) => run(time, { status: 'PARTIAL' });
const failed = (time: string, errorCode = 'EXCHANGE_ERROR') => run(time, { status: 'FAILED', errorCode });

const next = (source: 'OKX_EU' | 'BYBIT_EU' | 'MEXC', runs: RunSummary[], keyStoredAt = KEY_STORED) => nextSyncAt(source, keyStoredAt, syncState(runs, keyStoredAt));

describe('automatic sync schedule', () => {
  it('leaves room for several failed attempts before any exchange forgets a trade', () => {
    for (const [source, { days }] of Object.entries(TRADE_HISTORY)) {
      expect(AUTO_SYNC_INTERVAL_DAYS[source as keyof typeof TRADE_HISTORY] * 4).toBeLessThan(days ?? Infinity);
    }
  });

  it('gives the user an hour to start the first sync by hand', () => {
    expect(next('MEXC', [])).toEqual(at('2026-12-01T11:00'));
  });

  it('follows the interval of the source after a complete sync, also one with unreadable records', () => {
    expect(next('MEXC', [complete('2026-12-10T10:00')])).toEqual(at('2026-12-11T10:00'));
    expect(next('OKX_EU', [complete('2026-12-10T10:00', 'PARTIAL')])).toEqual(at('2026-12-17T10:00'));
    expect(next('BYBIT_EU', [failed('2026-12-09T10:00'), complete('2026-12-10T10:00')])).toEqual(at('2026-12-17T10:00'));
  });

  it('retries failed and incomplete syncs with a growing delay, never later than the interval', () => {
    const runs = [complete('2026-12-10T10:00'), failed('2026-12-11T10:00')];
    expect(next('OKX_EU', runs)).toEqual(at('2026-12-11T11:00'));
    runs.push(incomplete('2026-12-11T11:00'));
    expect(next('OKX_EU', runs)).toEqual(at('2026-12-11T15:00'));
    runs.push(failed('2026-12-11T15:00'));
    expect(next('OKX_EU', runs)).toEqual(at('2026-12-12T07:00'));
    runs.push(failed('2026-12-12T07:00'));
    expect(next('OKX_EU', runs)).toEqual(at('2026-12-14T23:00'));
    expect(next('MEXC', runs)).toEqual(at('2026-12-13T07:00'));
  });

  it('waits for an active run, but not for one that a crashed worker left behind', () => {
    const active = run('2026-12-11T10:00', { status: 'RUNNING', finishedAt: null });
    expect(next('MEXC', [complete('2026-12-01T12:00'), active])).toEqual(at('2026-12-11T12:00'));
  });

  it('stops after the exchange rejected the key twice in a row', () => {
    const runs = [complete('2026-12-10T10:00'), failed('2026-12-11T10:00', 'KEY_REJECTED')];
    expect(next('MEXC', runs)).toEqual(at('2026-12-11T11:00'));
    runs.push(failed('2026-12-11T11:00', 'KEY_REJECTED'));
    expect(next('MEXC', runs)).toBeNull();
    expect(isPaused(syncState(runs, KEY_STORED))).toBe(true);

    // A new key or a successful manual sync resumes it.
    expect(next('MEXC', runs, at('2026-12-15T10:00'))).toEqual(at('2026-12-11T10:00'));
    expect(next('MEXC', [...runs, complete('2026-12-15T10:00')])).toEqual(at('2026-12-16T10:00'));
  });

  it('a rejection between other errors does not stop it', () => {
    expect(isPaused(syncState([failed('2026-12-11T10:00', 'KEY_REJECTED'), failed('2026-12-11T11:00'), failed('2026-12-11T15:00', 'KEY_REJECTED')], KEY_STORED))).toBe(false);
  });
});

describe('selectDue', () => {
  const NOW = at('2026-12-20T10:17');
  const candidate = (id: string, source: 'OKX_EU' | 'MEXC', due: string | null) => ({ id, userId: 'u', source, nextSyncAt: due === null ? null : at(due) });

  it('takes due accounts only, the longest overdue first', () => {
    const due = selectDue([candidate('today', 'MEXC', '2026-12-20T10:17'), candidate('later', 'MEXC', '2026-12-20T10:18'), candidate('paused', 'MEXC', null), candidate('old', 'MEXC', '2026-12-18T10:00')], NOW);
    expect(due.map((d) => d.id)).toEqual(['old', 'today']);
  });

  it('spreads the accounts of one exchange and leaves the rest for the next tick', () => {
    const many = Array.from({ length: 8 }, (_, i) => candidate(`m${i}`, 'MEXC', `2026-12-19T10:0${i}`));
    const due = selectDue([...many, candidate('okx', 'OKX_EU', '2026-12-19T12:00')], NOW);
    expect(due.map((d) => [d.id, d.delaySeconds])).toEqual([['m0', 0], ['m1', 300], ['m2', 600], ['m3', 900], ['m4', 1200], ['okx', 0]]);
  });
});

describe('noticeText', () => {
  it('explains an expired key and what to do', () => {
    const pl = noticeText({ label: 'Moje MEXC', source: 'MEXC' }, 'KEY_REJECTED', 'pl');
    expect(pl).toContain('Moje MEXC');
    expect(pl).toContain('90 dniach');
    expect(pl).toContain('tylko do odczytu');
    expect(noticeText({ label: 'OKX', source: 'OKX_EU' }, 'KEY_REJECTED', 'en')).not.toContain('90 days');
  });

  it('promises another attempt only when there will be one', () => {
    expect(noticeText({ label: 'OKX', source: 'OKX_EU' }, 'FAILED', 'en')).toContain('try again');
    expect(noticeText({ label: 'OKX', source: 'OKX_EU' }, 'INCOMPLETE', 'pl')).toContain('spróbuje ponownie');
    expect(noticeText({ label: 'OKX', source: 'OKX_EU' }, 'KEY_NOT_READ_ONLY', 'en')).not.toContain('try again');
  });
});
