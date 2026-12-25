import { Dec } from '@finoryt/shared';
import { FIAT_CURRENCIES } from './assets.js';
import type { Activity } from './finance.js';

export type TransferDecision = { outId: string; inId: string; accepted: boolean };
type Side = 'OUT' | 'IN';
type Endpoint = { row: Activity; side: Side; key: string; day: number; explicit: boolean; fiat: boolean };
type Candidate = { description: string; id: string; account: string; date: string; rejected: boolean };
export type TransferMatch = {
  status: 'AUTO' | 'CONFIRMED' | 'REVIEW' | 'UNMATCHED';
  side: Side;
  candidates: Candidate[];
  truncated: boolean;
};

const windowDays = 3;
function endpoint(row: Activity): Endpoint | undefined {
  const principal = row.legs.filter((l) => l.role !== 'FEE');
  const leg = principal[0];
  if (!leg || principal.length !== 1 || leg.role === 'FEE') return;
  const explicit = (
    leg.role === 'IN'
      ? ['TRANSFER_IN', 'FIAT_DEPOSIT', 'TRANSFER', 'BANK_TRANSFER']
      : ['TRANSFER_OUT', 'FIAT_WITHDRAWAL', 'TRANSFER', 'BANK_TRANSFER']
  ).includes(row.kind);
  if (!explicit && row.kind !== (leg.role === 'IN' ? 'INCOME' : 'EXPENSE')) return;
  const qty = new Dec(leg.quantity);
  if (!qty.gt(0)) return;
  return {
    row,
    side: leg.role,
    key: JSON.stringify([leg.asset, qty.toFixed()]),
    day: Date.parse(row.date) / 86400000,
    explicit,
    fiat: FIAT_CURRENCIES.has(leg.asset),
  };
}

function eligible(a: Endpoint, b: Endpoint) {
  return (
    a.side !== b.side &&
    a.row.accountId !== b.row.accountId &&
    a.key === b.key &&
    Math.abs(a.day - b.day) <= windowDays &&
    (a.explicit || b.explicit)
  );
}
const candidate = (p: Endpoint, rejected = false): Candidate => ({
  id: p.row.id,
  account: p.row.account,
  description: p.row.description.slice(0, 100),
  date: p.row.date,
  rejected,
});

// The caller supplies active history and raw transfer references for one owner only.
// Recompute both sides together. A future competing import can demote an automatic match.
export function reconcileTransfers(
  history: Activity[],
  decisions: TransferDecision[] = [],
  refs: ReadonlyMap<string, string> = new Map(),
) {
  const byId = new Map<string, Endpoint>();
  for (const row of history) {
    const p = endpoint(row);
    if (p) byId.set(row.id, p);
  }
  const matches = new Map<string, TransferMatch>();
  const rejected = new Map<string, Set<string>>();
  const allowed = (a: Endpoint, b: Endpoint) => {
    const x = refs.get(a.row.id),
      y = refs.get(b.row.id);
    return eligible(a, b) && (!x || !y || x === y);
  };
  function link(a: Endpoint, b: Endpoint, status: 'AUTO' | 'CONFIRMED') {
    for (const [p, q] of [
      [a, b],
      [b, a],
    ] as const)
      matches.set(p.row.id, { side: p.side, status, candidates: [candidate(q)], truncated: false });
  }
  for (const d of decisions) {
    const out = byId.get(d.outId),
      inc = byId.get(d.inId);
    if (!out || !inc || out.side !== 'OUT' || !allowed(out, inc)) continue;
    if (d.accepted) link(out, inc, 'CONFIRMED');
    else {
      const set = rejected.get(d.outId) ?? new Set<string>();
      set.add(d.inId);
      rejected.set(d.outId, set);
    }
  }

  const buckets = new Map<string, Endpoint[]>();
  const key = (side: Side, p: Endpoint, day: number) => side + day + '|' + p.key;
  const free = [...byId.values()]
    .filter((p) => !matches.has(p.row.id))
    .sort((a, b) => a.row.id.localeCompare(b.row.id));
  for (const p of free) {
    const k = key(p.side, p, p.day);
    const group = buckets.get(k) ?? [];
    group.push(p);
    buckets.set(k, group);
  }
  const unique = new Map<string, Endpoint>();
  for (const p of free) {
    const candidates: Candidate[] = [];
    let truncated = false;
    const opposite = p.side === 'IN' ? 'OUT' : 'IN';
    // Cap work on large sets of identical payments. Never infer uniqueness from a truncated set.
    for (let i = -windowDays; i <= windowDays; i++) {
      const group = buckets.get(key(opposite, p, p.day + i)) ?? [];
      if (group.length > 64) truncated = true;
      for (const q of group.slice(0, 64)) {
        if (!allowed(p, q)) continue;
        const [out, inc] = p.side === 'OUT' ? [p, q] : [q, p];
        candidates.push(candidate(q, rejected.get(out.row.id)?.has(inc.row.id)));
      }
    }
    const open = candidates.filter((c) => !c.rejected);
    if (!truncated && open.length === 1) unique.set(p.row.id, byId.get(open[0]!.id)!);
    if (p.explicit || candidates.length || truncated)
      matches.set(p.row.id, {
        side: p.side,
        status: open.length || truncated ? 'REVIEW' : 'UNMATCHED',
        candidates,
        truncated,
      });
  }
  for (const [id, q] of unique) {
    const p = byId.get(id)!;
    if (
      p.side === 'OUT' &&
      p.explicit &&
      q.explicit &&
      unique.get(q.row.id) === p &&
      (p.fiat || (refs.has(id) && refs.has(q.row.id)))
    )
      link(p, q, 'AUTO');
  }
  return matches;
}
