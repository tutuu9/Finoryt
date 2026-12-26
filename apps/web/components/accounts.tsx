'use client';
/**
 * Exchange accounts: add an account, store READ-ONLY API keys (sent only over this HTTPS form, never via
 * chat), start a sync and see the last runs. Keys are never shown back — only a masked key.
 */
import { Positions, Statement } from './statement';
import { useTelegramBack } from './back-link';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, post } from '@/lib/api';
import { formatMoment } from '@/lib/format';
import { errorCode } from './finance-ui';
import {
  Badge,
  button,
  card,
  danger,
  disclosure,
  Field,
  heading,
  input,
  LoadError,
  Loading,
  Notice,
  secondary,
  submitForm,
  title,
  type Tone,
} from './ui';
import { useCode } from './use-code';

interface Account {
  id: string;
  source: string;
  label: string;
  credential: null | { maskedKey: string; verification: string; lastUsedAt: string | null };
  autoSync: null | { enabled: boolean; intervalDays: number; paused: boolean };
}
interface Run {
  id: string;
  status: string;
  trigger: 'USER' | 'SCHEDULE';
  startedAt: string;
  finishedAt: string | null;
  errorCode: string | null;
  stats: { rawInserted?: number; eventsInserted?: number; needsReview?: number };
}

const hasActiveRun = (runs: Run[]) => runs.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING');

const SOURCES = {
  exchanges: ['OKX_EU', 'BYBIT_EU', 'MEXC'],
  others: ['REVOLUT', 'ZEN', 'MBANK', 'XTB', 'TRADING_212'],
} as const;
/** Sources read through an API key. The others only import files. */
const WITH_KEY = ['OKX_EU', 'BYBIT_EU', 'MEXC', 'TRADING_212'];
const runTone: Record<string, Tone> = { SUCCEEDED: 'ok', PARTIAL: 'warn', FAILED: 'danger' };

interface Coverage {
  lastSyncAt: string | null;
  datasets: { name: string; from: string | null; to: string | null; records: number; historyLimit: string }[];
  limitations: string[];
}

