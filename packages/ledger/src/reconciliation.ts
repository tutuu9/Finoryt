import { Dec, sha256Hex, canonicalJson } from '@finoryt/shared';
import { FIAT_CURRENCIES } from './assets.js';
import type { Activity } from './finance.js';
import { reconcileTransfers, type TransferDecision } from './transfers.js';

type Kind = 'DUPLICATE' | 'SPLIT' | 'FX';
export interface GroupDecision {
  key: string;
  accepted: boolean;
  keepId: string | null;
  ids: string[];
  kind: string;
}
export interface Group {
  key: string;
  kind: Kind;
  ids: string[];
  status: 'REVIEW' | 'AUTO' | 'CONFIRMED' | 'REJECTED';
  keepId: string | null;
  rate?: string;
  from?: string;
  to?: string;
}
type Evidence = Pick<Activity, 'id' | 'accountId' | 'kind' | 'occurredAt' | 'legs' | 'relatedAsset'>;
const byId = (a: Evidence, b: Evidence) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const legs = (row: Evidence, loose = false) =>
  row.legs
    .map((l) =>
      JSON.stringify([
        l.role,
        loose ? l.asset.replace(/^(ETF|STOCK|SECURITY):/, 'SEC:') : l.asset,
        new Dec(l.quantity).toFixed(),
      ]),
    )
    .sort();

// Bind decisions to effective facts, so a later re-map cannot inherit a stale confirmation.
export function groupKey(kind: Kind, rows: Evidence[]) {
  return sha256Hex(
    canonicalJson([
      kind,
      [...rows]
        .sort(byId)
        .map((r) => [r.id, r.accountId, r.kind, r.occurredAt ?? null, r.relatedAsset ?? null, legs(r)]),
    ]),
  );
}
function duplicateKey(row: Activity) {
  if (!row.legs.length || row.source === 'MANUAL' || !row.occurredAt) return;
  return JSON.stringify([
    row.accountId,
    row.kind,
    row.occurredAt.slice(0, 19),
    row.relatedAsset ?? null,
    legs(row, true),
  ]);
}
export function conversion(row: Activity) {
  if (row.kind !== 'FX') return;
  const from = row.legs.find((l) => l.role === 'OUT'),
    to = row.legs.find((l) => l.role === 'IN');
  if (!from || !to || !new Dec(from.quantity).gt(0)) return;
  return { from: from.asset, to: to.asset, rate: new Dec(to.quantity).div(from.quantity).toFixed() };
}

interface Movement {
  row: Activity;
  day: number;
  side: 'OUT' | 'IN';
  asset: string;
  qty: Dec;
}
function movement(row: Activity): Movement | undefined {
  const principal = row.legs.filter((l) => l.role !== 'FEE');
  const l = principal[0];
  if (!l || l.role === 'FEE' || principal.length !== 1 || !new Dec(l.quantity).gt(0)) return;
  if (
    ![
      'BANK_TRANSFER',
      'TRANSFER',
      'EXCHANGE',
      l.role === 'OUT' ? 'FIAT_WITHDRAWAL' : 'FIAT_DEPOSIT',
      l.role === 'OUT' ? 'TRANSFER_OUT' : 'TRANSFER_IN',
    ].includes(row.kind)
  )
    return;
  return { row, day: Date.parse(row.date) / 86400000, side: l.role, asset: l.asset, qty: new Dec(l.quantity) };
}

function push<T>(map: Map<string, T[]>, key: string, item: T) {
  const list = map.get(key) ?? [];
  list.push(item);
  map.set(key, list);
}

