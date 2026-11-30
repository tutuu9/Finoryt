/** Bot texts (PL/EN), amount formatting and the main PIT-38 message. Official field names stay Polish. */
import { InlineKeyboard } from 'grammy';
import type { SnapshotView } from '../tax/calculation.service.js';
import type { AccountStatus, Prefs } from './services.js';

type L = 'pl' | 'en';
const T = {
  title: { pl: 'PIT-38 · kryptowaluty', en: 'PIT-38 · crypto' },
  noSnapshot: { pl: 'Brak wyliczenia. Naciśnij „Przelicz”.', en: 'No calculation yet. Press “Recalculate”.' },
  final: { pl: '✅ Wyliczenie końcowe', en: '✅ Final calculation' },
  preliminary: { pl: '⚠️ Wyliczenie wstępne', en: '⚠️ Preliminary calculation' },
  stale: { pl: '🔄 Dane zmieniły się od ostatniego wyliczenia — przelicz.', en: '🔄 Data changed since the last calculation — recalculate.' },
  review: { pl: 'Do sprawdzenia', en: 'To review' },
  hidden: { pl: '••• (kwoty ukryte — Ustawienia)', en: '••• (amounts hidden — Settings)' },
  calculated: { pl: 'Wyliczono', en: 'Calculated' },
  btnPit: { pl: '🇵🇱 PIT-38', en: '🇵🇱 PIT-38' },
  btnRecalc: { pl: '🧮 Przelicz', en: '🧮 Recalculate' },
  btnAccounts: { pl: '🏦 Giełdy', en: '🏦 Exchanges' },
  btnSettings: { pl: '⚙️ Ustawienia', en: '⚙️ Settings' },
  btnApp: { pl: '📱 Aplikacja', en: '📱 App' },
  btnReview: { pl: '📝 Do sprawdzenia', en: '📝 To review' },
  btnBack: { pl: '⬅️ Wstecz', en: '⬅️ Back' },
  accounts: { pl: 'Giełdy i synchronizacja', en: 'Exchanges and sync' },
  noAccounts: { pl: 'Brak kont. Dodaj konto w aplikacji Finoryt.', en: 'No accounts. Add one in the Finoryt app.' },
  noKey: { pl: 'brak klucza API', en: 'no API key' },
  never: { pl: 'jeszcze nie synchronizowano', en: 'never synced' },
  syncQueued: { pl: '🔄 Synchronizacja uruchomiona.', en: '🔄 Sync started.' },
  settings: { pl: 'Ustawienia', en: 'Settings' },
  amounts: { pl: 'Kwoty w czacie', en: 'Amounts in chat' },
  on: { pl: 'widoczne', en: 'shown' },
  off: { pl: 'ukryte', en: 'hidden' },
  year: { pl: 'Rok podatkowy', en: 'Tax year' },
  language: { pl: 'Język', en: 'Language' },
  reminders: { pl: 'Przypomnienia o terminach', en: 'Deadline reminders' },
  privacy: {
    pl: 'Uwaga: wiadomości z botem są przechowywane na serwerach Telegrama.',
    en: 'Note: bot messages are stored on Telegram servers.',
  },
  error: { pl: 'Nie udało się', en: 'Failed' },
} as const;
export const t = (key: keyof typeof T, l: L): string => T[key][l];

const FIELDS = ['revenue', 'costsYear', 'costsPrior', 'income', 'excessCosts', 'taxDue'] as const;

/** Formats a decimal string as PLN for display (string-based; no float conversion). */
export function formatPln(value: string, l: L): string {
  const [int = '0', frac = ''] = value.replace('-', '').split('.');
  const sep = l === 'pl' ? ' ' : ',';
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  const decimals = frac ? (l === 'pl' ? ',' : '.') + frac.padEnd(2, '0') : '';
  return `${value.startsWith('-') ? '-' : ''}${grouped}${decimals} zł`;
}

