/**
 * PIT-38 calculation for one user and tax year (FIN-027, #23):
 *   active events of the year (Europe/Warsaw date) + current classifications → NBP rates (cached) →
 *   tax-engine entries → calculatePit38Crypto → immutable ReportSnapshot.
 * The snapshot stores the complete engine input, so it can be recomputed and verified later.
 */
import { duplicateIds } from '../finance/duplicates.js';
import type { PrismaClient } from '@finoryt/database';
import type { FetchLike } from '@finoryt/integrations';
import { toTaxEntries, type Classification, type LedgerEvent } from '@finoryt/ledger';
import { calculatePit38Crypto, ruleSetForYear, type CalculationInput, type CalculationResult, type CarryForwardCandidate } from '@finoryt/tax-engine';
import { canonicalJson } from '@finoryt/shared';
import { CARRY_FORWARD_AUDIT } from './carry-forward.js';
import { RatesRepository } from './rates.repository.js';
import { toClassification, toLedgerEvent } from '../events/ledger-rows.js';

export class CalculationError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export interface SnapshotView {
  id: string;
  taxYear: number;
  status: CalculationResult['status'];
  ruleSetId: string | null;
  engineVersion: string;
  inputHash: string;
  createdAt: string;
  /** True when operations, classifications or carry-forward changed after this snapshot. */
  stale: boolean;
  result: CalculationResult;
  warnings: string[];
}

const yearRange = (year: number) => ({ gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) });

export class CalculationService {
  private readonly rates: RatesRepository;

  constructor(
    private readonly prisma: PrismaClient,
    nbpFetch?: FetchLike,
    today?: () => string,
  ) {
    this.rates = new RatesRepository(prisma, nbpFetch, today);
  }

