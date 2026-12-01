/**
 * Manual operations (#33): ADJUSTMENT, CRYPTO_PAYMENT and TRADE entered by the user with a mandatory
 * justification. Each entry is stored like an imported one — an immutable MANUAL RawRecord (the user's
 * input and reason), a LedgerEvent with legs and a rule classification from `@finoryt/ledger` — and audited.
 * Supporting documents (uploads) are a follow-up; the justification text is the evidence for now.
 */
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@finoryt/database';
import { AssetQualifier, classifyEvent, type LedgerEvent } from '@finoryt/ledger';
import { warsawLocalDate } from '@finoryt/shared';
import { z } from 'zod';

const DECIMAL = /^\d+(\.\d+)?$/;
const POSITIVE = (v: string) => DECIMAL.test(v) && /[1-9]/.test(v);
const ASSET = z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9]{2,20}$/, 'asset must be a ticker like BTC or PLN'));
const MONEY = z.object({
  amount: z.string().refine(POSITIVE, 'amount must be a positive decimal string like "123.45"'),
  currency: z.string().regex(/^[A-Z]{3}$/, 'currency must be an ISO 4217 code'),
});

export const MANUAL_EVENT_TYPES = ['ADJUSTMENT', 'CRYPTO_PAYMENT', 'TRADE'] as const;

export const ManualEventBody = z
  .object({
    type: z.enum(MANUAL_EVENT_TYPES),
    /** Optional own account; defaults to the user's "Manual" account (created on first use). */
    accountId: z.uuid().optional(),
    occurredAt: z.iso.datetime({ offset: true }),
    reason: z.string().trim().min(3, 'a justification is required').max(1000),
    note: z.string().trim().max(500).optional(),
    legs: z
      .array(z.object({ role: z.enum(['IN', 'OUT', 'FEE']), asset: ASSET, quantity: z.string().refine(POSITIVE, 'quantity must be a positive decimal string') }))
      .max(10)
      .default([]),
    counterValue: MONEY.optional(),
    lines: z.array(MONEY.extend({ taxKind: z.enum(['VC_DISPOSAL_REVENUE', 'VC_ACQUISITION_COST', 'VC_DISPOSAL_COST']) })).max(20).optional(),
  })
  .superRefine((b, ctx) => {
    const count = (role: string) => b.legs.filter((l) => l.role === role).length;
    if (b.type === 'TRADE' && (count('IN') !== 1 || count('OUT') !== 1)) ctx.addIssue({ code: 'custom', path: ['legs'], message: 'a trade needs exactly one IN and one OUT leg' });
    if (b.type === 'CRYPTO_PAYMENT') {
      if (count('OUT') !== 1) ctx.addIssue({ code: 'custom', path: ['legs'], message: 'a payment needs exactly one OUT leg (the crypto spent)' });
      if (!b.counterValue) ctx.addIssue({ code: 'custom', path: ['counterValue'], message: 'the value of the goods/services received is required' });
    }
    if (b.type === 'ADJUSTMENT' && !b.lines?.length) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'an adjustment needs at least one tax line' });
    if (b.type !== 'ADJUSTMENT' && b.lines) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'tax lines are only accepted for ADJUSTMENT' });
    if (b.type !== 'CRYPTO_PAYMENT' && b.counterValue) ctx.addIssue({ code: 'custom', path: ['counterValue'], message: 'counterValue is only accepted for CRYPTO_PAYMENT' });
  });

export type ManualEventInput = z.infer<typeof ManualEventBody>;

/** Payload stored in the MANUAL raw record; `adjustment` is read back when an ADJUSTMENT is reset. */
export interface ManualPayload {
  input: ManualEventInput;
}

export function adjustmentFromPayload(payload: unknown): LedgerEvent['adjustment'] {
  const input = (payload as Partial<ManualPayload> | null)?.input;
  return input?.type === 'ADJUSTMENT' && input.lines ? { reason: input.reason, lines: input.lines } : undefined;
}

export async function createManualEvent(prisma: PrismaClient, assets: AssetQualifier, userId: string, input: ManualEventInput): Promise<string> {
  const account = input.accountId
    ? await prisma.exchangeAccount.findFirst({ where: { id: input.accountId, userId } })
    : ((await prisma.exchangeAccount.findFirst({ where: { userId, source: 'MANUAL' }, orderBy: { createdAt: 'asc' } })) ?? (await prisma.exchangeAccount.create({ data: { userId, source: 'MANUAL', label: 'Manual' } })));
  if (!account) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND' });

  const key = `manual:${randomUUID()}`;
  const occurredAt = new Date(input.occurredAt).toISOString();
  const event: LedgerEvent = {
    id: `${account.id}:${key}`,
    source: account.source,
    accountId: account.id,
    type: input.type,
    channel: 'MANUAL',
    occurredAt,
    legs: input.legs,
    rawKeys: [key],
    ...(input.counterValue && { counterValue: input.counterValue }),
    ...(input.type === 'ADJUSTMENT' && input.lines && { adjustment: { reason: input.reason, lines: input.lines } }),
    ...(input.note && { note: input.note }),
  };
  const auto = classifyEvent(event, { assets });
  const reasons = auto.reasons.includes(input.reason) ? auto.reasons : [...auto.reasons, `Manual entry: ${input.reason}`];

  await prisma.$transaction(async (tx) => {
    const run = await tx.syncRun.create({ data: { userId, accountId: account.id, origin: 'MANUAL', adapterVersion: 'manual-1', status: 'SUCCEEDED', finishedAt: new Date(), stats: { manual: 1 } } });
    await tx.rawRecord.create({ data: { userId, accountId: account.id, syncRunId: run.id, dataset: 'manual', idempotencyKey: key, payload: { input } satisfies ManualPayload as never } });
    await tx.ledgerEvent.create({
      data: {
        id: event.id,
        userId,
        accountId: account.id,
        type: event.type,
        channel: 'MANUAL',
        occurredAt: new Date(occurredAt),
        localDate: new Date(`${warsawLocalDate(occurredAt)}T00:00:00Z`),
        rawKeys: event.rawKeys,
        note: input.note ?? null,
        counterValueAmount: input.counterValue?.amount ?? null,
        counterValueCurrency: input.counterValue?.currency ?? null,
        legs: { create: input.legs.map((l, position) => ({ position, role: l.role, asset: l.asset, quantity: l.quantity })) },
      },
    });
    await tx.classification.create({ data: { eventId: event.id, kind: auto.kind, reviewStatus: auto.reviewStatus, ruleId: auto.ruleId, reasons, lines: auto.lines as never, decidedBy: userId } });
    await tx.auditLog.create({
      data: { userId, actor: userId, action: 'event.manual.created', entity: 'ledgerEvent', entityId: event.id, after: { input, classification: { kind: auto.kind, reviewStatus: auto.reviewStatus } } as never },
    });
  });
  return event.id;
}
