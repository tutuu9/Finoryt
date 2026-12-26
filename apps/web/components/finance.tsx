'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, del, post } from '@/lib/api';
import { formatDay, formatPercent } from '@/lib/format';
import { BackLink } from './back-link';
import { Balances, type BalanceCheck } from './balances';
import { base, button, errorCode, heading, input, line, link, note, notice } from './finance-ui';
import { Portfolio } from './portfolio';
import { Scenarios, type ForecastMonth, type SavedScenario, type ScenarioInput } from './scenarios';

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
function legs(a: Activity) {
  return a.legs
    .map((l) => (l.role === 'IN' ? '+' : '−') + l.quantity + ' ' + l.asset + (l.role === 'FEE' ? ' (FEE)' : ''))
    .join(' / ');
}
function ReconciliationList({
  report,
  save,
}: {
  report: Report;
  save: (path: string, data: object) => Promise<boolean>;
}) {
  const t = useTranslations('finance');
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
      {report.truncated && <p role="alert">{t('groupLimit')}</p>}
      {!list.length && <p>{t('groupEmpty')}</p>}
      {list.slice(0, limit).map((g) => (
        <article key={g.key} className="rounded-xl bg-[var(--card)] px-4 py-3">
          <header className="flex flex-wrap justify-between gap-2">
            <strong>{t('group' + g.kind)}</strong>
            <span className="text-[var(--accent)]">{t('match' + g.status)}</span>
          </header>
          {g.kind === 'DUPLICATE' && <p className="mt-2">{t('duplicateHelp')}</p>}
          {g.kind === 'DUPLICATE' && g.members.some((m) => ['OKX_EU', 'BYBIT_EU', 'MEXC'].includes(m.source)) && (
            <p className="my-2 font-semibold">{t('taxDuplicate')}</p>
          )}
          {g.members.map((m) => (
            <div key={m.id} className={line}>
              <div className="min-w-0 flex-1">
                <div>
                  {m.account} · {m.date} · {m.kind}
                </div>
                <div className={note}>
                  {m.description} · {m.occurredAt} · {m.id}
                </div>
                <b>{legs(m)}</b>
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
              1 {g.from} ≈ {g.rate} {g.to}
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
  return (
    <>
      <div className="rounded-xl bg-[var(--card)] px-4 py-2">
        {(['income', 'expenses', 'fees'] as const).map((field) => (
          <div key={field} className="flex flex-wrap justify-between gap-2 py-2">
            <span>{t(field)}</span>
            <div className={'text-right text-lg font-semibold ' + (field === 'income' ? 'text-[var(--accent)]' : '')}>
              {r[field].length
                ? r[field].map((m) => (
                    <p key={m.asset}>
                      {m.amount} {m.asset}
                    </p>
                  ))
                : '—'}
            </div>
          </div>
        ))}
      </div>
      {!!r.categories.length && (
        <>
          <h2 className={heading}>{t('byCategory')}</h2>
          {r.categories.map((c) => (
            <div key={c.category + c.asset} className={line}>
              <span>{c.category === '—' ? '—' : t(c.category)}</span>
              {c.amount} {c.asset}
            </div>
          ))}
        </>
      )}
      <h2 className={heading}>{t('wallets')}</h2>
      <p className={note}>{t('history')}</p>
      {r.wallets.map((w, i) => (
        <div key={i} className={line}>
          <span>
            {w.account}
            {w.checkedOn && (
              <span className={note + ' block'}>{t('checkedOn', { date: formatDay(w.checkedOn, locale) })}</span>
            )}
          </span>
          <b>
            {w.balance ?? w.amount} {w.asset}
          </b>
        </div>
      ))}
      {(r.estimates.length > 0 || r.unavailable.length > 0) && (
        <>
          <h2 className={heading}>{t('estimates')}</h2>
          <p className={note}>{t('basis')}</p>
          {r.estimates.map((p, i) => (
            <div key={i} className="py-2">
              <strong>
                {p.account} · {p.asset}
              </strong>
              <div className={line}>
                <span>{t('cost')}</span>
                {p.cost} {p.currency}
              </div>
              <div className={line}>
                <span>{t('realized')}</span>
                {p.realized} {p.currency} {p.returnPercent !== null && `(${formatPercent(p.returnPercent, locale)})`}
              </div>
            </div>
          ))}
          {r.unavailable.map((w, i) => (
            <p key={i} className="my-2">
              {w.account} · {w.asset} — {t('missing')}
            </p>
          ))}
        </>
      )}
    </>
  );
}

function Chat({ month }: { month: string }) {
  const t = useTranslations('finance');
  const [messages, set] = useState<Message[]>([]);
  const [failed, fail] = useState(false);
  return (
    <section className="mt-5 space-y-3">
      <h2 className={heading}>{t('ask')}</h2>
      <p className={note}>{t('hint')}</p>
      {messages.map((m, i) => (
        <div key={i}>
          <p className="ml-auto w-fit rounded-xl bg-[var(--card)] p-3">{m.question}</p>
          <b>
            {t(m.intent)} ({m.rows.length})
          </b>
          {m.rows.map((v, j) => (
            <p className={line} key={j}>
              {'legs' in v
                ? v.date + ' ' + (v.description || v.kind) + ' · ' + legs(v)
                : 'label' in v
                  ? v.label + ' · ' + v.amount + ' ' + v.currency
                  : 'account' in v
                    ? v.account + ' · ' + (v.balance ?? v.amount) + ' ' + v.asset
                    : v.amount + ' ' + v.asset}
            </p>
          ))}
        </div>
      ))}
      {failed && <p role="alert">{t('failed')}</p>}
      <form
        className="flex items-end gap-2"
        action={async (form) => {
          const question = String(form.get('question'));
          fail(false);
          try {
            const response = await post<Omit<Message, 'question'>>(base + '/report', { month, question });
            set((prev) => [...prev.slice(-4), { question, ...response }]);
          } catch {
            fail(true);
          }
        }}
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
  const numberText = (data: FormData, name: string) => String(data.get(name) ?? '0').replace(',', '.');
  return (
    <section className="wrap-anywhere text-sm tabular-nums">
      <nav className="flex items-center justify-between">
        <BackLink href="/">PIT-38</BackLink>
        <Link href="/accounts" className="text-[var(--accent)]">
          {t('accounts')}
        </Link>
      </nav>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <input
          className="max-w-full rounded-lg bg-[var(--card)] p-2"
          aria-label={t('report')}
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
      </div>
      <nav className="mb-4 grid grid-cols-6 border-b border-[var(--muted)]/30 sm:grid-cols-5">
        {['report', 'activity', 'reconcile', 'plans', 'portfolio'].map((key, i) => (
          <button
            key={key}
            aria-pressed={key === page}
            className={
              'min-h-12 border-b-2 sm:col-span-1 ' +
              (i < 3 ? 'col-span-2 ' : 'col-span-3 ') +
              (page === key ? 'border-[var(--accent)] font-semibold text-[var(--accent)]' : 'border-transparent')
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
      {page === 'portfolio' && <Portfolio month={month} today={today} />}
      {!r && !error && page !== 'portfolio' && <p>{t('loading')}</p>}
      {r && page === 'reconcile' && (
        <>
          <Balances
            key={'balances' + month}
            checks={r.balances}
            assets={[...new Set(r.wallets.map((w) => w.asset))].sort()}
            day={[monthEnd(month), today].sort()[0]!}
            today={today}
            save={save}
          />
          <h2 className={heading}>{t('matches')}</h2>
          <ReconciliationList key={month} report={r} save={save} />
        </>
      )}
      {r && page === 'report' && r.balances.some((b) => b.status === 'DIFFERENCE') && (
        <button className={link + ' block'} onClick={() => go('reconcile')}>
          ⚠ {t('balanceDifferences', { count: r.balances.filter((b) => b.status === 'DIFFERENCE').length })}
        </button>
      )}
      {r && page === 'report' && r.reconciliations.some((g) => g.status === 'REVIEW') && (
        <button className={link} onClick={() => go('reconcile')}>
          {t('reviewGroups', { count: r.reconciliations.filter((g) => g.status === 'REVIEW').length })}
        </button>
      )}
      {r && page === 'report' && (
        <>
          <Summary report={r} />
          <a
            className="mt-4 inline-block py-2 font-medium text-[var(--accent)]"
            href={base + '/report/' + encodeURIComponent(month) + '/csv'}
            download={'finoryt-' + month + '.csv'}
          >
            {t('report')} · CSV ↓
          </a>
          <Chat key={month + revision} month={month} />
        </>
      )}
      {r && page === 'activity' && (
        <>
          <p className={note}>{t('rule')}</p>
          {!r.activity.length && <p className="py-4">{t('empty')}</p>}
          {r.activity.slice(0, limit).map((a) => (
            <details key={a.id} className="border-b border-[var(--muted)]/30 py-3">
              <summary className="cursor-pointer">
                <span className={note}>
                  {a.date} · {a.account} · {a.kind}
                </span>
                <div className="mt-1 flex flex-wrap justify-between gap-1">
                  <span>{a.description}</span>
                  <b>{legs(a)}</b>
                </div>
                {a.excluded && <strong>{t('excluded')}</strong>}
                {a.link && (
                  <p className={note}>
                    {t('group' + a.link.kind)} · {t('match' + a.link.status)}
                  </p>
                )}
                {a.conversion && (
                  <p className={note}>
                    1 {a.conversion.from} ≈ {a.conversion.rate} {a.conversion.to}
                  </p>
                )}
                {a.unusual && <strong className="text-amber-700">{t('unusual')}</strong>}
                {a.transfer && <p className="mt-1 text-[var(--accent)]">{t('pair' + a.transfer.status)}</p>}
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
                <div className="space-y-2 py-2">
                  <p className={note}>{t('pairRule')}</p>
                  {a.transfer.truncated && <p>{t('pairMany')}</p>}
                  {a.transfer.candidates.map((c) => {
                    const pair = a.transfer?.side === 'OUT' ? { outId: a.id, inId: c.id } : { outId: c.id, inId: a.id };
                    return (
                      <div key={c.id} className="flex flex-wrap items-center gap-3">
                        <span>
                          {c.account} · {c.date} · {c.description} · {c.id.slice(-10)} {c.rejected && t('pairRejected')}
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
                  className="flex gap-2 py-3"
                  action={async (data) => {
                    await save('/category', { id: a.id, category: data.get('category') || null });
                  }}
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
                  <button className={button}>{t('edit')}</button>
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
        </>
      )}
      {r && page === 'plans' && (
        <>
          {r.plans.map((p) => (
            <article key={p.id} className="border-b border-[var(--muted)]/30 py-3">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <strong>
                  {p.label} · {p.amount} {p.currency}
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
                    {t('remaining')} · {p.remaining} {p.currency}
                  </p>
                  <form
                    className="mt-2 flex items-end gap-2"
                    action={async (data) => {
                      await save('/plans/' + p.id, { saved: numberText(data, 'saved') });
                    }}
                  >
                    {field('saved', p.saved)}
                    <button className={button}>{t('save')}</button>
                  </form>
                </>
              )}
            </article>
          ))}
          <h2 className={heading}>{t('add')}</h2>
          <form
            className="grid grid-cols-2 items-end gap-3"
            action={async (data) => {
              await save(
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
            }}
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
          <Scenarios saved={r.scenarios} forecast={r.forecast} scenario={scenario} project={project} save={save} />
        </>
      )}
      <details className="mt-12 print:hidden">
        <summary className="cursor-pointer py-3 text-red-600">{t('erase')}</summary>
        <p>{t('warning')}</p>
        <form
          className="space-y-2 py-2"
          action={async (data) => {
            if (!confirm(t('warning'))) return;
            try {
              await del(base + '/me', Object.fromEntries(data));
              location.replace('/');
            } catch (e) {
              failed(e);
            }
          }}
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
          <button className={button}>{t('erase')}</button>
        </form>
      </details>
    </section>
  );
}
