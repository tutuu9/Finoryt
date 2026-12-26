'use client';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

const step = 'inline-flex min-h-11 items-center px-3 text-sm font-medium text-accent hover:underline';

/** Links to the tax years before and after the shown one. */
export function YearSwitch({ year, path }: { year: number; path: string }) {
  const t = useTranslations('app');
  return (
    <nav aria-label={t('taxYear')} className="-mx-3 flex items-center tabular-nums">
      <Link href={`${path}?year=${year - 1}`} className={step}>
        ← {year - 1}
      </Link>
      {year < new Date().getUTCFullYear() && (
        <Link href={`${path}?year=${year + 1}`} className={step}>
          {year + 1} →
        </Link>
      )}
    </nav>
  );
}
