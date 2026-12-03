'use client';
/**
 * Exchange accounts: add an account, store READ-ONLY API keys (sent only over this HTTPS form, never via
 * chat), start a sync and see the last runs. Keys are never shown back — only a masked key.
 */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError, post } from '@/lib/api';

interface Account {
  id: string;
  source: string;
  label: string;
  credential: null | { maskedKey: string; verification: string; lastUsedAt: string | null };
}
interface Run {
  id: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  errorCode: string | null;
  stats: { rawInserted?: number; eventsInserted?: number; needsReview?: number };
}

const SOURCES = ['OKX_EU', 'BYBIT_EU', 'MEXC'] as const;
const SYNC_SOURCES = new Set<string>(['OKX_EU', 'BYBIT_EU']);
const input = 'w-full rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30';
const button = 'rounded-md bg-[var(--accent)] px-3 py-1.5 text-[var(--accent-fg)] disabled:opacity-50';

function AccountCard({ account, onChange }: { account: Account; onChange(): void }) {
  const t = useTranslations('accounts');
  const locale = useLocale();
  const [runs, setRuns] = useState<Run[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState(!account.credential);

  const loadRuns = useCallback(async () => setRuns(await api<Run[]>(`/api/v1/accounts/${account.id}/sync-runs`)), [account.id]);
  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);
  // Refresh while a run is active.
  useEffect(() => {
    if (!runs.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING')) return;
    const id = setInterval(() => void loadRuns(), 3000);
    return () => clearInterval(id);
  }, [runs, loadRuns]);

  const fail = (e: unknown) => setMsg(`${t('failed')}: ${e instanceof ApiError ? e.code : 'ERROR'}`);

  const saveKeys = async (form: FormData) => {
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

  const removeKeys = async () => {
    if (!confirm(t('confirmRemoveKeys'))) return;
    await api(`/api/v1/accounts/${account.id}/credentials`, { method: 'DELETE' }).catch(fail);
    onChange();
  };

  return (
    <article className="space-y-2 rounded-xl bg-[var(--card)] p-3">
      <div className="flex justify-between">
        <span className="font-medium">{account.label}</span>
        <span className="text-sm text-[var(--muted)]">{account.source}</span>
      </div>
      {account.credential && !editing ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            {t('key')}: <code>{account.credential.maskedKey}</code> · {account.credential.verification === 'read_only' ? t('readOnlyVerified') : t('unverifiable')}
          </span>
          <button className={button} onClick={sync} disabled={!SYNC_SOURCES.has(account.source)}>{t('sync')}</button>
          <button className="text-[var(--accent)]" onClick={() => setEditing(true)}>{t('replaceKeys')}</button>
          <button className="text-red-500" onClick={removeKeys}>{t('removeKeys')}</button>
        </div>
      ) : (
        <form action={saveKeys} className="space-y-2 text-sm">
          <p className="text-[var(--muted)]">{t('readOnlyHint')}</p>
          <input name="apiKey" required minLength={8} autoComplete="off" placeholder="API key" className={input} />
          <input name="apiSecret" required minLength={8} type="password" autoComplete="off" placeholder="API secret" className={input} />
          {account.source === 'OKX_EU' && <input name="passphrase" required type="password" autoComplete="off" placeholder="Passphrase" className={input} />}
          <button className={button}>{t('saveKeys')}</button>
        </form>
      )}
      {!SYNC_SOURCES.has(account.source) && <p className="text-xs text-[var(--muted)]">{t('syncSoon')}</p>}
      {msg && <p className="text-sm text-[var(--muted)]">{msg}</p>}
      {runs.length > 0 && (
        <ul className="text-xs text-[var(--muted)]">
          {runs.slice(0, 5).map((r) => (
            <li key={r.id}>
              {new Date(r.startedAt).toLocaleString(locale)} · {r.status}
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

export function Accounts() {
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
      <Link href="/" className="text-sm text-[var(--accent)]">← PIT-38</Link>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {accounts?.map((a) => <AccountCard key={a.id} account={a} onChange={load} />)}
      <form action={add} className="flex gap-2 text-sm">
        <select name="source" className={input}>{SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <input name="label" required maxLength={80} placeholder={t('label')} className={input} />
        <button className={button}>{t('add')}</button>
      </form>
      <TelegramLink />
    </section>
  );
}
