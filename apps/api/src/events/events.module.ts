import { duplicateIds } from '../finance/duplicates.js';
/**
 * Operations list, detail, review queue and manual reclassification (FIN-026, #22).
 * Classifications are append-only: a decision supersedes the current row and adds a new one, so the
 * full history stays visible; a partial unique index guarantees one current classification per event.
 */
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PrismaClient } from '@finoryt/database';
import { applyOverride, AssetQualifier, classifyEvent, type Classification } from '@finoryt/ledger';
import { z } from 'zod';
import { PRISMA } from '../database.module.js';
import { CurrentUser } from '../auth/session.guard.js';
import type { SessionUser } from '../auth/auth.service.js';
import { toLedgerEvent } from './ledger-rows.js';
import { adjustmentFromPayload, createManualEvent, ManualEventBody } from './manual.js';

const EVENT_TYPES = ['TRADE', 'TRANSFER_IN', 'TRANSFER_OUT', 'FIAT_DEPOSIT', 'FIAT_WITHDRAWAL', 'CRYPTO_PAYMENT', 'REWARD', 'FEE', 'ADJUSTMENT', 'UNKNOWN'] as const;
const DECIMAL = /^\d+(\.\d+)?$/;

const ListQuery = z.object({
  year: z.coerce.number().int().min(2019).max(2100).optional(),
  type: z.enum(EVENT_TYPES).optional(),
  review: z.enum(['AUTO', 'NEEDS_REVIEW', 'MANUAL']).optional(),
  accountId: z.uuid().optional(),
  asset: z.string().regex(/^[A-Za-z0-9]{2,20}$/).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(['occurredAt', '-occurredAt']).default('-occurredAt'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

const OVERRIDE_KINDS = ['VC_BUY', 'VC_SELL', 'VC_TO_VC', 'VC_PAYMENT', 'OWN_TRANSFER', 'FIAT_MOVEMENT', 'FIAT_EXCHANGE', 'DERIVATIVE', 'MANUAL_ADJUSTMENT'] as const;
const OverrideBody = z.object({
  kind: z.enum(OVERRIDE_KINDS),
  reason: z.string().trim().min(3, 'a reason is required').max(1000),
  lines: z
    .array(
      z.object({
        taxKind: z.enum(['VC_DISPOSAL_REVENUE', 'VC_ACQUISITION_COST', 'VC_DISPOSAL_COST']),
        amount: z.string().regex(DECIMAL, 'amount must be a non-negative decimal string like "123.45"'),
        currency: z.string().regex(/^[A-Z]{3}$/, 'currency must be an ISO 4217 code'),
      }),
    )
    .max(20)
    .optional(),
});
const ResetBody = z.object({ reason: z.string().trim().min(3, 'a reason is required').max(1000) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value ?? {});
  if (!result.success) throw new BadRequestException({ code: 'VALIDATION_FAILED', detail: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
  return result.data;
}

const yearRange = (year: number) => ({ gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) });

export interface ClassificationView {
  id: string;
  kind: string;
  reviewStatus: string;
  ruleId: string;
  reasons: string[];
  lines: Classification['lines'];
  decidedBy: string | null;
  createdAt: string;
  supersededAt: string | null;
}

export interface EventSummary {
  id: string;
  accountId: string;
  accountLabel: string;
  source: string;
  type: string;
  channel: string | null;
  status: string;
  occurredAt: string;
  localDate: string;
  legs: { role: string; asset: string; quantity: string }[];
  classification: Pick<ClassificationView, 'kind' | 'reviewStatus' | 'reasons'> | null;
  note: string | null;
}

@Injectable()
export class EventsService {
  private readonly assets = new AssetQualifier();
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  private readonly include = {
    account: { select: { source: true, label: true } },
    legs: { orderBy: { position: 'asc' as const } },
    classifications: { where: { supersededAt: null }, take: 1 },
  };

  private summary(row: Awaited<ReturnType<EventsService['ownedRow']>>): EventSummary {
    const c = row.classifications[0];
    return {
      id: row.id,
      accountId: row.accountId,
      accountLabel: row.account.label,
      source: row.account.source,
      type: row.type,
      channel: row.channel,
      status: row.status,
      occurredAt: row.occurredAt.toISOString(),
      localDate: row.localDate.toISOString().slice(0, 10),
      legs: row.legs.map((l) => ({ role: l.role, asset: l.asset, quantity: l.quantity.toFixed() })),
      classification: c ? { kind: c.kind, reviewStatus: c.reviewStatus, reasons: c.reasons } : null,
      note: row.note,
    };
  }

  private async ownedRow(userId: string, eventId: string) {
    const row = await this.prisma.ledgerEvent.findFirst({ where: { id: eventId, userId, financeKind: null }, include: this.include });
    if (!row) throw new NotFoundException({ code: 'EVENT_NOT_FOUND' });
    return row;
  }

  async list(userId: string, query: unknown) {
    const q = parse(ListQuery, query);
    const where = {
      userId,
      financeKind: null,
      id: {notIn:await duplicateIds(this.prisma,userId)},
      status: 'ACTIVE' as const,
      ...(q.year && { localDate: yearRange(q.year) }),
      ...(q.type && { type: q.type }),
      ...(q.accountId && { accountId: q.accountId }),
      ...(q.review && { classifications: { some: { supersededAt: null, reviewStatus: q.review } } }),
      ...(q.asset && { legs: { some: { asset: q.asset.toUpperCase() } } }),
      ...(q.q && { OR: [{ note: { contains: q.q, mode: 'insensitive' as const } }, { id: { contains: q.q } }, { legs: { some: { asset: q.q.toUpperCase() } } }] }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.ledgerEvent.count({ where }),
      this.prisma.ledgerEvent.findMany({
        where,
        include: this.include,
        orderBy: [{ occurredAt: q.sort === 'occurredAt' ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items: rows.map((r) => this.summary(r)) };
  }

  /** Review queue: current classification needs review, grouped reasons for an overview. */
  async reviewQueue(userId: string, query: unknown) {
    const list = await this.list(userId, { ...(query as object), review: 'NEEDS_REVIEW' });
    const groups = await this.prisma.classification.groupBy({
      by: ['ruleId'],
      where: { supersededAt: null, reviewStatus: 'NEEDS_REVIEW', event: { userId, id:{notIn:await duplicateIds(this.prisma,userId)}, status: 'ACTIVE' } },
      _count: { _all: true },
    });
    return { ...list, byRule: Object.fromEntries(groups.map((g) => [g.ruleId, g._count._all])) };
  }

  async detail(userId: string, eventId: string) {
    const row = await this.ownedRow(userId, eventId);
    const [history, raw, snapshot] = await Promise.all([
      this.prisma.classification.findMany({ where: { eventId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.rawRecord.findMany({ where: { userId, accountId: row.accountId, idempotencyKey: { in: row.rawKeys } }, select: { dataset: true, externalId: true, idempotencyKey: true, payload: true, createdAt: true } }),
      this.prisma.reportSnapshot.findFirst({ where: { userId, taxYear: row.localDate.getUTCFullYear() }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true, result: true } }),
    ]);
    const entries = ((snapshot?.result as { entries?: { id: string; pln: string | null; included: boolean; conversion: unknown }[] } | null)?.entries ?? []).filter((e) => e.id.startsWith(`${eventId}:`));
    return {
      ...this.summary(row),
      rawRecords: raw.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      classificationHistory: history.map((c): ClassificationView => ({
        id: c.id,
        kind: c.kind,
        reviewStatus: c.reviewStatus,
        ruleId: c.ruleId,
        reasons: c.reasons,
        lines: (c.lines as unknown as Classification['lines']) ?? [],
        decidedBy: c.decidedBy,
        createdAt: c.createdAt.toISOString(),
        supersededAt: c.supersededAt?.toISOString() ?? null,
      })),
      /** PLN amounts and NBP rates applied in the latest calculation of the event's year. */
      lastCalculation: snapshot ? { snapshotId: snapshot.id, createdAt: snapshot.createdAt.toISOString(), entries } : null,
    };
  }

  private async replaceClassification(userId: string, eventId: string, next: Classification, action: string) {
    try {
      await this.prisma.$transaction(async (tx) => {
        const current = await tx.classification.findFirst({ where: { eventId, supersededAt: null } });
        if (current) await tx.classification.update({ where: { id: current.id }, data: { supersededAt: new Date() } });
        await tx.classification.create({
          data: { eventId, kind: next.kind, reviewStatus: next.reviewStatus, ruleId: next.ruleId, reasons: next.reasons, lines: next.lines as never, decidedBy: userId },
        });
        await tx.auditLog.create({
          data: {
            userId,
            actor: userId,
            action,
            entity: 'ledgerEvent',
            entityId: eventId,
            before: current ? ({ kind: current.kind, reviewStatus: current.reviewStatus, lines: current.lines } as never) : undefined,
            after: { kind: next.kind, reviewStatus: next.reviewStatus, lines: next.lines, reasons: next.reasons } as never,
          },
        });
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      // P2002: concurrent decision hit Classification_one_current_per_event; P2034: serialization/write conflict.
      if (code === 'P2002' || code === 'P2034' || code === 'P2025') throw new ConflictException({ code: 'CLASSIFICATION_CHANGED', detail: 'The operation was changed at the same time. Reload and try again.' });
      throw error;
    }
  }

  async reclassify(userId: string, eventId: string, body: unknown) {
    const input = parse(OverrideBody, body);
    const row = await this.ownedRow(userId, eventId);
    let next: Classification;
    try {
      next = applyOverride(toLedgerEvent(row), { eventId, kind: input.kind, reason: input.reason, ...(input.lines && { lines: input.lines }) }, { assets: this.assets });
    } catch (error) {
      throw new UnprocessableEntityException({ code: 'INVALID_CLASSIFICATION', detail: (error as Error).message });
    }
    await this.replaceClassification(userId, eventId, next, 'classification.manual');
    return this.detail(userId, eventId);
  }

  /** Returns the event to the automatic rule classification (e.g. after a mistaken decision). */
  async reset(userId: string, eventId: string, body: unknown) {
    const { reason } = parse(ResetBody, body);
    const row = await this.ownedRow(userId, eventId);
    const raw = row.type === 'ADJUSTMENT' ? await this.prisma.rawRecord.findFirst({ where: { userId, accountId: row.accountId, dataset: 'manual', idempotencyKey: { in: row.rawKeys } } }) : null;
    const auto = classifyEvent(toLedgerEvent(row, raw ? adjustmentFromPayload(raw.payload) : undefined), { assets: this.assets });
    await this.replaceClassification(userId, eventId, { ...auto, reasons: [...auto.reasons, `Reset by user: ${reason}`] }, 'classification.reset');
    return this.detail(userId, eventId);
  }

  /** Manual operation (#33) with a mandatory justification; classified by the ledger rules. */
  async createManual(userId: string, body: unknown) {
    const id = await createManualEvent(this.prisma, this.assets, userId, parse(ManualEventBody, body));
    return this.detail(userId, id);
  }

  /** Removes a mistaken manual entry (soft delete, audited). Imported operations cannot be deleted. */
  async deleteManual(userId: string, eventId: string, body: unknown) {
    const { reason } = parse(ResetBody, body);
    const row = await this.ownedRow(userId, eventId);
    if (row.channel !== 'MANUAL' || row.status !== 'ACTIVE') throw new ConflictException({ code: 'NOT_A_MANUAL_EVENT', detail: 'Only active manual operations can be deleted.' });
    await this.prisma.$transaction([
      this.prisma.ledgerEvent.update({ where: { id: eventId }, data: { status: 'DELETED' } }),
      // Re-stamp the current classification so the year's calculation is flagged stale.
      this.prisma.classification.updateMany({ where: { eventId, supersededAt: null }, data: { supersededAt: new Date() } }),
      this.prisma.auditLog.create({ data: { userId, actor: userId, action: 'event.manual.deleted', entity: 'ledgerEvent', entityId: eventId, after: { reason } } }),
    ]);
  }
}

@ApiTags('events')
@Controller()
export class EventsController {
  constructor(@Inject(EventsService) private readonly events: EventsService) {}

  @Get('events')
  @ApiOperation({ summary: 'Operations with filters (year, type, review, account, asset, q), sorting and pagination' })
  list(@CurrentUser() user: SessionUser, @Query() query: Record<string, string>) {
    return this.events.list(user.id, query);
  }

  @Get('review')
  @ApiOperation({ summary: 'Review queue: operations whose classification needs a decision' })
  review(@CurrentUser() user: SessionUser, @Query() query: Record<string, string>) {
    return this.events.reviewQueue(user.id, query);
  }

  @Post('events/manual')
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a manual operation (ADJUSTMENT, CRYPTO_PAYMENT, TRADE) with a mandatory justification' })
  createManual(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    return this.events.createManual(user.id, body);
  }

  @Delete('events/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a manual operation (soft delete with a reason, audited)' })
  async deleteManual(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.events.deleteManual(user.id, id, body);
  }

  @Get('events/:id')
  @ApiOperation({ summary: 'Operation detail: legs, raw records, classification history, last applied PLN conversion' })
  detail(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.events.detail(user.id, id);
  }

  @Post('events/:id/classification')
  @HttpCode(200)
  @ApiOperation({ summary: 'Manual classification with a mandatory reason (audited, history kept)' })
  reclassify(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: unknown) {
    return this.events.reclassify(user.id, id, body);
  }

  @Post('events/:id/classification/reset')
  @HttpCode(200)
  reset(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: unknown) {
    return this.events.reset(user.id, id, body);
  }
}

@Module({ controllers: [EventsController], providers: [EventsService] })
export class EventsModule {}
