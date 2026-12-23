import { describe, expect, it } from 'vitest';
import { coveredDays, coverageProblems, splitByCoverage } from '../src/tax/completeness.js';

const run = (from: string | null, to: string) => ({ periodFrom: from ? new Date(from) : null, periodTo: new Date(to) });

describe('coveredDays', () => {
  it('the first sync covers what the API still returns, excluding partly covered days', () => {
    // 30 days before 2026-12-22 10:00 is 2026-11-22 10:00: that day and the sync day are incomplete.
    expect(coveredDays([run('2024-10-01T00:00:00Z', '2026-12-22T10:00:00Z')], 30)).toEqual([{ from: '2026-11-23', to: '2026-12-21' }]);
    expect(coveredDays([run('2026-12-22T09:00:00Z', '2026-12-22T10:00:00Z')], null)).toEqual([{ from: '2009-01-01', to: '2026-12-21' }]);
  });

  it('overlapping syncs merge; a pause longer than the API history leaves a gap', () => {
    const first = run(null, '2026-03-01T10:00:00Z');
    expect(coveredDays([run('2026-02-22T10:00:00Z', '2026-03-20T10:00:00Z'), first], 30)).toEqual([{ from: '2026-01-31', to: '2026-03-19' }]);
    expect(coveredDays([first, run('2026-02-22T10:00:00Z', '2026-05-01T10:00:00Z')], 30)).toEqual([
      { from: '2026-01-31', to: '2026-02-28' },
      { from: '2026-04-02', to: '2026-04-30' },
    ]);
  });

  it('uses Warsaw calendar days', () => {
    // 23:30 UTC on 31 December is already 1 January in Warsaw, so 31 December is over.
    expect(coveredDays([run(null, '2026-12-31T23:30:00Z')], null)[0]!.to).toBe('2026-12-31');
    expect(coveredDays([run(null, '2026-12-31T22:30:00Z')], null)[0]!.to).toBe('2026-12-30');
  });

  it('two syncs on the day the account was added cover the history once', () => {
    expect(coveredDays([run(null, '2026-05-01T10:00:00Z'), run('2026-05-01T10:00:00Z', '2026-05-01T11:00:00Z')], null)).toEqual([{ from: '2009-01-01', to: '2026-04-30' }]);
  });
});

describe('splitByCoverage', () => {
  it('returns the parts inside and outside the covered ranges', () => {
    const covered = [{ from: '2025-06-01', to: '2026-01-10' }, { from: '2026-02-01', to: '2026-02-10' }, { from: '2026-12-01', to: '2027-02-01' }];
    expect(splitByCoverage('2026-01-01', '2026-12-31', covered)).toEqual({
      inside: [{ from: '2026-01-01', to: '2026-01-10' }, { from: '2026-02-01', to: '2026-02-10' }, { from: '2026-12-01', to: '2026-12-31' }],
      outside: [{ from: '2026-01-11', to: '2026-01-31' }, { from: '2026-02-11', to: '2026-11-30' }],
    });
    expect(splitByCoverage('2026-01-01', '2026-01-31', [])).toEqual({ inside: [], outside: [{ from: '2026-01-01', to: '2026-01-31' }] });
  });
});

describe('coverageProblems', () => {
  const december = [{ from: '2026-09-25', to: '2026-12-21' }];

  it('reports the months the exchange API no longer returns', () => {
    expect(coverageProblems(2026, december, '2026-12-22', 89)).toEqual({
      covered: december,
      problems: [{ code: 'TRADES_NOT_COVERED', ranges: [{ from: '2026-01-01', to: '2026-09-24' }] }],
    });
  });

  it('an account without money cannot have trades', () => {
    expect(coverageProblems(2026, december, '2026-12-22', 89, '2026-10-01').problems).toEqual([]);
    expect(coverageProblems(2026, december, '2026-12-22', 89, '2026-09-20').problems).toEqual([{ code: 'TRADES_NOT_COVERED', ranges: [{ from: '2026-09-20', to: '2026-09-24' }] }]);
    expect(coverageProblems(2025, december, '2026-12-22', 89, '2026-09-20')).toEqual({ covered: [], problems: [] });
  });

  it('asks for a new sync after the year is over, or when the last one is more than two weeks old', () => {
    const whole = [{ from: '2009-01-01', to: '2026-12-21' }];
    expect(coverageProblems(2026, whole, '2027-01-05', null).problems).toEqual([{ code: 'SYNC_OUTDATED', range: { from: '2026-12-22', to: '2026-12-31' } }]);
    expect(coverageProblems(2026, whole, '2026-12-30', null).problems).toEqual([]);
    expect(coverageProblems(2026, [{ from: '2009-01-01', to: '2026-06-01' }], '2026-06-30', 89).problems).toEqual([{ code: 'SYNC_OUTDATED', range: { from: '2026-06-02', to: '2026-06-29' } }]);
    expect(coverageProblems(2025, whole, '2027-01-05', null).problems).toEqual([]);
  });

  it('does not suggest a sync for days the exchange API has already dropped', () => {
    const november = [{ from: '2026-01-01', to: '2026-11-19' }];
    // On 5 January a 30-day history starts on 7 December.
    expect(coverageProblems(2026, november, '2027-01-05', 30).problems).toEqual([
      { code: 'TRADES_NOT_COVERED', ranges: [{ from: '2026-11-20', to: '2026-12-06' }] },
      { code: 'SYNC_OUTDATED', range: { from: '2026-12-07', to: '2026-12-31' } },
    ]);
    expect(coverageProblems(2026, november, '2027-03-01', 30).problems).toEqual([{ code: 'TRADES_NOT_COVERED', ranges: [{ from: '2026-11-20', to: '2026-12-31' }] }]);
  });

  it('has nothing to say about a year that has not started', () => {
    expect(coverageProblems(2028, december, '2026-12-22', 89)).toEqual({ covered: [], problems: [] });
  });
});
