'use client';
/**
 * Exchange accounts: add an account, store READ-ONLY API keys (sent only over this HTTPS form, never via
 * chat), start a sync and see the last runs. Keys are never shown back — only a masked key.
 */
import { Positions, Statement } from './statement';
import { BackLink } from './back-link';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError, post } from '@/lib/api';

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

const SOURCES = ['OKX_EU', 'BYBIT_EU', 'MEXC', 'REVOLUT', 'ZEN', 'MBANK', 'XTB', 'TRADING_212'] as const;
const input = 'w-full rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30';
const button = 'rounded-md bg-[var(--accent)] px-3 py-1.5 text-[var(--accent-fg)] disabled:opacity-50';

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
      (data) => { if (!request.signal.aborted) setCoverage(data); },
      () => { if (!request.signal.aborted) setCoverage(null); },
    );
    return () => request.abort();
  }, [open, id, lastRun]);

  const date = (value: string) => new Date(value).toLocaleDateString(locale, { timeZone: 'Europe/Warsaw' });
  return (
    <details className="text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer py-3 font-medium text-[var(--accent)]">{t('coverage')}</summary>
      {coverage === undefined ? <p>{t('loading')}</p> : !coverage ? <p role="alert">{t('coverageFailed')}</p> : (
        <>
          <p>{coverage.lastSyncAt ? t('lastSync', { date: new Date(coverage.lastSyncAt).toLocaleString(locale) }) : t('noSync')}</p>
          {coverage.datasets.length > 0 && <p className="my-2 text-xs text-[var(--muted)]">{t('rangeHint')}</p>}
          <ul className="divide-y divide-[var(--muted)]/30">
            {coverage.datasets.map((dataset) => (
              <li key={dataset.name} className="py-2">
                <div className="flex flex-wrap justify-between gap-1">
                  <strong>{dataset.name}</strong>
                  <span>{t('records', { count: dataset.records })}</span>
                </div>
                <p className="tabular-nums">{dataset.from && dataset.to ? `${date(dataset.from)} – ${date(dataset.to)}` : t('noDates')}</p>
                <p className="text-xs text-[var(--muted)]">{dataset.historyLimit}</p>
              </li>
            ))}
          </ul>
          <ul className="list-disc pl-4 text-xs">{coverage.limitations.map((note, i) => <li key={i}>{note}</li>)}</ul>
        </>
      )}
    </details>
  );
}