  async calculate(userId: string, taxYear: number): Promise<SnapshotView> {
    if (!ruleSetForYear(taxYear)) throw new CalculationError('UNSUPPORTED_YEAR', `Tax year ${taxYear} is not supported (no verified rule set).`);

    const rows = await this.prisma.ledgerEvent.findMany({
      where: { userId, account:{userId},id:{notIn:await duplicateIds(this.prisma,userId)}, financeKind: null, status: 'ACTIVE', localDate: yearRange(taxYear) },
      include: { account: { select: { source: true } }, legs: { orderBy: { position: 'asc' } }, classifications: { where: { supersededAt: null }, orderBy: { createdAt: 'desc' }, take: 1 } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });

    const events: LedgerEvent[] = [];
    const classifications = new Map<string, Classification>();
    const currencies = new Set<string>();
    for (const row of rows) {
      events.push(toLedgerEvent(row));
      const c = row.classifications[0];
      if (c) {
        const classification = toClassification(c);
        classifications.set(row.id, classification);
        for (const l of classification.lines) if (l.currency.toUpperCase() !== 'PLN' && l.taxKind !== 'NEEDS_REVIEW') currencies.add(l.currency.toUpperCase());
      }
    }

    const fx = await this.rates.forYear(taxYear, [...currencies].sort());
    const { entries } = toTaxEntries(taxYear, events, classifications, fx.resolve);

    const carry = await this.prisma.carryForward.findMany({ where: { userId, fromYear: taxYear - 1 }, orderBy: { createdAt: 'asc' } });
    const carryForward: CarryForwardCandidate[] = carry.map((c) => ({
      id: c.id,
      fromYear: c.fromYear,
      amount: c.amount.toFixed(2),
      origin: c.origin,
      selected: c.selected,
      ...(c.evidence && { evidence: c.evidence }),
    }));

    const input: CalculationInput = { taxYear, entries, ...(carryForward.length > 0 && { carryForward }) };
    const result = calculatePit38Crypto(input);

    const snapshot = await this.prisma.reportSnapshot.create({
      data: {
        userId,
        taxYear,
        ruleSetId: result.ruleSetId,
        engineVersion: result.engineVersion,
        inputHash: result.inputHash,
        input: { ...input, fxWarnings: fx.warnings } as never,
        result: result as never,
        status: result.status,
      },
    });
    await this.prisma.auditLog.create({ data: { userId, actor: userId, action: 'report.calculated', entity: 'reportSnapshot', entityId: snapshot.id, after: { taxYear, status: result.status, inputHash: result.inputHash } } });
    return this.view(snapshot, false, fx.warnings);
  }

  async get(userId: string, snapshotId: string): Promise<SnapshotView | null> {
    const snapshot = await this.prisma.reportSnapshot.findFirst({ where: { id: snapshotId, userId } });
    return snapshot ? this.view(snapshot, await this.isStale(userId, snapshot.taxYear, snapshot.createdAt), this.fxWarnings(snapshot.input)) : null;
  }

  async latest(userId: string, taxYear: number): Promise<SnapshotView | null> {
    const snapshot = await this.prisma.reportSnapshot.findFirst({ where: { userId, taxYear }, orderBy: { createdAt: 'desc' } });
    return snapshot ? this.view(snapshot, await this.isStale(userId, taxYear, snapshot.createdAt), this.fxWarnings(snapshot.input)) : null;
  }

  async list(userId: string, taxYear: number): Promise<Omit<SnapshotView, 'result' | 'warnings'>[]> {
    const snapshots = await this.prisma.reportSnapshot.findMany({ where: { userId, taxYear }, orderBy: { createdAt: 'desc' }, take: 50 });
    const latestStale = snapshots[0] ? await this.isStale(userId, taxYear, snapshots[0].createdAt) : false;
    return snapshots.map((s, i) => ({
      id: s.id,
      taxYear: s.taxYear,
      status: s.status as CalculationResult['status'],
      ruleSetId: s.ruleSetId,
      engineVersion: s.engineVersion,
      inputHash: s.inputHash,
      createdAt: s.createdAt.toISOString(),
      stale: i === 0 ? latestStale : true, // older snapshots are superseded by definition
    }));
  }

  /** Recomputes a snapshot from its stored input and compares the hash and result (reproducibility). */
  async verify(userId: string, snapshotId: string): Promise<{ reproducible: boolean; inputHash: string }> {
    const snapshot = await this.prisma.reportSnapshot.findFirst({ where: { id: snapshotId, userId } });
    if (!snapshot) throw new CalculationError('SNAPSHOT_NOT_FOUND', 'Snapshot not found.');
    const input = { ...(snapshot.input as unknown as CalculationInput & { fxWarnings?: string[] }) };
    delete input.fxWarnings;
    const again = calculatePit38Crypto(input);
    const stored = snapshot.result as unknown as CalculationResult;
    // jsonb does not preserve key order, so compare canonical JSON.
    return { reproducible: again.inputHash === snapshot.inputHash && canonicalJson(again.fields) === canonicalJson(stored.fields), inputHash: again.inputHash };
  }

  private fxWarnings(input: unknown): string[] {
    return ((input as { fxWarnings?: string[] })?.fxWarnings ?? []).slice();
  }

  private async isStale(userId: string, taxYear: number, since: Date): Promise<boolean> {
    const [events, classifications, carry, carryChanges] = await Promise.all([
      this.prisma.ledgerEvent.count({ where: { userId, financeKind: null, localDate: yearRange(taxYear), createdAt: { gt: since } } }),
      this.prisma.classification.count({ where: { event: { userId, localDate: yearRange(taxYear) }, OR: [{ createdAt: { gt: since } }, { supersededAt: { gt: since } }] } }),
      this.prisma.carryForward.count({ where: { userId, fromYear: taxYear - 1, createdAt: { gt: since } } }),
      // Selecting another candidate does not create a row; the audit entry records the change.
      this.prisma.auditLog.count({ where: { userId, action: {in:[CARRY_FORWARD_AUDIT,'duplicate.changed']}, entityId: String(taxYear), at: { gt: since } } }),
    ]);
    return events + classifications + carry + carryChanges > 0;
  }

  private view(s: { id: string; taxYear: number; status: string; ruleSetId: string | null; engineVersion: string; inputHash: string; createdAt: Date; result: unknown }, stale: boolean, warnings: string[]): SnapshotView {
    return {
      id: s.id,
      taxYear: s.taxYear,
      status: s.status as CalculationResult['status'],
      ruleSetId: s.ruleSetId,
      engineVersion: s.engineVersion,
      inputHash: s.inputHash,
      createdAt: s.createdAt.toISOString(),
      stale,
      result: s.result as CalculationResult,
      warnings,
    };
  }
}
