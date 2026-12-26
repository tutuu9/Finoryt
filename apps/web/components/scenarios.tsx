'use client';
import { useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatAmount } from '@/lib/format';
import {
  button,
  CurrencyField,
  DecimalField,
  decimalText,
  heading,
  input,
  line,
  link,
  note,
  summary,
  upperText,
} from './finance-ui';

export interface ScenarioInput {
  currency: string;
  monthlyIncome: string;
  monthlyExpenses: string;
  once: string;
  months: number;
}
export interface ForecastMonth {
  month: string;
  currency: string;
  closing: string;
}
export interface SavedScenario extends ScenarioInput {
  id: string;
  name: string;
  opening: string;
  forecast: ForecastMonth[];
  shortfall: string | null;
}
type Save = (path: string, data: object, method?: string) => Promise<boolean>;

function Forecast({ rows }: { rows: ForecastMonth[] }) {
  const locale = useLocale();
  return rows.map((f) => (
    <div key={f.month} className={line}>
      <span>{f.month}</span>
      <b>{formatAmount(f.closing, f.currency, locale)}</b>
    </div>
  ));
}

/** Calculates a cash flow scenario, then keeps it under a name. Saved scenarios are recalculated for every month. */
export function Scenarios({
  saved,
  forecast,
  scenario,
  project,
  save,
}: {
  saved: SavedScenario[];
  forecast: ForecastMonth[];
  scenario: ScenarioInput | undefined;
  project: (scenario?: ScenarioInput) => void;
  save: Save;
}) {
  const t = useTranslations('finance');
  const s = useTranslations('scenarios');
  const locale = useLocale();
  const [edited, setEdited] = useState<SavedScenario>();
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  /** Opens a saved scenario in the form, or empties the form. */
  function open(x?: SavedScenario) {
    setEdited(x);
    setRound((n) => n + 1);
    project(
      x && {
        currency: x.currency,
        monthlyIncome: x.monthlyIncome,
        monthlyExpenses: x.monthlyExpenses,
        once: x.once,
        months: x.months,
      },
    );
  }
  function inputs(): ScenarioInput | undefined {
    if (!form.current?.reportValidity()) return;
    const data = new FormData(form.current);
    return {
      currency: upperText(data, 'currency'),
      monthlyIncome: decimalText(data, 'monthlyIncome'),
      monthlyExpenses: decimalText(data, 'monthlyExpenses'),
      once: decimalText(data, 'once'),
      months: Number.parseInt(String(data.get('months')), 10),
    };
  }
  /** Saves what the form shows now, even if the forecast was calculated before the last change. */
  async function store(name: FormDataEntryValue | null, id?: string) {
    const current = inputs();
    if (!current) return;
    setBusy(true);
    const done = await save('/scenarios' + (id ? '/' + id : ''), { ...current, name }, id ? 'PUT' : 'POST');
    setBusy(false);
    if (done) open();
  }
  return (
    <>
      <h2 className={heading + ' !mt-0'}>{t('forecast')}</h2>
      <p className={note}>{t('assumption')}</p>
      <form
        key={round}
        ref={form}
        className="my-3 grid scroll-mt-20 grid-cols-2 items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          project(inputs());
        }}
      >
        <CurrencyField label={t('currency')} value={scenario?.currency} />
        <label>
          {t('months')}
          <input
            className={input}
            required
            name="months"
            type="number"
            defaultValue={scenario?.months ?? 6}
            min="1"
            max="60"
          />
        </label>
        <DecimalField name="monthlyIncome" label={t('monthlyIncome')} value={scenario?.monthlyIncome ?? '0'} />
        <DecimalField name="monthlyExpenses" label={t('monthlyExpenses')} value={scenario?.monthlyExpenses ?? '0'} />
        <DecimalField name="once" label={t('once')} value={scenario?.once ?? '0'} signed />
        <button className={button}>{t('project')}</button>
      </form>
      {scenario && forecast.length > 0 && (
        <div className="mb-4">
          <Forecast rows={forecast} />
          <form
            key={round}
            className="mt-3 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const submitter = (e.nativeEvent as SubmitEvent).submitter;
              const copy = submitter?.getAttribute('value') === 'copy';
              void store(new FormData(e.currentTarget).get('scenarioName'), copy ? undefined : edited?.id);
            }}
          >
            <label className="min-w-40 flex-1">
              {s('name')}
              <input name="scenarioName" className={input} required maxLength={80} defaultValue={edited?.name} />
            </label>
            <button className={button} disabled={busy}>
              {s(edited ? 'update' : 'save')}
            </button>
            {edited && (
              <button className={link} disabled={busy} value="copy">
                {s('copy')}
              </button>
            )}
            <button type="button" className={link} disabled={busy} onClick={() => open()}>
              {t('cancel')}
            </button>
          </form>
        </div>
      )}
      {saved.length > 0 && (
        <>
          <h2 className={heading}>{s('title')}</h2>
          <p className={note}>{s('hint')}</p>
          {saved.map((x) => {
            const last = x.forecast.at(-1)!;
            const money = (value: string, signed = false) => formatAmount(value, x.currency, locale, signed);
            return (
              <article key={x.id} className="border-b border-line py-3 first:pt-0 last:border-b-0">
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <strong>{x.name}</strong>
                  <span>
                    <button
                      className={link + ' mr-4'}
                      disabled={busy}
                      aria-label={s('edit') + ': ' + x.name}
                      onClick={() => {
                        open(x);
                        form.current?.scrollIntoView({ block: 'start' });
                      }}
                    >
                      {s('edit')}
                    </button>
                    <button
                      className={link}
                      disabled={busy}
                      aria-label={s('remove') + ': ' + x.name}
                      onClick={() => {
                        if (!confirm(s('confirmRemove', { name: x.name }))) return;
                        if (edited?.id === x.id) open();
                        void save('/scenarios/' + x.id, {}, 'DELETE');
                      }}
                    >
                      {s('remove')}
                    </button>
                  </span>
                </div>
                <p className={note}>
                  {s('inputs', { income: money(x.monthlyIncome), expenses: money(x.monthlyExpenses) })}
                  {x.once !== '0' && ' ' + s('once', { amount: money(x.once, true) })}
                </p>
                <div className="flex flex-wrap justify-between gap-x-3 pt-1">
                  <span>{s('result', { month: last.month })}</span>
                  <b>{money(last.closing)}</b>
                </div>
                {x.shortfall && <p>⚠ {s('shortfall', { month: x.shortfall })}</p>}
                <details>
                  <summary className={summary}>{s('months')}</summary>
                  <div className={line}>
                    <span>{s('opening')}</span>
                    <b>{money(x.opening)}</b>
                  </div>
                  <Forecast rows={x.forecast} />
                </details>
              </article>
            );
          })}
        </>
      )}
    </>
  );
}
