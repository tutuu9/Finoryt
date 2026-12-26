'use client';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { formatPln, type Field, type Snapshot } from '@/lib/api';
import { entriesByField, formatDecimal, formatPercent, operationHref } from '@/lib/pit38-details';

const FIELDS: readonly Field[] = [
  'revenue',
  'costsYear',
  'costsPrior',
  'income',
  'excessCosts',
  'taxBase',
  'rate',
  'tax',
  'foreignTax',
  'taxDue',
];
const INCOME_INPUTS: readonly Field[] = ['revenue', 'costsYear', 'costsPrior'];
const INPUT_FIELDS: Partial<Record<Field, readonly Field[]>> = {
  income: INCOME_INPUTS,
  excessCosts: INCOME_INPUTS,
  taxBase: ['income'],
  tax: ['taxBase', 'rate'],
  taxDue: ['tax', 'foreignTax'],
};

const amountRow = 'flex min-h-11 w-full items-center justify-between gap-2 py-2 text-start';
const focus = 'rounded-sm focus-visible:outline-2 focus-visible:outline-accent';

function openField(field: Field) {
  const disclosure = document.getElementById(`pit38-field-${field}`);
  if (disclosure instanceof HTMLDetailsElement) {
    disclosure.open = true;
    disclosure.querySelector('summary')?.focus();
  }
}

export function Pit38Fields({
  result,
  fields,
}: {
  result: Snapshot['result'];
  fields: NonNullable<Snapshot['result']['fields']>;
}) {
  const t = useTranslations('summary');
  const carry = useTranslations('carry');
  const locale = useLocale();
  const sourceEntries = entriesByField(result.entries);

  const formatField = (field: Field, value: string) =>
    field === 'rate' ? formatPercent(value, locale) : formatPln(value, locale);

  return (
    <ul className="divide-y divide-line rounded-2xl bg-card px-4 sm:px-5">
      {FIELDS.map((field) => {
        const value = fields[field];
        if (value === undefined) return null;
        const inputs = INPUT_FIELDS[field];
        const entries = field === 'revenue' || field === 'costsYear' ? sourceEntries[field] : null;
        const carried = field === 'costsPrior' ? result.carryForwardUsed : null;

        return (
          <li key={field}>
            <details id={`pit38-field-${field}`} name="pit38-fields" className="group scroll-m-20">
              <summary
                className={`${amountRow} ${focus} cursor-pointer list-none text-sm [&::-webkit-details-marker]:hidden`}
              >
                <span lang="pl">
                  {result.fieldNumbers?.[field] && (
                    <span className="text-muted">poz. {result.fieldNumbers[field]} · </span>
                  )}
                  {result.labelsPl[field]}
                </span>
                <span className="flex shrink-0 items-center gap-2 whitespace-nowrap font-medium tabular-nums">
                  {formatField(field, value)}
                  <span
                    aria-hidden="true"
                    className="size-2 rotate-45 border-r-2 border-b-2 border-muted group-open:-rotate-135"
                  />
                </span>
              </summary>
              <div className="space-y-2 pb-3 text-sm">
                <p className="text-muted">{t(`explanation.${field}`)}</p>
                {entries &&
                  (entries.length ? (
                    <>
                      <p className="font-medium">{t('sourceOperations')}</p>
                      <ul className="divide-y divide-line">
                        {entries.map((entry) => {
                          const href = operationHref(entry.id);
                          const kind = t.has(`entryKind.${entry.taxKind}`)
                            ? t(`entryKind.${entry.taxKind}`)
                            : t('entryKind.other');
                          const row = (
                            <>
                              <span>{kind}</span>
                              <span className="shrink-0 tabular-nums">{formatPln(entry.pln, locale)}</span>
                            </>
                          );
                          const fx = entry.conversion;
                          return (
                            <li key={entry.id}>
                              {href ? (
                                <Link
                                  href={href}
                                  prefetch={false}
                                  className={`${amountRow} ${focus} text-accent underline underline-offset-2`}
                                >
                                  {row}
                                </Link>
                              ) : (
                                <p className={amountRow}>{row}</p>
                              )}
                              {fx && (
                                <p className="pb-2 text-xs text-muted tabular-nums">
                                  {formatDecimal(fx.amount, locale)} {fx.currency} × {formatDecimal(fx.mid, locale)} ·
                                  NBP {fx.table} ({fx.effectiveDate})
                                </p>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  ) : (
                    <p className="text-muted">{result.entries === undefined ? t('missingEntries') : t('noEntries')}</p>
                  ))}
                {carried && (
                  <p>
                    {t('carriedSource', {
                      source: carry(`origin.${carried.origin}`),
                      amount: formatPln(carried.amount, locale),
                    })}
                  </p>
                )}
                {inputs?.some((input) => fields[input] !== undefined) && (
                  <>
                    <p className="font-medium">{t('inputAmounts')}</p>
                    <ul className="divide-y divide-line">
                      {inputs.map((input) => {
                        const amount = fields[input];
                        return amount === undefined ? null : (
                          <li key={input}>
                            <button
                              type="button"
                              onClick={() => openField(input)}
                              className={`${amountRow} ${focus} cursor-pointer text-accent underline underline-offset-2`}
                            >
                              <span lang="pl">{result.labelsPl[input]}</span>
                              <span className="shrink-0 tabular-nums">{formatField(input, amount)}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