function AccountCard({ account, onChange }: { account: Account; onChange(): void }) {
  const t = useTranslations('accounts');
  const locale = useLocale();
  const [runs, setRuns] = useState<Run[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState(!account.credential);
  const https = typeof window !== 'undefined' && window.location.protocol === 'https:';

  const loadRuns = useCallback(async () => {
    const next = await api<Run[]>(`/api/v1/accounts/${account.id}/sync-runs`);
    setRuns(next);
    return next;
  }, [account.id]);
  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);
  // Refresh while a run is active; its result can also pause or resume the automatic sync.
  useEffect(() => {
    if (!hasActiveRun(runs)) return;
    const id = setInterval(async () => {
      if (!hasActiveRun(await loadRuns())) onChange();
    }, 3000);
    return () => clearInterval(id);
  }, [runs, loadRuns, onChange]);

  const fail = (e: unknown) => setMsg(`${t('failed')}: ${e instanceof ApiError ? e.code : 'ERROR'}`);

  const saveKeys = async (form: FormData) => {
    if (!https) return;
    setMsg(null);
    const passphrase = String(form.get('passphrase') ?? '');
    try {
      await api(`/api/v1/accounts/${account.id}/credentials`, {
        method: 'PUT',
        body: JSON.stringify({ apiKey: form.get('apiKey'), apiSecret: form.get('apiSecret'), ...(passphrase && { passphrase }) }),
      });
      setEditing(false);
      setMsg(t('keysSaved'));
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
    await api(`/api/v1/accounts/${account.id}`, { method: 'PATCH', body: JSON.stringify({ autoSync: enabled }) }).catch(fail);
    onChange();
  };

  const removeKeys = async () => {
    if (!confirm(t('confirmRemoveKeys'))) return;
    await api(`/api/v1/accounts/${account.id}/credentials`, { method: 'DELETE' }).catch(fail);
    onChange();
  };

  return (
    <article className="space-y-2 rounded-xl bg-[var(--card)] p-3 wrap-anywhere">
      <div className="flex justify-between">
        <span className="font-medium">{account.label}</span>
        <span className="text-sm text-[var(--muted)]">{account.source}</span>
      </div>
      {account.source !== 'MANUAL' && <Statement id={account.id} source={account.source} refresh={loadRuns} />}
      {['MANUAL','REVOLUT','ZEN','MBANK','XTB'].includes(account.source) ? null : account.credential && !editing ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            {t('key')}: <code>{account.credential.maskedKey}</code> · {account.credential.verification === 'read_only' ? t('readOnlyVerified') : t('unverifiable')}
          </span>
          {account.source==='TRADING_212'? <Positions id={account.id} refresh={loadRuns}/> : <button className={button} onClick={sync}>{t('sync')}</button>}
          <button className="text-[var(--accent)]" onClick={() => setEditing(true)}>{t('replaceKeys')}</button>
          <button className="text-red-500" onClick={removeKeys}>{t('removeKeys')}</button>
        </div>
      ) : !https ? (
        <p role="alert" className="text-sm">{t('httpsRequired')}</p>
      ) : (
        <form action={saveKeys} className="space-y-2 text-sm">
          <p className="text-[var(--muted)]">{t('readOnlyHint')}</p>
          <input name="apiKey" required minLength={8} autoComplete="off" placeholder="API key" className={input} />
          <input name="apiSecret" required minLength={8} type="password" autoComplete="off" placeholder="API secret" className={input} />
          {account.source === 'OKX_EU' && <input name="passphrase" required type="password" autoComplete="off" placeholder="Passphrase" className={input} />}
          <button className={button}>{t('saveKeys')}</button>
        </form>
      )}
      {account.autoSync && (
        <div className="text-sm">
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={account.autoSync.enabled} onChange={(event) => void setAutoSync(event.currentTarget.checked)} />
            {t('autoSync', { days: account.autoSync.intervalDays })}
          </label>
          {account.autoSync.enabled && account.autoSync.paused && <p role="alert" className="text-amber-600">{t('autoSyncPaused')}</p>}
          {!account.autoSync.enabled && <p className="text-xs text-[var(--muted)]">{t('autoSyncOff')}</p>}
        </div>
      )}
      {['OKX_EU','BYBIT_EU','MEXC'].includes(account.source) && <AccountCoverage id={account.id} lastRun={runs.find((r) => r.status === 'PARTIAL' || r.status === 'SUCCEEDED')?.id} />}
      {msg && <p className="text-sm text-[var(--muted)]">{msg}</p>}
      {runs.length > 0 && (
        <ul className="text-xs text-[var(--muted)]">
          {runs.slice(0, 5).map((r) => (
            <li key={r.id}>
              {new Date(r.startedAt).toLocaleString(locale)} · {r.trigger === 'SCHEDULE' ? `${t('scheduled')} · ` : ''}{r.status}
              {r.errorCode ? ` · ${r.errorCode}` : ''}
              {r.stats?.rawInserted !== undefined ? ` · +${r.stats.rawInserted} / ${t('review')}: ${r.stats.needsReview ?? 0}` : ''}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function TelegramLink() {
  const t = useTranslations('accounts');
  const [link, setLink] = useState<{ linked: boolean } | null>(null);
  const [code, setCode] = useState<{ code: string; deepLink: string | null } | null>(null);
  useEffect(() => {
    void api<{ linked: boolean }>('/api/v1/telegram/link').then(setLink);
  }, []);
  if (!link) return null;
  return (
    <section className="space-y-2 rounded-xl bg-[var(--card)] p-3 text-sm">
      <h2 className="font-medium">Telegram</h2>
      {link.linked ? (
        <p>{t('telegramLinked')}</p>
      ) : code ? (
        code.deepLink ? (
          <a href={code.deepLink} className="text-[var(--accent)]">{t('telegramOpen')}</a>
        ) : (
          <p>
            {t('telegramSend')} <code className="break-all">/start {code.code}</code>
          </p>
        )
      ) : (
        <button className={button} onClick={async () => setCode(await post('/api/v1/telegram/link-code'))}>{t('telegramLink')}</button>
      )}
    </section>
  );
}

export function Accounts({ year }: { year?: string }) {
  const t = useTranslations('accounts');
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const load = useCallback(async () => setAccounts(await api<Account[]>('/api/v1/accounts')), []);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async (form: FormData) => {
    await post('/api/v1/accounts', { source: form.get('source'), label: form.get('label') });
    await load();
  };

  return (
    <section className="space-y-3">
      <BackLink href={year ? `/?year=${encodeURIComponent(year)}` : '/'}>PIT-38</BackLink>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {accounts?.map((a) => <AccountCard key={a.id} account={a} onChange={load} />)}
      <form action={add} className="grid gap-2 text-sm sm:flex">
        <select name="source" className={input}>{SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <input name="label" required maxLength={80} placeholder={t('label')} className={input} />
        <button className={button}>{t('add')}</button>
      </form>
      <TelegramLink />
    </section>
  );
}
