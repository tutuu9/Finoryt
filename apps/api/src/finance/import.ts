import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaClient, Prisma } from '@finoryt/database';
import {
  classifyEvent,
  AssetQualifier,
  type LedgerEvent,
  type StatementBalance,
  type VerifiedStatement,
} from '@finoryt/ledger';
import { canonicalJson, parseDecimal, warsawLocalDate } from '@finoryt/shared';
import { storeStatementBalances } from './checkpoints.js';
import { decodeStatement, type ImportOptions } from './native.js';
import { RowError, type Entry } from './statement.js';

function signature(events: LedgerEvent[]) {
  return canonicalJson(
    events
      .map((e) => ({
        id: e.id,
        type: e.type,
        relatedAsset: e.relatedAsset ?? null,
        at: e.occurredAt,
        note: e.note ?? null,
        legs: e.legs.map((l) => [l.role, l.asset, parseDecimal(l.quantity, 'quantity').toFixed()]),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  );
}

async function newRows(tx: Prisma.TransactionClient, userId: string, accountId: string, entries: Entry[]) {
  const keys = entries.flatMap((e) => (e.legacyKey ? [e.idempotencyKey, e.legacyKey] : [e.idempotencyKey]));
  const known = await tx.rawRecord.findMany({
    where: { userId, accountId, idempotencyKey: { in: keys } },
    select: { idempotencyKey: true, payload: true },
  });
  const existing = new Map(known.map((r) => [r.idempotencyKey, r.payload]));
  const unique = new Map<string, Entry>();
  const conflict = (row: number) => new ConflictException({ code: 'CONFLICT_ROW_' + row });
  for (const entry of entries) {
    const key = entry.idempotencyKey;
    if (entry.legacyKey && existing.has(entry.legacyKey)) {
      const prior = existing.get(entry.legacyKey) as Record<string, unknown>;
      const original = entry.payload._export as { fields: unknown };
      if (!prior._export && canonicalJson(prior) === canonicalJson(original.fields)) continue;
    }
    const prev = unique.get(key);
    if (
      prev &&
      (prev.financeKind !== entry.financeKind ||
        signature(prev.events) !== signature(entry.events) ||
        (!entry.events.length && canonicalJson(prev.payload) !== canonicalJson(entry.payload)))
    )
      throw conflict(entry.row);
    if (!prev) unique.set(key, entry);
  }
  const matches = await tx.ledgerEvent.findMany({
    where: { accountId, userId, rawKeys: { hasSome: [...existing.keys()] } },
    include: { legs: { orderBy: { position: 'asc' } } },
  });
  const signatures = new Map(matches.map((e) => [e.id, e]));
  for (const [key, payload] of existing) {
    const entry = unique.get(key);
    if (!entry) continue;
    if (!entry.events.length) {
      const pair = payload as Record<string, unknown>;
      if (pair.baseAsset !== entry.payload.baseAsset || pair.quoteAsset !== entry.payload.quoteAsset)
        throw conflict(entry.row);
    } else {
      const prior = entry.events.map((e) => {
        const stored = signatures.get(e.id);
        if (!stored || stored.financeKind !== entry.financeKind || stored.status !== 'ACTIVE')
          throw conflict(entry.row);
        return {
          ...e,
          type: stored.type,
          relatedAsset: stored.relatedAsset ?? undefined,
          occurredAt: stored.occurredAt.toISOString(),
          note: stored.note ?? '',
          legs: stored.legs.map((l) => ({ role: l.role, asset: l.asset, quantity: l.quantity.toFixed() })),
        };
      });
      if (
        signature(prior) !== signature(entry.events.map((e) => ({ ...e, note: e.note ?? '' }))) ||
        signatures.has(entry.events[0]!.id + ':rebate') !== entry.events.length > 1
      )
        throw conflict(entry.row);
    }
    unique.delete(key);
  }
  return [...unique.values()];
}

export async function importStatement(
  db: PrismaClient,
  userId: string,
  accountId: string,
  format: 'csv' | 'xlsx',
  bytes: Buffer,
  confirmation?: string,
  options: ImportOptions = {},
) {
  const account = await db.exchangeAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND' });
  let decoded;
  try {
    decoded = await decodeStatement(account, bytes, format, options);
  } catch (err) {
    throw new BadRequestException({ code: err instanceof RowError ? 'INVALID_ROW_' + err.row : 'INVALID_TABLE' });
  }
  return storeEntries(
    db,
    userId,
    accountId,
    decoded.entries,
    {
      profile: decoded.profile,
      sheet: decoded.sheet,
      skippedRows: decoded.skipped,
      options,
      format,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
    confirmation,
    decoded.balances,
  );
}

type Batch =
  | {
      format: 'csv' | 'xlsx';
      sha256: string;
      profile: string;
      sheet: string;
      skippedRows: number[];
      options: ImportOptions;
    }
  | { format: 'trading212'; skippedFills: number; nextCursor: string | null };

export async function storeEntries(
  db: PrismaClient,
  userId: string,
  accountId: string,
  entries: Entry[],
  batch: Batch,
  confirmation?: string,
  balances: VerifiedStatement[] = [],
) {
  const api = batch.format === 'trading212';
  try {
    return await db.$transaction(
      async (tx) => {
        const owned = await tx.exchangeAccount.findFirst({
          where: { userId, id: accountId, ...(api && { source: 'TRADING_212' as const }) },
        });
        if (!owned) throw new NotFoundException();
        const fresh = await newRows(tx, userId, accountId, entries);
        const events = fresh.flatMap((entry) =>
          entry.events.map((event) => ({ event, financeKind: entry.financeKind })),
        );
        const assets = new AssetQualifier();
        const classifications = events
          .filter((e) => !e.financeKind)
          .map(({ event }) => classifyEvent(event, { assets }));
        const rows = new Set(entries.map((e) => e.row)).size;
        const stats = {
          ...batch,
          rows,
          duplicates: rows - new Set(fresh.filter((e) => e.events.length).map((e) => e.row)).size,
          rawInserted: fresh.length,
          eventsInserted: events.length,
          needsReview: classifications.filter((c) => c.reviewStatus === 'NEEDS_REVIEW').length,
          // Amounts stay out of the stored statistics.
          balances: balances.map(({ asset, status, row }) => ({ asset, status, row })),
        };
        // Detects a changed preview; not a secret. The account was checked above and has one owner.
        const token = createHash('sha256')
          .update(canonicalJson({ accountId, stats, keys: fresh.map((e) => e.idempotencyKey) }))
          .digest('hex');
        if (!api && !confirmation)
          return {
            ...stats,
            token,
            balances: balances.map(({ asset, status, row, from, to, opening, closing }): StatementBalance => ({
              asset,
              status,
              row,
              from,
              to,
              opening,
              closing,
            })),
            sample: events.slice(0, 5).map(({ event, financeKind }) => ({
              kind: financeKind ?? event.type,
              date: warsawLocalDate(event.occurredAt),
              legs: event.legs,
            })),
          };
        if (!api && (confirmation !== token || !entries.length))
          throw new ConflictException({ code: 'PREVIEW_CHANGED' });
        const run = await tx.syncRun.create({
          data: {
            userId,
            accountId,
            origin: api ? 'API' : 'FILE',
            status: api && (batch.skippedFills || batch.nextCursor) ? 'PARTIAL' : 'SUCCEEDED',
            adapterVersion: api ? 'trading212-1' : 'statement-3',
            stats,
            finishedAt: new Date(),
          },
        });
        await tx.rawRecord.createMany({
          data: fresh.map((r) => ({
            accountId,
            userId,
            syncRunId: run.id,
            dataset: r.dataset,
            fileRow: api ? null : r.row,
            externalId: r.externalId ?? null,
            idempotencyKey: r.idempotencyKey,
            payload: r.payload as Prisma.InputJsonObject,
          })),
        });
        await tx.ledgerEvent.createMany({
          data: events.map(({ event: e, financeKind }) => ({
            userId,
            accountId,
            id: e.id,
            type: e.type,
            relatedAsset: e.relatedAsset ?? null,
            channel: e.channel ?? null,
            financeKind,
            occurredAt: new Date(e.occurredAt),
            localDate: new Date(warsawLocalDate(e.occurredAt)),
            rawKeys: e.rawKeys,
            note: e.note ?? null,
          })),
        });
        await tx.eventLeg.createMany({
          data: events.flatMap(({ event }) => event.legs.map((l, position) => ({ ...l, eventId: event.id, position }))),
        });
        await tx.classification.createMany({
          data: classifications.map((c) => ({ ...c, lines: c.lines.map((l) => ({ ...l })), decidedBy: 'rule' })),
        });
        await storeStatementBalances(tx, userId, accountId, balances, entries);
        await tx.auditLog.create({
          data: {
            userId,
            actor: userId,
            entity: 'syncRun',
            entityId: run.id,
            action: api ? 'fills.imported' : 'statement.imported',
            after: stats,
          },
        });
        return { ...stats, runId: run.id };
      },
      { isolationLevel: 'Serializable', timeout: 30000 },
    );
  } catch (e) {
    if (['P2002', 'P2034'].includes((e as { code?: string }).code ?? ''))
      throw new ConflictException({ code: 'PREVIEW_CHANGED' });
    throw e;
  }
}