function AccountCoverage({ id, lastRun }: { id: string; lastRun?: string }) {
  const t = useTranslations('accounts');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [coverage, setCoverage] = useState<Coverage | null>();
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    setCoverage(undefined);
    void api<Coverage>(`/api/v1/accounts/${id}/coverage`, { signal: request.signal }).then(
      (data) => {
        if (!request.signal.aborted) setCoverage(data);
      },
      () => {
        if (!request.signal.aborted) setCoverage(null);
      },
    );
    return () => request.abort();
  }, [open, id, lastRun]);

  const date = (value: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'Europe/Warsaw' }).format(new Date(value));
  return (
    <details className="text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={disclosure}>{t('coverage')}</summary>
      {coverage === undefined ? (
        <p>{t('loading')}</p>
      ) : !coverage ? (
        <p role="alert">{t('coverageFailed')}</p>
      ) : (
        <>
          <p>
            {coverage.lastSyncAt ? t('lastSync', { date: formatMoment(coverage.lastSyncAt, locale) }) : t('noSync')}
          </p>
          {coverage.datasets.length > 0 && <p className="my-2 text-xs text-muted">{t('rangeHint')}</p>}
          <ul className="divide-y divide-line">
            {coverage.datasets.map((dataset) => (
              <li key={dataset.name} className="py-2">
                <div className="flex flex-wrap justify-between gap-1">
                  <strong>{dataset.name}</strong>
                  <span>{t('records', { count: dataset.records })}</span>
                </div>
                <p className="tabular-nums">
                  {dataset.from && dataset.to ? `${date(dataset.from)} – ${date(dataset.to)}` : t('noDates')}
                </p>
                <p className="text-xs text-muted">{dataset.historyLimit}</p>
              </li>
            ))}
          </ul>
          <ul className="list-disc pl-4 text-xs">
            {coverage.limitations.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}

function AccountCard({ account, onChange }: { account: Account; onChange(): void }) {
  const t = useTranslations('accounts');
  const locale = useLocale();
  const code = useCode();
  const [runs, setRuns] = useState<Run[]>([]);
  const [msg, setMsg] = useState<{ text: string; failed?: boolean } | null>(null);
  const [editing, setEditing] = useState(!account.credential);
  const https = typeof window !== 'undefined' && window.location.protocol === 'https:';

  const loadRuns = useCallback(async () => {
    const next = await api<Run[]>(`/api/v1/accounts/${account.id}/sync-runs`);
    setRuns(next);
    return next;
  }, [account.id]);
  useEffect(() => {
    loadRuns().catch(fail);
  }, [loadRuns]);
  // Refresh while a run is active; its result can also pause or resume the automatic sync.
  useEffect(() => {
    if (!hasActiveRun(runs)) return;
    const id = setInterval(async () => {
      if (!hasActiveRun(await loadRuns())) onChange();
    }, 3000);
    return () => clearInterval(id);
  }, [runs, loadRuns, onChange]);

  const fail = (e: unknown) =>
    setMsg({ failed: true, text: `${t('failed')}: ${code('error', errorCode(e) || 'NETWORK')}` });

  const saveKeys = async (form: FormData) => {
    if (!https) return;
    setMsg(null);
    const passphrase = String(form.get('passphrase') ?? '');
    try {
      await api(`/api/v1/accounts/${account.id}/credentials`, {
        method: 'PUT',
        body: JSON.stringify({
          apiKey: form.get('apiKey'),
          apiSecret: form.get('apiSecret'),
          ...(passphrase && { passphrase }),
        }),
      });
      setEditing(false);
      setMsg({ text: t('keysSaved') });
      onChange();
    } catch (e) {
      fail(e);
    }
  };

  const sync = async () => {
    setMsg(null);
    try {
      await post(`/api/v1/accounts/${account.id}/sync`);
      await loadRuns();
    } catch (e) {
      fail(e);
    }
  };

  const setAutoSync = async (enabled: boolean) => {
    setMsg(null);
    await api(`/api/v1/accounts/${account.id}`, { method: 'PATCH', body: JSON.stringify({ autoSync: enabled }) }).catch(
      fail,
    );
    onChange();
  };

  const removeKeys = async () => {
    if (!confirm(t('confirmRemoveKeys'))) return;
    await api(`/api/v1/accounts/${account.id}/credentials`, { method: 'DELETE' }).catch(fail);
    onChange();
  };

  const latest = runs[0];
  const describe = (r: Run) =>
    [
      formatMoment(r.startedAt, locale),
      r.trigger === 'SCHEDULE' && t('scheduled'),
      code('run', r.status),
      r.errorCode && code('error', r.errorCode),
      r.stats?.rawInserted !== undefined && t('added', { count: r.stats.rawInserted }),
      !!r.stats?.needsReview && `${t('review')}: ${r.stats.needsReview}`,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <article className={`${card} space-y-3 wrap-anywhere`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">{account.label}</h2>
          {code('source', account.source) !== account.label && (
            <p className="text-sm text-muted">{code('source', account.source)}</p>
          )}
        </div>
        {latest && latest.status !== 'SUCCEEDED' && (
          <Badge tone={runTone[latest.status]}>{code('run', latest.status)}</Badge>
        )}
      </header>

      {!WITH_KEY.includes(account.source) ? null : account.credential && !editing ? (
        <div className="space-y-3 text-sm">
          <p>
            {t('key')}: <code>{account.credential.maskedKey}</code> ·{' '}
            {account.credential.verification === 'read_only' ? t('readOnlyVerified') : t('unverifiable')}
          </p>
          <div className="flex flex-wrap gap-2">
            {account.source === 'TRADING_212' ? (
              <Positions id={account.id} refresh={loadRuns} />
            ) : (
              <button className={button} onClick={sync} disabled={hasActiveRun(runs)}>
                {t('sync')}
              </button>
            )}
            <button className={secondary} onClick={() => setEditing(true)}>
              {t('replaceKeys')}
            </button>
            <button className={danger} onClick={removeKeys}>
              {t('removeKeys')}
            </button>
          </div>
        </div>
      ) : !https ? (
        <Notice role="alert">{t('httpsRequired')}</Notice>
      ) : (
        <form onSubmit={submitForm(saveKeys)} className="space-y-3">
          <p className="text-sm text-muted">{t('readOnlyHint')}</p>
          <Field label="API key">
            <input name="apiKey" required minLength={8} autoComplete="off" className={input} />
          </Field>
          <Field label="API secret">
            <input name="apiSecret" required minLength={8} type="password" autoComplete="off" className={input} />
          </Field>
          {account.source === 'OKX_EU' && (
            <Field label="Passphrase">
              <input name="passphrase" required type="password" autoComplete="off" className={input} />
            </Field>
          )}
          <button className={button}>{t('saveKeys')}</button>
        </form>
      )}

      {msg && (
        <Notice tone={msg.failed ? 'danger' : 'ok'} role={msg.failed ? 'alert' : 'status'}>
          {msg.text}
        </Notice>
      )}

      {account.autoSync && (
        <div className="space-y-2 text-sm">
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked={account.autoSync.enabled}
              onChange={(event) => void setAutoSync(event.currentTarget.checked)}
            />
            {t('autoSync', { days: account.autoSync.intervalDays })}
          </label>
          {account.autoSync.enabled && account.autoSync.paused && <Notice role="alert">{t('autoSyncPaused')}</Notice>}
          {!account.autoSync.enabled && <p className="text-xs text-muted">{t('autoSyncOff')}</p>}
        </div>
      )}

      <div className="divide-y divide-line border-t border-line">
        {account.source !== 'MANUAL' && <Statement id={account.id} source={account.source} refresh={loadRuns} />}
        {account.autoSync && (
          <AccountCoverage
            id={account.id}
            lastRun={runs.find((r) => r.status === 'PARTIAL' || r.status === 'SUCCEEDED')?.id}
          />
        )}
      </div>
      {latest && (
        <div>
          <h3 className="text-xs font-medium">{t('history')}</h3>
          <ul className="mt-1 space-y-1 text-xs text-muted">
            {runs.slice(0, 5).map((r) => (
              <li key={r.id}>{describe(r)}</li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

function TelegramLink() {
  const t = useTranslations('accounts');
  const [link, setLink] = useState<{ linked: boolean } | null>(null);
  const [code, setCode] = useState<{ code: string; deepLink: string | null } | null>(null);
  useEffect(() => {
    void api<{ linked: boolean }>('/api/v1/telegram/link').then(setLink, () => undefined);
  }, []);
  if (!link) return null;
  return (
    <section className={`${card} space-y-2 text-sm`}>
      <h2 className="text-base font-semibold">Telegram</h2>
      {link.linked ? (
        <p>{t('telegramLinked')}</p>
      ) : code ? (
        code.deepLink ? (
          <a href={code.deepLink} className={secondary}>
            {t('telegramOpen')}
          </a>
        ) : (
          <p>
            {t('telegramSend')} <code className="break-all">/start {code.code}</code>
          </p>
        )
      ) : (
        <button className={secondary} onClick={async () => setCode(await post('/api/v1/telegram/link-code'))}>
          {t('telegramLink')}
        </button>
      )}
    </section>
  );
}

export function Accounts({ year }: { year?: string }) {
  const t = useTranslations('accounts');
  const code = useCode();
  useTelegramBack(year ? `/?year=${encodeURIComponent(year)}` : '/');
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setAccounts(await api<Account[]>('/api/v1/accounts'));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async (form: FormData) => {
    setAddError(null);
    try {
      await post('/api/v1/accounts', { source: form.get('source'), label: form.get('label') });
      await load();
      return true;
    } catch (e) {
      setAddError(`${t('failed')}: ${code('error', errorCode(e) || 'NETWORK')}`);
    }
  };

  return (
    <section className="space-y-4">
      <h1 className={title}>{t('title')}</h1>
      {failed && <LoadError retry={() => void load()} />}
      {!accounts && !failed && <Loading />}
      <div className="grid items-start gap-4 md:grid-cols-2 lg:gap-6">
        {accounts?.map((a) => (
          <AccountCard key={a.id} account={a} onChange={load} />
        ))}
        <form onSubmit={submitForm(add)} className={`${card} space-y-4`}>
          <h2 className={`${heading} !mt-0`}>{t('addTitle')}</h2>
          {accounts?.length === 0 && <p className="text-sm text-muted">{t('empty')}</p>}
          <Field label={t('source')}>
            <select name="source" className={input}>
              {(['exchanges', 'others'] as const).map((group) => (
                <optgroup key={group} label={t(group)}>
                  {SOURCES[group].map((s) => (
                    <option key={s} value={s}>
                      {code('source', s)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
          <Field label={t('label')}>
            <input name="label" required maxLength={80} className={input} />
          </Field>
          {addError && (
            <Notice tone="danger" role="alert">
              {addError}
            </Notice>
          )}
          <button className={button}>{t('add')}</button>
        </form>
        <TelegramLink />
      </div>
    </section>
  );
}