export function renderSummary(prefs: Prefs, snapshot: SnapshotView | null, reviewCount: number): string {
  const l = prefs.locale;
  const lines = [`📊 ${t('title', l)} ${prefs.taxYear}`, ''];
  if (!snapshot || !snapshot.result.fields) {
    lines.push(t('noSnapshot', l));
  } else {
    const r = snapshot.result;
    lines.push(r.status === 'FINAL' ? t('final', l) : t('preliminary', l));
    if (snapshot.stale) lines.push(t('stale', l));
    lines.push('');
    for (const f of FIELDS) {
      const num = r.fieldNumbers?.[f] ? `poz. ${r.fieldNumbers[f]} · ` : '';
      const value = prefs.showAmounts ? formatPln(r.fields![f], l) : '•••';
      lines.push(`${num}${r.labelsPl[f]}: ${value}`);
    }
    if (!prefs.showAmounts) lines.push('', t('hidden', l));
    lines.push('', `${t('calculated', l)}: ${snapshot.createdAt.slice(0, 16).replace('T', ' ')} UTC`);
  }
  lines.push(`${t('review', l)}: ${reviewCount}`);
  return lines.join('\n');
}

export function mainKeyboard(l: L, miniAppUrl?: string | null): InlineKeyboard {
  const kb = new InlineKeyboard();
  // Mini App (web app inside Telegram) needs an https URL.
  if (miniAppUrl?.startsWith('https://')) kb.webApp(t('btnApp', l), miniAppUrl).webApp(t('btnReview', l), `${miniAppUrl}/review`).row();
  return kb
    .text(t('btnPit', l), 'pit').text(t('btnRecalc', l), 'calc').row()
    .text(t('btnAccounts', l), 'acc').text(t('btnSettings', l), 'set');
}

export function renderAccounts(accounts: AccountStatus[], l: L): { text: string; keyboard: InlineKeyboard } {
  const keyboard = new InlineKeyboard();
  if (accounts.length === 0) return { text: t('noAccounts', l), keyboard: keyboard.text(t('btnBack', l), 'pit') };
  const lines = [`🏦 ${t('accounts', l)}`, ''];
  for (const a of accounts) {
    const run = a.lastRun ? `${a.lastRun.status}${a.lastRun.finishedAt ? ` · ${a.lastRun.finishedAt.slice(0, 16).replace('T', ' ')} UTC` : ''}${a.lastRun.errorCode ? ` · ${a.lastRun.errorCode}` : ''}` : t('never', l);
    lines.push(`• ${a.label} (${a.source}) — ${a.hasCredential ? run : t('noKey', l)}`);
    if (a.hasCredential) keyboard.text(`🔄 ${a.label}`, `sync:${a.id}`).row();
  }
  keyboard.text(t('btnBack', l), 'pit');
  return { text: lines.join('\n'), keyboard };
}

export function renderSettings(prefs: Prefs, years: number[]): { text: string; keyboard: InlineKeyboard } {
  const l = prefs.locale;
  const text = [`⚙️ ${t('settings', l)}`, '', `${t('amounts', l)}: ${prefs.showAmounts ? t('on', l) : t('off', l)}`, `${t('year', l)}: ${prefs.taxYear}`, `${t('language', l)}: ${l.toUpperCase()}`, `${t('reminders', l)}: ${prefs.remindersEnabled ? t('on', l) : t('off', l)}`, '', t('privacy', l)].join('\n');
  const keyboard = new InlineKeyboard()
    .text(`${t('amounts', l)}: ${prefs.showAmounts ? t('off', l) : t('on', l)}`, `set:amounts:${prefs.showAmounts ? 0 : 1}`).row();
  keyboard.text(`${t('reminders', l)}: ${prefs.remindersEnabled ? t('off', l) : t('on', l)}`, `set:reminders:${prefs.remindersEnabled ? 0 : 1}`).row();
  for (const y of years) keyboard.text(`${y === prefs.taxYear ? '● ' : ''}${y}`, `set:year:${y}`);
  keyboard.row().text('PL', 'set:lang:pl').text('EN', 'set:lang:en').row().text(t('btnBack', l), 'pit');
  return { text, keyboard };
}
