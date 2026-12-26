'use client';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { Completeness as View, SourceProblem } from '@/lib/api';
import { countProblems, formatDayRange, problemHref, unknownAssetHref } from '@/lib/completeness';
import { disclosure, link } from './ui';
import { useCode } from './use-code';

/** Which days of the year each exchange account covers, and what to do about the rest (#35). */
export function Completeness({ year, view }: { year: number; view: View }) {
  const t = useTranslations('completeness');
  const locale = useLocale();
  const code = useCode();
  if (view.sources.length === 0 && view.unknownAssets.length === 0) return null;
  const count = countProblems(view);

  const describe = (problem: SourceProblem): string => {
    switch (problem.code) {
      case 'TRADES_NOT_COVERED':
        return t('problem.TRADES_NOT_COVERED', {
          ranges: problem.ranges.map((r) => formatDayRange(r, locale)).join('; '),
        });
      case 'SYNC_OUTDATED':
        return t('problem.SYNC_OUTDATED', { range: formatDayRange(problem.range, locale) });
      case 'RECORDS_NOT_MAPPED':
        return t('problem.RECORDS_NOT_MAPPED', { count: problem.count });
      case 'LAST_SYNC_FAILED':
        return t('problem.LAST_SYNC_FAILED', { code: problem.errorCode ? code('error', problem.errorCode) : '—' });
      default:
        return t(`problem.${problem.code}`);
    }
  };

  return (
    <details className="text-sm">
      <summary className={disclosure}>
        {`${t('title')} · ${count > 0 ? t('problems', { count }) : t('complete')}`}
      </summary>
      <ul className="divide-y divide-line">
        {view.sources.map((source) => (
          <li key={source.accountId} className="space-y-1 py-3">
            <div className="flex flex-wrap justify-between gap-1">
              <strong>{source.label}</strong>
              <span className="text-muted">{code('source', source.source)}</span>
            </div>
            {source.covered.length > 0 && (
              <p className="text-muted">
                {t('covered', { ranges: source.covered.map((r) => formatDayRange(r, locale)).join('; ') })}
              </p>
            )}
            {source.problems.length > 0 && (
              <ul className="space-y-1">
                {source.problems.map((problem) => {
                  const fix = problemHref(problem, year);
                  return (
                    <li key={problem.code}>
                      <p className="text-warn">{describe(problem)}</p>
                      <Link href={fix.href} prefetch={false} className={link}>
                        {t(fix.action)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
        {view.unknownAssets.length > 0 && (
          <li className="space-y-1 py-3">
            <p className="text-warn">{t('unknownAssets')}</p>
            <ul className="flex flex-wrap gap-x-4">
              {view.unknownAssets.map(({ asset, operations }) => (
                <li key={asset}>
                  <Link href={unknownAssetHref(asset, year)} prefetch={false} className={link}>
                    {t('asset', { asset, count: operations })}
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        )}
      </ul>
    </details>
  );
}
