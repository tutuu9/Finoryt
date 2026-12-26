'use client';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { Blocker } from '@/lib/api';
import { groupBlockers, type BlockerGroup } from '@/lib/pit38-details';
import { disclosure, link } from './ui';

/** Official PIT-38 page of the Ministry of Finance (docs/tax/pit-38-fields.md). */
const OFFICIAL_FORM = 'https://www.gov.pl/web/finanse/pit-38';
const SHOWN = 10;

function openCarryForward() {
  const section = document.getElementById('carry-forward');
  if (section instanceof HTMLDetailsElement) {
    section.open = true;
    section.querySelector('summary')?.focus();
  }
}

/** Why the calculation is preliminary: one entry per reason, each with a way to resolve it (#35). */
export function Blockers({ year, blockers }: { year: number; blockers: readonly Blocker[] }) {
  const t = useTranslations('blockers');
  const summary = useTranslations('summary');

  const generalAction = ({ code, items }: BlockerGroup) => {
    if (code === 'NEEDS_REVIEW')
      return (
        <Link href={`/review?year=${year}`} className={link}>
          {t('openReview')}
        </Link>
      );
    if (code === 'RULE_SET_PROVISIONAL')
      return (
        <a href={OFFICIAL_FORM} target="_blank" rel="noreferrer" className={link}>
          {t('officialForm')}
        </a>
      );
    if (code.startsWith('CARRY_FORWARD_') || (code === 'INVALID_AMOUNT' && items.some((item) => !item.href))) {
      return (
        <button type="button" onClick={openCarryForward} className={link}>
          {t('openCarryForward')}
        </button>
      );
    }
    return null;
  };

  return (
    <details className="text-sm">
      <summary className={disclosure}>{`${summary('blockers')} (${blockers.length})`}</summary>
      <ul className="divide-y divide-line">
        {groupBlockers(blockers).map((group) => {
          const links = group.items.filter((item) => item.href).length;
          return (
            <li key={group.code} className="py-2">
              <p>
                {t.has(`reason.${group.code}`)
                  ? t(`reason.${group.code}`, { count: group.count })
                  : t('reason.other', { code: group.code })}
              </p>
              {generalAction(group)}
              {group.items.length > 0 && (
                <ul>
                  {group.items.slice(0, SHOWN).map((item, index) => (
                    <li key={index}>
                      {item.href && (
                        <Link href={item.href} prefetch={false} className={link}>
                          {links === 1
                            ? summary('openOperation')
                            : summary('openNumberedOperation', { number: index + 1 })}
                        </Link>
                      )}
                      {item.detail && (
                        <p lang="en" className="text-xs text-muted">
                          {item.detail}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {group.items.length > SHOWN && (
                <p>
                  <Link
                    href={group.code === 'NEEDS_REVIEW' ? `/review?year=${year}` : `/operations?year=${year}`}
                    className={link}
                  >
                    {t('more', { count: group.items.length - SHOWN })}
                  </Link>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
