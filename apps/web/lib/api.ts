/** Same-origin API client (cookies are sent automatically; /api is proxied to the Finoryt API). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
  });
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) throw new ApiError(res.status, typeof body.code === 'string' ? body.code : `HTTP_${res.status}`);
  return body as T;
}

export const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });

export type Field = 'revenue' | 'costsYear' | 'costsPrior' | 'income' | 'excessCosts' | 'taxDue';

export interface Snapshot {
  id: string;
  status: 'FINAL' | 'PRELIMINARY' | 'UNSUPPORTED';
  stale: boolean;
  createdAt: string;
  result: {
    fields: Record<Field, string> | null;
    fieldNumbers: Record<Field, string | null> | null;
    labelsPl: Record<Field, string>;
    blockers: { code: string; message: string }[];
  };
}

export interface EventSummary {
  id: string;
  accountLabel: string;
  type: string;
  channel: string | null;
  occurredAt: string;
  legs: { role: string; asset: string; quantity: string }[];
  classification: { kind: string; reviewStatus: string; reasons: string[] } | null;
}

/** Decimal string → "4 850,00 zł" / "4,850.00 zł" without converting to a float. */
export function formatPln(value: string, locale: string): string {
  const negative = value.startsWith('-');
  const [int = '0', frac = ''] = value.replace('-', '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'pl' ? ' ' : ',');
  return `${negative ? '-' : ''}${grouped}${frac ? (locale === 'pl' ? ',' : '.') + frac.padEnd(2, '0') : ''} zł`;
}
