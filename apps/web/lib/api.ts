/** Same-origin API client (cookies are sent automatically; /api is proxied to the Finoryt API). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

/** Sent when the API no longer accepts the session, so that the app can ask to sign in again. */
export const SESSION_ENDED = 'finoryt:session-ended';

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
  });
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (res.status === 401 && path !== '/api/v1/me' && !path.startsWith('/api/auth/')) window.dispatchEvent(new Event(SESSION_ENDED));
  if (!res.ok) throw new ApiError(res.status, typeof body.code === 'string' ? body.code : `HTTP_${res.status}`);
  return body as T;
}

export const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });

export type SourceField = 'revenue' | 'costsYear';
export type Field = SourceField | 'costsPrior' | 'income' | 'excessCosts' | 'taxBase' | 'rate' | 'tax' | 'foreignTax' | 'taxDue';

export interface SnapshotEntry {
  id: string;
  taxKind: string;
  field: SourceField | null;
  included: boolean;
  pln: string | null;
  conversion: { amount: string; currency: string; mid: string; table: string; effectiveDate: string } | null;
}

export interface Blocker {
  code: string;
  message: string;
  entryIds?: string[];
}

type CarryForwardOrigin = 'FINORYT_SNAPSHOT' | 'MANUAL_FILED_RETURN';

export interface Snapshot {
  id: string;
  status: 'FINAL' | 'PRELIMINARY' | 'UNSUPPORTED';
  stale: boolean;
  createdAt: string;
  result: {
    fields: Partial<Record<Field, string>> | null;
    fieldNumbers: Partial<Record<Field, string | null>> | null;
    labelsPl: Record<Field, string>;
    entries?: SnapshotEntry[];
    carryForwardUsed?: { origin: CarryForwardOrigin; amount: string } | null;
    blockers: Blocker[];
    warnings?: { code: string; message: string }[];
  };
}

/** Inclusive range of calendar days (YYYY-MM-DD). */
export interface DayRange {
  from: string;
  to: string;
}

export type SourceProblem =
  | { code: 'NEVER_SYNCED' | 'LAST_SYNC_INCOMPLETE' }
  | { code: 'LAST_SYNC_FAILED'; errorCode: string | null }
  | { code: 'SYNC_OUTDATED'; range: DayRange }
  | { code: 'TRADES_NOT_COVERED'; ranges: DayRange[] }
  | { code: 'RECORDS_NOT_MAPPED'; count: number };

export interface Completeness {
  sourcesComplete: boolean;
  sources: { accountId: string; label: string; source: string; lastSyncAt: string | null; covered: DayRange[]; problems: SourceProblem[] }[];
  operationsToReview: number;
  unknownAssets: { asset: string; operations: number }[];
}

export interface EventSummary {
  id: string;
  accountLabel: string;
  type: string;
  channel: string | null;
  status?: string;
  occurredAt: string;
  localDate: string;
  legs: { role: string; asset: string; quantity: string }[];
  classification: { kind: string; reviewStatus: string; reasons: string[] } | null;
}

export interface EventDetail extends EventSummary {
  status: string;
  source: string;
  note: string | null;
  rawRecords: { dataset: string; externalId: string | null; idempotencyKey: string; payload: unknown; createdAt: string }[];
  classificationHistory: {
    id: string;
    kind: string;
    reviewStatus: string;
    ruleId: string;
    reasons: string[];
    lines: { id: string; taxKind: string; amount: string; currency: string }[];
    decidedBy: string | null;
    createdAt: string;
    supersededAt: string | null;
  }[];
  lastCalculation: {
    snapshotId: string;
    createdAt: string;
    entries: Pick<SnapshotEntry, 'id' | 'pln' | 'included' | 'conversion'>[];
  } | null;
}

export interface CarryForward {
  taxYear: number;
  fromYear: number;
  candidates: { id: string; origin: CarryForwardOrigin; amount: string; evidence: string | null; selected: boolean; createdAt: string }[];
  snapshotSuggestion: { snapshotId: string; amount: string; createdAt: string } | null;
  discrepancy: boolean;
}

export const del = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'DELETE', body: JSON.stringify(body) });

/** Decimal string → "4 850,00 zł" / "4,850.00 zł" without converting to a float. */
export function formatPln(value: string, locale: string): string {
  const negative = value.startsWith('-');
  const [int = '0', frac = ''] = value.replace('-', '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'pl' ? ' ' : ',');
  return `${negative ? '-' : ''}${grouped}${frac ? (locale === 'pl' ? ',' : '.') + frac.padEnd(2, '0') : ''} zł`;
}