// Generate from one owner's full history. Exact duplicate candidates never auto-collapse.
// Accepted groups are reconstructed independently of discovery caps.
export function reconcile(
  history: Activity[],
  pairs: TransferDecision[] = [],
  refs: ReadonlyMap<string, string> = new Map(),
  decisions: GroupDecision[] = [],
) {
  const rows = [...history].sort(byId);
  const index = new Map(rows.map((r) => [r.id, r]));
  const saved = new Map(decisions.map((d) => [d.key, d]));
  const groups = new Map<string, Group>();
  const excluded = new Set<string>();
  const reserved = new Set<string>();
  const locked = new Set<string>();
  const limited = new Set<string>();
  const keepers = new Set<string>();
  const duplicates = new Map<string, Activity[]>();
  for (const pair of pairs)
    if (pair.accepted && index.has(pair.inId) && index.has(pair.outId)) {
      locked.add(pair.inId);
      locked.add(pair.outId);
    }
  function propose(kind: Kind, members: Activity[]) {
    const ids = members.map((r) => r.id).sort();
    const key = groupKey(kind, members);
    const decision = saved.get(key);
    const keepId = decision?.keepId ?? null;
    const group: Group = {
      key,
      kind,
      ids,
      keepId,
      status: decision ? (decision.accepted ? 'CONFIRMED' : 'REJECTED') : 'REVIEW',
    };
    if (kind === 'FX') {
      const fx = conversion({ ...members[0]!, kind: 'FX', legs: members.flatMap((m) => m.legs) });
      if (!fx) return;
      Object.assign(group, fx);
    }
    groups.set(key, group);
    return group;
  }
  for (const r of rows) {
    const k = duplicateKey(r);
    if (k) push(duplicates, k, r);
  }
  const compatible = (members: Activity[]) => new Set(members.map((r) => refs.get(r.id)).filter(Boolean)).size <= 1;
  for (const bucket of duplicates.values()) {
    if (bucket.length > 16) {
      for (const r of bucket) limited.add(r.id);
      continue;
    }
    for (const [i, a] of bucket.entries())
      for (const b of bucket.slice(i + 1)) {
        if (compatible([a, b])) propose('DUPLICATE', [a, b]);
      }
  }
  const accepted = decisions.filter((d) => d.accepted).sort((a, b) => a.key.localeCompare(b.key));
  for (const d of accepted) {
    const members = d.ids.map((id) => index.get(id)).filter((r): r is Activity => !!r);
    if (
      members.length !== d.ids.length ||
      !compatible(members) ||
      members.some((r) => locked.has(r.id) && r.id !== d.keepId)
    )
      continue;
    if (
      d.kind === 'DUPLICATE' &&
      d.keepId &&
      d.ids.includes(d.keepId) &&
      members.length === 2 &&
      groupKey('DUPLICATE', members) === d.key
    ) {
      const other = d.ids.find((id) => id !== d.keepId)!;
      keepers.add(d.keepId);
      excluded.add(other);
      propose('DUPLICATE', members);
    }
  }
  for (const d of accepted) {
    if (d.kind !== 'SPLIT' && d.kind !== 'FX') continue;
    const members = d.ids.map((id) => index.get(id)).filter((r): r is Activity => !!r);
    if (
      members.length !== d.ids.length ||
      groupKey(d.kind, members) !== d.key ||
      !compatible(members) ||
      members.some((r) => locked.has(r.id) || excluded.has(r.id))
    )
      continue;
    propose(d.kind, members);
    for (const r of members) reserved.add(r.id);
  }
  const active = rows.filter((r) => !excluded.has(r.id) && !reserved.has(r.id));
  const direct = reconcileTransfers(active, pairs, refs);
  const movements = active
    .filter((r) => !locked.has(r.id))
    .map(movement)
    .filter((p): p is Movement => !!p);
  const buckets = new Map<string, Movement[]>();
  function slot(p: Movement, day: number, side: string) {
    return JSON.stringify([day, side, p.row.kind === 'EXCHANGE' ? 'FX' : p.asset]);
  }
  for (const p of movements) push(buckets, slot(p, p.day, p.side), p);
  const partsLimit = 16;
  const incompleteSlots = new Set<string>();
  function incomplete(p: Movement) {
    limited.add(p.row.id);
    for (let i = -3; i <= 3; i++) incompleteSlots.add(slot(p, p.day + i, p.side === 'OUT' ? 'IN' : 'OUT'));
  }
  const strong = new Set<string>();
  for (const p of movements) {
    const fx = p.row.kind === 'EXCHANGE';
    if (fx && p.side !== 'OUT') continue;
    const pool: Movement[] = [];
    for (let i = -3; i <= 3; i++) {
      const part = buckets.get(slot(p, p.day + i, p.side === 'OUT' ? 'IN' : 'OUT')) ?? [];
      if (part.length > 64) {
        incomplete(p);
        break;
      }
      for (const q of part) {
        if (
          fx
            ? p.asset !== q.asset && FIAT_CURRENCIES.has(p.asset) && FIAT_CURRENCIES.has(q.asset)
            : p.row.accountId !== q.row.accountId && q.qty.lt(p.qty)
        )
          pool.push(q);
      }
    }
    if (pool.length > partsLimit || limited.has(p.row.id)) {
      incomplete(p);
      continue;
    }
    if (fx) {
      for (const q of pool) {
        const g = propose('FX', [p.row, q.row]);
        if (g && p.row.accountId === q.row.accountId && p.row.occurredAt && p.row.occurredAt === q.row.occurredAt)
          strong.add(g.key);
      }
      continue;
    }
    // A single debit may settle in two/three credits, or vice versa.
    const options: Activity[][] = [];
    function search(start: number, sum: Dec, chosen: Movement[]) {
      for (let j = start; j < pool.length; j++) {
        const q = pool[j]!;
        const next = sum.plus(q.qty);
        if (next.gt(p.qty)) continue;
        const parts = [...chosen, q];
        if (next.eq(p.qty)) {
          const members = [p.row, ...parts.map((m) => m.row)];
          if (compatible(members)) options.push(members);
        } else if (parts.length < 3) search(j + 1, next, parts);
      }
    }
    search(0, new Dec(0), []);
    if (options.length > 12) {
      limited.add(p.row.id);
      for (const q of pool) limited.add(q.row.id);
      continue;
    }
    for (const members of options) {
      const g = propose('SPLIT', members);
      if (g && (FIAT_CURRENCIES.has(p.asset) || members.every((m) => refs.has(m.id)))) strong.add(g.key);
    }
  }
  for (const key of incompleteSlots) for (const p of buckets.get(key) ?? []) limited.add(p.row.id);
  const counts = new Map<string, number>();
  const blocked = new Set(limited);
  for (const g of groups.values()) {
    if (g.status === 'CONFIRMED') continue;
    if (
      g.ids.some((id) => excluded.has(id) || reserved.has(id) || locked.has(id)) ||
      (g.kind === 'DUPLICATE' && g.ids.every((id) => keepers.has(id)))
    ) {
      groups.delete(g.key);
      continue;
    }
    if (g.status === 'REJECTED') continue;
    for (const id of g.ids) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      blocked.add(id);
    }
  }
  for (const g of groups.values()) {
    if (g.status !== 'REVIEW' || !strong.has(g.key)) continue;
    if (
      g.ids.every(
        (id) => counts.get(id) === 1 && !limited.has(id) && (!direct.has(id) || direct.get(id)?.status === 'UNMATCHED'),
      )
    ) {
      g.status = 'AUTO';
      for (const id of g.ids) reserved.add(id);
    }
  }
  const transfers = direct;
  for (const id of reserved) transfers.delete(id);
  for (const [id, m] of transfers) {
    if (m.status === 'AUTO' && (blocked.has(id) || blocked.has(m.candidates[0]!.id))) {
      m.status = 'REVIEW';
      transfers.get(m.candidates[0]!.id)!.status = 'REVIEW';
    }
  }
  return { groups: [...groups.values()], excluded, reserved, transfers, limited, keepers };
}
