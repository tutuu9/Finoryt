'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, del, post } from '@/lib/api';
import { formatLegs } from '@/lib/codes';
import { formatAmount, formatDay, formatEstimate, formatNumber, formatPercent } from '@/lib/format';
import { useTelegramBack } from './back-link';
import { Balances, type BalanceCheck } from './balances';
import {
  base,
  button,
  danger,
  errorCode,
  heading,
  input,
  line,
  link,
  note,
  notice,
  secondary,
  summary,
} from './finance-ui';
import { Portfolio } from './portfolio';
import { Scenarios, type ForecastMonth, type SavedScenario, type ScenarioInput } from './scenarios';
import { Badge, card, LoadError, Loading, Notice, submitForm, title } from './ui';
import { useCode } from './use-code';

type Money = { asset: string; amount: string };
type Wallet = Money & { account: string; balance: string | null; checkedOn: string | null };
type Plan = {
  id: string;
  kind: string;
  label: string;
  amount: string;
  currency: string;
  saved: string;
  remaining: string;
};
type Group = {
  key: string;
  kind: 'DUPLICATE' | 'SPLIT' | 'FX';
  status: 'CONFIRMED' | 'AUTO' | 'REVIEW' | 'REJECTED';
  members: Activity[];
  keepId: string | null;
  rate?: string;
  from?: string;
  to?: string;
};
type Activity = {
  source: string;
  occurredAt: string;
  excluded?: boolean;
  link?: Omit<Group, 'members'>;
  conversion?: { from: string; to: string; rate: string };
  id: string;
  date: string;
  account: string;
  kind: string;
  description: string;
  unusual: boolean;
  canLabel: boolean;
  transfer?: {
    side: 'OUT' | 'IN';
    status: 'AUTO' | 'CONFIRMED' | 'REVIEW' | 'UNMATCHED';
    truncated: boolean;
    candidates: { description: string; id: string; date: string; account: string; rejected: boolean }[];
  };
  category: string | null;
  suggestion: string | null;
  legs: { role: string; quantity: string; asset: string }[];
};
type Report = {
  reconciliations: Group[];
  truncated: boolean;
  income: Money[];
  expenses: Money[];
  fees: Money[];
  categories: (Money & { category: string })[];
  wallets: Wallet[];
  activity: Activity[];
  plans: Plan[];
  estimates: {
    asset: string;
    account: string;
    currency: string;
    cost: string;
    realized: string;
    returnPercent: string | null;
  }[];
  unavailable: { asset: string; account: string }[];
  forecast: ForecastMonth[];
  scenarios: SavedScenario[];
  balances: BalanceCheck[];
};
type ResponseRow = Money | Wallet | Activity | Plan;
type Message = { question: string; intent: string; rows: ResponseRow[] };
const categories = ['food', 'home', 'transport', 'health', 'entertainment', 'salary', 'other'];
/** Texts shared by the lists below: recorded amounts, movements and kinds of operations. */
function useFormat() {
  const locale = useLocale();
  const code = useCode();
  const fee = useTranslations('operations')('fee');
  return {
    amount: (value: string, asset: string, signed = false) => formatAmount(value, asset, locale, signed),
    number: (value: string) => formatNumber(value, locale),
    day: (date: string) => formatDay(date, locale),
    legs: (a: Pick<Activity, 'legs'>) => formatLegs(a.legs, locale, fee),
    kind: (value: string) => code('type', value),
    source: (value: string) => code('source', value),
  };
}
function ReconciliationList({
  report,
  save,
}: {
  report: Report;
  save: (path: string, data: object) => Promise<boolean>;
}) {
  const t = useTranslations('finance');
  const format = useFormat();
  const [limit, more] = useState(25);
  const [busy, setBusy] = useState(false);
  const list = [...report.reconciliations].sort(
    (a, b) =>
      ['REVIEW', 'AUTO', 'CONFIRMED', 'REJECTED'].indexOf(a.status) -
      ['REVIEW', 'AUTO', 'CONFIRMED', 'REJECTED'].indexOf(b.status),
  );
  async function decide(key: string, accepted: boolean, keepId?: string) {
    setBusy(true);
    try {
      await save('/reconciliations', { key, accepted, keepId });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3">
      <p className={note}>{t('reconcileHint')}</p>
      {report.truncated && <Notice role="alert">{t('groupLimit')}</Notice>}
      {!list.length && <p>{t('groupEmpty')}</p>}
      {list.slice(0, limit).map((g) => (
        <article key={g.key} className={card}>
          <header className="flex flex-wrap justify-between gap-2">
            <strong>{t('group' + g.kind)}</strong>
            <Badge tone={g.status === 'REVIEW' ? 'warn' : g.status === 'CONFIRMED' ? 'ok' : 'neutral'}>
              {t('match' + g.status)}
            </Badge>
          </header>
          {g.kind === 'DUPLICATE' && <p className="mt-2">{t('duplicateHelp')}</p>}
          {g.kind === 'DUPLICATE' && g.members.some((m) => ['OKX_EU', 'BYBIT_EU', 'MEXC'].includes(m.source)) && (
            <p className="my-2 font-semibold">{t('taxDuplicate')}</p>
          )}
          {g.members.map((m) => (
            <div key={m.id} className={line}>
              <div className="min-w-0 flex-1">
                <div>
                  {m.account} · {format.day(m.date)} · {format.kind(m.kind)}
                </div>
                <div className={note}>
                  {m.description} · {m.occurredAt} · {m.id}
                </div>
                <b>{format.legs(m)}</b>
              </div>
              {g.kind === 'DUPLICATE' &&
                (g.status === 'CONFIRMED' ? (
                  <span>{t(m.id === g.keepId ? 'kept' : 'excluded')}</span>
                ) : (
                  <button disabled={busy} className={link} onClick={() => decide(g.key, true, m.id)}>
                    {t('keep')}
                  </button>
                ))}
            </div>
          ))}
          {g.rate && (
            <p className="my-2">
              1 {g.from} ≈ {format.number(g.rate)} {g.to}
            </p>
          )}
          <footer className="mt-2 flex flex-wrap gap-4">
            {g.kind !== 'DUPLICATE' && g.status !== 'CONFIRMED' && (
              <button disabled={busy} className={button} onClick={() => decide(g.key, true)}>
                {t('groupYes')}
              </button>
            )}
            {g.status !== 'REJECTED' && (
              <button disabled={busy} className={link} onClick={() => decide(g.key, false)}>
                {t(g.status === 'CONFIRMED' ? 'unlink' : 'pairNo')}
              </button>
            )}
          </footer>
        </article>
      ))}
      {limit < list.length && (
        <button className={link} onClick={() => more(limit + 25)}>
          {t('more')}
        </button>
      )}
    </section>
  );
}

function Summary({ report: r }: { report: Report }) {
  const t = useTranslations('finance');
  const locale = useLocale();
  const format = useFormat();
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {(['income', 'expenses', 'fees'] as const).map((field) => (
          <div key={field} className={`${card} ${field === 'fees' ? 'max-sm:col-span-2' : ''}`}>
            <dt className="text-muted">{t(field)}</dt>
            <dd className={`mt-1 text-xl font-semibold tracking-tight ${field === 'income' ? 'text-accent' : ''}`}>
              {r[field].length ? r[field].map((m) => <p key={m.asset}>{format.amount(m.amount, m.asset)}</p>) : '—'}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
        <section className={card}>
          <h2 className={heading + ' !mt-0'}>{t('wallets')}</h2>
          <p className={note}>{t('history')}</p>
          {r.wallets.map((w, i) => (
            <div key={i} className={line + ' flex-nowrap'}>
              <span>
                {w.account}
                {w.checkedOn && (
                  <span className={note + ' block'}>{t('checkedOn', { date: format.day(w.checkedOn) })}</span>
                )}
              </span>
              <b className="min-w-0 text-right wrap-anywhere">{format.amount(w.balance ?? w.amount, w.asset)}</b>
            </div>
          ))}
        </section>
        <div className="space-y-4 lg:space-y-6">
          {!!r.categories.length && (
            <section className={card}>
              <h2 className={heading + ' !mt-0'}>{t('byCategory')}</h2>
              {r.categories.map((c) => (
                <div key={c.category + c.asset} className={line}>
                  <span>{c.category === '—' ? t('uncategorized') : t(c.category)}</span>
                  <b>{format.amount(c.amount, c.asset)}</b>
                </div>
              ))}
            </section>
          )}
          {(r.estimates.length > 0 || r.unavailable.length > 0) && (
            <section className={card}>
              <h2 className={heading + ' !mt-0'}>{t('estimates')}</h2>
              <p className={note}>{t('basis')}</p>
              {r.estimates.map((p, i) => (
                <div key={i} className="border-b border-line py-3 last:border-b-0">
                  <strong>
                    {p.account} · {p.asset}
                  </strong>
                  <div className="mt-1 flex flex-wrap justify-between gap-x-3">
                    <span className="text-muted">{t('cost')}</span>
                    {formatEstimate(p.cost, p.currency, locale)}
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <span className="text-muted">{t('realized')}</span>
                    <span>
                      {formatEstimate(p.realized, p.currency, locale, true)}
                      {p.returnPercent !== null && ` (${formatPercent(p.returnPercent, locale)})`}
                    </span>
                  </div>
                </div>
              ))}
              {r.unavailable.map((w, i) => (
                <p key={i} className="my-2">
                  {w.account} · {w.asset} — {t('missing')}
                </p>
              ))}
            </section>
          )}
        </div>
      </div>
    </>
  );
}

function Chat({ month }: { month: string }) {
  const t = useTranslations('finance');
  const format = useFormat();
  const [messages, set] = useState<Message[]>([]);
  const [failed, fail] = useState(false);
  return (
    <section className={card + ' mt-4 space-y-3 lg:mt-6 print:hidden'}>
      <h2 className={heading + ' !mt-0'}>{t('ask')}</h2>
      <p className={note}>{t('hint')}</p>
      {messages.map((m, i) => (
        <div key={i}>
          <p className="ml-auto w-fit rounded-xl bg-accent/10 px-3 py-2">{m.question}</p>
          <b>
            {t(m.intent)} ({m.rows.length})
          </b>
          {m.rows.map((v, j) => (
            <p className={line} key={j}>
              {'legs' in v
                ? format.day(v.date) + ' · ' + (v.description || format.kind(v.kind)) + ' · ' + format.legs(v)
                : 'label' in v
                  ? v.label + ' · ' + format.amount(v.amount, v.currency)
                  : 'account' in v
                    ? v.account + ' · ' + format.amount(v.balance ?? v.amount, v.asset)
                    : format.amount(v.amount, v.asset)}
            </p>
          ))}
        </div>
      ))}
      {failed && (
        <Notice tone="danger" role="alert">
          {t('failed')}
        </Notice>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={submitForm(async (form) => {
          const question = String(form.get('question'));
          fail(false);
          try {
            const response = await post<Omit<Message, 'question'>>(base + '/report', { month, question });
            set((prev) => [...prev.slice(-4), { question, ...response }]);
            return true;
          } catch {
            fail(true);
          }
        })}
      >
        <input name="question" required maxLength={250} aria-label={t('ask')} className={input} />
        <button className={button}>{t('send')}</button>
      </form>
    </section>
  );
}

function monthEnd(month: string) {
  const [year, number] = month.split('-').map((n) => Number.parseInt(n, 10)) as [number, number];
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

export function Finance({ today }: { today: string }) {
  const t = useTranslations('finance');
  const format = useFormat();
  useTelegramBack('/');
  const [month, changeMonth] = useState(today.slice(0, 7));
  const [page, go] = useState('report');
  const [r, set] = useState<Report>();
  const [error, fail] = useState('');
  const [revision, reload] = useState(0);
  const [scenario, project] = useState<ScenarioInput>();
  const [limit, show] = useState(50);
  const [origin, raw] = useState<{ id: string; data: unknown }>();
  const [kind, choose] = useState('GOAL');
  const failed = (e: unknown) => {
    const code = errorCode(e);
    fail(t.has('errors.' + code) ? t('errors.' + code) : t('failed') + ' ' + code);
  };
  useEffect(() => {
    const request = new AbortController();
    fail('');
    api<Report>(base + '/report', { method: 'POST', body: JSON.stringify({ month, scenario }), signal: request.signal })
      .then((data) => {
        if (!request.signal.aborted) set(data);
      })
      .catch((e) => {
        if (request.signal.aborted) return;
        failed(e);
        // The previous forecast does not belong to these inputs.
        set((old) => old && { ...old, forecast: [] });
      });
    return () => request.abort();
  }, [month, revision, scenario]);
  async function save(path: string, data: object, method = 'PUT') {
    try {
      await api(base + path, { method, body: JSON.stringify(data) });
      reload((n) => n + 1);
      return true;
    } catch (e) {
      failed(e);
      return false;
    }
  }
  function field(name: string, value = '', numeric = true) {
    return (
      <label className="min-w-0">
        {t(name)}
        <input
          name={name}
          defaultValue={value}
          inputMode={numeric ? 'decimal' : 'text'}
          className={input}
          required
          maxLength={numeric ? 40 : 80}
          pattern={numeric ? '[0-9]+([.,][0-9]+)?' : undefined}
        />
      </label>
    );
  }
  const differences = r?.balances.filter((b) => b.status === 'DIFFERENCE').length ?? 0;
  const toReview = r?.reconciliations.filter((g) => g.status === 'REVIEW').length ?? 0;
  const numberText = (data: FormData, name: string) => String(data.get(name) ?? '0').replace(',', '.');
  return (
    <section className="wrap-anywhere text-sm tabular-nums">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className={title}>{t('title')}</h1>
        <input
          className={input + ' !mt-0 !w-auto max-w-full bg-card'}
          aria-label={t('month')}
          type="month"
          min="1900-01"
          max="2099-12"
          value={month}
          onChange={(e) => {
            if (e.target.value && e.target.validity.valid) {
              set(undefined);
              changeMonth(e.target.value);
              show(50);
              raw(undefined);
            }
          }}
        />
      </header>
      <nav
        aria-label={t('title')}
        className="mb-4 grid grid-cols-6 border-b border-line sm:grid-cols-5 lg:mb-6 print:hidden"
      >
        {['report', 'activity', 'reconcile', 'plans', 'portfolio'].map((key, i) => (
          <button
            key={key}
            aria-pressed={key === page}
            className={
              'min-h-12 border-b-2 transition-colors hover:text-accent sm:col-span-1 ' +
              (i < 3 ? 'col-span-2 ' : 'col-span-3 ') +
              (page === key ? 'border-accent font-semibold text-accent' : 'border-transparent')
            }
            onClick={() => go(key)}
          >
            {t(key)}
          </button>
        ))}
      </nav>
      {error && (
        <p className={notice} role="alert">
          {error}
        </p>
      )}
      {page === 'portfolio' && (
        <div className={card}>
          <Portfolio month={month} today={today} />
        </div>
      )}
      {!r && !error && page !== 'portfolio' && <Loading />}
      {!r && error && page !== 'portfolio' && <LoadError retry={() => reload((n) => n + 1)} />}
      {r && page === 'reconcile' && (
        <>
          <div className={card}>
            <Balances
              key={'balances' + month}
              checks={r.balances}
              assets={[...new Set(r.wallets.map((w) => w.asset))].sort()}
              day={[monthEnd(month), today].sort()[0]!}
              today={today}
              save={save}
            />
          </div>
          <h2 className={heading}>{t('matches')}</h2>
          <ReconciliationList key={month} report={r} save={save} />
        </>
      )}
      {r && page === 'report' && differences + toReview > 0 && (
        <div className="mb-4 print:hidden">
          <Notice>
            <div className="flex flex-wrap gap-x-6">
              {differences > 0 && (
                <button className={link} onClick={() => go('reconcile')}>
                  {t('balanceDifferences', { count: differences })}
                </button>
              )}
              {toReview > 0 && (
                <button className={link} onClick={() => go('reconcile')}>
                  {t('reviewGroups', { count: toReview })}
                </button>
              )}
            </div>
          </Notice>
        </div>
      )}
      {r && page === 'report' && (
        <>
          <Summary report={r} />
          <a
            className={secondary + ' mt-4 print:hidden'}
            href={base + '/report/' + encodeURIComponent(month) + '/csv'}
            download={'finoryt-' + month + '.csv'}
          >
            {t('report')} · CSV ↓
          </a>
          <Chat key={month + revision} month={month} />
        </>
      )}
      {r && page === 'activity' && (
        <div className={card}>
          <p className={note}>{t('rule')}</p>
          {!r.activity.length && <p className="py-4">{t('empty')}</p>}
          {r.activity.slice(0, limit).map((a) => (
            <details key={a.id} className="border-b border-line last:border-b-0">
              <summary className="list-none py-3 transition-colors hover:text-accent [&::-webkit-details-marker]:hidden">
                <span className={note}>
                  {format.day(a.date)} · {a.account} · {format.kind(a.kind)}
                </span>
                <div className="mt-1 flex flex-wrap justify-between gap-1">
                  <span>{a.description}</span>
                  <b>{format.legs(a)}</b>
                </div>
                {a.excluded && <strong>{t('excluded')}</strong>}
                {a.link && (
                  <p className={note}>
                    {t('group' + a.link.kind)} · {t('match' + a.link.status)}
                  </p>
                )}
                {a.conversion && (
                  <p className={note}>
                    1 {a.conversion.from} ≈ {format.number(a.conversion.rate)} {a.conversion.to}
                  </p>
                )}
                {a.unusual && <Badge tone="warn">{t('unusual')}</Badge>}
                {a.transfer && <p className="mt-1 text-accent">{t('pair' + a.transfer.status)}</p>}
                {a.category && a.canLabel ? (
                  <p>{t(a.category)}</p>
                ) : (
                  a.suggestion && (
                    <p className={note}>
                      {t('suggestion')} · {t(a.suggestion)}
                    </p>
                  )
                )}
              </summary>
              {a.transfer && (
                <div className="space-y-3 py-3">
                  <p className={note}>{t('pairRule')}</p>
                  {a.transfer.truncated && <p>{t('pairMany')}</p>}
                  {a.transfer.candidates.map((c) => {
                    const pair = a.transfer?.side === 'OUT' ? { outId: a.id, inId: c.id } : { outId: c.id, inId: a.id };
                    return (
                      <div key={c.id} className="flex flex-wrap items-center gap-3">
                        <span>
                          {c.account} · {format.day(c.date)} · {c.description} · {c.id.slice(-10)}{' '}
                          {c.rejected && t('pairRejected')}
                        </span>
                        {a.transfer?.status !== 'CONFIRMED' && (
                          <button className={button} onClick={() => save('/transfers', { ...pair, accepted: true })}>
                            {t('pairYes')}
                          </button>
                        )}
                        {!c.rejected && (
                          <button className={link} onClick={() => save('/transfers', { ...pair, accepted: false })}>
                            {t('pairNo')}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {a.canLabel && (
                <form
                  key={a.category}
                  className="flex items-end gap-2 py-3"
                  onSubmit={submitForm(async (data) => {
                    await save('/category', { id: a.id, category: data.get('category') || null });
                  })}
                >
                  <select
                    aria-label={t('category')}
                    className={input}
                    name="category"
                    defaultValue={a.category ?? a.suggestion ?? ''}
                  >
                    <option value="">—</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {t(c)}
                      </option>
                    ))}
                  </select>
                  <button className={secondary}>{t('edit')}</button>
                </form>
              )}
              <button
                className={link}
                onClick={async () => {
                  try {
                    raw({ id: a.id, data: await post(base + '/origin', { id: a.id }) });
                  } catch (e) {
                    failed(e);
                  }
                }}
              >
                {t('origin')}
              </button>
              {origin?.id === a.id && (
                <pre className="whitespace-pre-wrap text-xs">{JSON.stringify(origin.data, null, 2)}</pre>
              )}
            </details>
          ))}
          {limit < r.activity.length && (
            <button className={link} onClick={() => show((n) => n + 50)}>
              {t('more')}
            </button>
          )}
        </div>
      )}
      {r && page === 'plans' && (
        <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
          <div className={card}>
            {r.plans.map((p) => (
              <article key={p.id} className="border-b border-line py-3 first:pt-0 last:border-b-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <strong>
                    {p.label} · {format.amount(p.amount, p.currency)}
                  </strong>
                  <button
                    className={link}
                    onClick={() => {
                      if (confirm(t('remove') + ' ' + p.label + '?')) void save('/plans/' + p.id, {}, 'DELETE');
                    }}
                  >
                    {t('remove')}
                  </button>
                </div>
                <p>{t(p.kind)}</p>
                {p.kind !== 'SUBSCRIPTION' && (
                  <>
                    <p>
                      {t('remaining')} · {format.amount(p.remaining, p.currency)}
                    </p>
                    <form
                      className="mt-2 flex items-end gap-2"
                      onSubmit={submitForm(async (data) => {
                        await save('/plans/' + p.id, { saved: numberText(data, 'saved') });
                      })}
                    >
                      {field('saved', p.saved)}
                      <button className={secondary}>{t('save')}</button>
                    </form>
                  </>
                )}
              </article>
            ))}
            <h2 className={heading + ' first:mt-0'}>{t('add')}</h2>
            <form
              className="grid grid-cols-2 items-end gap-3"
              onSubmit={submitForm(async (data) => {
                return save(
                  '/plans',
                  {
                    kind,
                    label: data.get('label'),
                    currency: String(data.get('currency')).toUpperCase(),
                    amount: numberText(data, 'amount'),
                    saved: numberText(data, 'saved'),
                  },
                  'POST',
                );
              })}
            >
              <select
                className={input + ' col-span-2'}
                aria-label={t('add')}
                value={kind}
                onChange={(e) => choose(e.target.value)}
              >
                {['GOAL', 'RESERVE', 'SUBSCRIPTION'].map((k) => (
                  <option key={k} value={k}>
                    {t(k)}
                  </option>
                ))}
              </select>
              {field('label', '', false)}
              {field('currency', 'PLN', false)}
              {field('amount')}
              {kind !== 'SUBSCRIPTION' && field('saved', '0')}
              <button className={button}>{t('add')}</button>
            </form>
          </div>
          <div className={card}>
            <Scenarios saved={r.scenarios} forecast={r.forecast} scenario={scenario} project={project} save={save} />
          </div>
        </div>
      )}
      <details className="mt-12 max-w-xl print:hidden">
        <summary className={summary + ' !text-danger'}>{t('erase')}</summary>
        <p>{t('warning')}</p>
        <form
          className="space-y-3 py-3"
          onSubmit={submitForm(async (data) => {
            if (!confirm(t('warning'))) return;
            try {
              await del(base + '/me', Object.fromEntries(data));
              location.replace('/');
            } catch (e) {
              failed(e);
            }
          })}
        >
          <input required className={input} pattern="DELETE" name="confirm" placeholder="DELETE" aria-label="DELETE" />
          <input
            required
            className={input}
            type="password"
            autoComplete="current-password"
            name="password"
            placeholder={t('password')}
            aria-label={t('password')}
          />
          <button className={danger}>{t('erase')}</button>
        </form>
      </details>
    </section>
  );
}
