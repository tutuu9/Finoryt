/**
 * Carry-forward of excess costs from the previous year (art. 22 ust. 16 updof, #34).
 * Candidates for tax year Y come from year Y−1: the Finoryt snapshot value (excessCosts of the latest
 * Y−1 snapshot) and/or the amount from the return the user actually filed (with evidence text).
 * Exactly one candidate is selected; the tax engine reports CARRY_FORWARD_DISCREPANCY when they differ.
 * Rows are append-only; selection changes are audited and mark the year's snapshot stale.
 */
import { BadRequestException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { PrismaClient } from '@finoryt/database';
import { z } from 'zod';

const Body = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('manual'),
    amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'amount must be a non-negative PLN amount like "1234.56"'),
    evidence: z.string().trim().min(3, 'describe where the amount comes from (e.g. filed PIT-38 for the year, poz. …)').max(1000),
    select: z.boolean().default(true),
  }),
  z.object({ action: z.literal('snapshot'), select: z.boolean().default(true) }),
  z.object({ action: z.literal('select'), id: z.uuid() }),
]);

export interface CarryForwardView {
  taxYear: number;
  fromYear: number;
  candidates: { id: string; origin: string; amount: string; evidence: string | null; snapshotId: string | null; selected: boolean; createdAt: string }[];
  /** excessCosts of the latest snapshot of fromYear, if any — offered as a FINORYT_SNAPSHOT candidate. */
  snapshotSuggestion: { snapshotId: string; amount: string; createdAt: string } | null;
  discrepancy: boolean;
}

export const CARRY_FORWARD_AUDIT = 'carry-forward.changed';

export class CarryForwardService {
  constructor(private readonly prisma: PrismaClient) {}

  async get(userId: string, taxYear: number): Promise<CarryForwardView> {
    const fromYear = taxYear - 1;
    const [rows, snapshot] = await Promise.all([
      this.prisma.carryForward.findMany({ where: { userId, fromYear }, orderBy: { createdAt: 'asc' } }),
      this.prisma.reportSnapshot.findFirst({ where: { userId, taxYear: fromYear }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true, result: true } }),
    ]);
    const excess = (snapshot?.result as { fields?: { excessCosts?: string } | null } | null)?.fields?.excessCosts;
    const amounts = new Set(rows.map((r) => r.amount.toFixed(2)));
    return {
      taxYear,
      fromYear,
      candidates: rows.map((r) => ({ id: r.id, origin: r.origin, amount: r.amount.toFixed(2), evidence: r.evidence, snapshotId: r.snapshotId, selected: r.selected, createdAt: r.createdAt.toISOString() })),
      snapshotSuggestion: snapshot && excess ? { snapshotId: snapshot.id, amount: excess, createdAt: snapshot.createdAt.toISOString() } : null,
      discrepancy: amounts.size > 1,
    };
  }

  async change(userId: string, taxYear: number, body: unknown): Promise<CarryForwardView> {
    const parsed = Body.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED', detail: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    const input = parsed.data;
    const fromYear = taxYear - 1;

    await this.prisma.$transaction(async (tx) => {
      const before = await tx.carryForward.findFirst({ where: { userId, fromYear, selected: true }, select: { id: true } });
      let selectId: string | null = null;
      if (input.action === 'manual') {
        const row = await tx.carryForward.create({ data: { userId, fromYear, amount: input.amount, origin: 'MANUAL_FILED_RETURN', evidence: input.evidence } });
        if (input.select) selectId = row.id;
      } else if (input.action === 'snapshot') {
        const view = await this.get(userId, taxYear);
        if (!view.snapshotSuggestion) throw new UnprocessableEntityException({ code: 'NO_SNAPSHOT', detail: `Calculate ${fromYear} first.` });
        const s = view.snapshotSuggestion;
        const row = await tx.carryForward.create({ data: { userId, fromYear, amount: s.amount, origin: 'FINORYT_SNAPSHOT', snapshotId: s.snapshotId, evidence: `Finoryt snapshot ${s.snapshotId} (${s.createdAt})` } });
        if (input.select) selectId = row.id;
      } else if (input.action === 'select') {
        if (!(await tx.carryForward.findFirst({ where: { id: input.id, userId, fromYear } }))) throw new NotFoundException({ code: 'CARRY_FORWARD_NOT_FOUND' });
        selectId = input.id;
      }
      if (selectId) {
        await tx.carryForward.updateMany({ where: { userId, fromYear, selected: true }, data: { selected: false } });
        await tx.carryForward.update({ where: { id: selectId }, data: { selected: true } });
      }
      await tx.auditLog.create({
        data: { userId, actor: userId, action: CARRY_FORWARD_AUDIT, entity: 'carryForward', entityId: String(taxYear), before: { selected: before?.id ?? null }, after: { ...input, selected: selectId ?? before?.id ?? null } as never },
      });
    });
    return this.get(userId, taxYear);
  }
}
