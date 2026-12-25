import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  HttpCode,
  Get,
  Inject,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import { verifyPassword } from 'better-auth/crypto';
import type { Response } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@finoryt/database';
import { answer, CATEGORIES, monthly, reconcile, reconcileTransfers } from '@finoryt/ledger';
import type { SessionUser } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/session.guard.js';
import { PRISMA } from '../database.module.js';
import { BalancesController } from './balances.controller.js';
import { readCheckpoints } from './checkpoints.js';
import { readHistory } from './history.js';
import { month, validate } from './input.js';
import { MARKET_FETCH, PortfolioController } from './portfolio.controller.js';
import { readScenarios, scenarioInput, ScenariosController } from './scenarios.controller.js';
import { amount, fiat, positive } from './statement.js';
import { toCsv } from '../tax/csv.js';
import { NBP_FETCH } from '../tax/tax.module.js';
import { importStatement } from './import.js';

const reportInput = z.object({
  month,
  scenario: scenarioInput.optional(),
  question: z.string().trim().min(1).max(250).optional(),
});
const planInput = z.object({
  kind: z.enum(['GOAL', 'RESERVE', 'SUBSCRIPTION']),
  label: z.string().trim().min(1).max(80),
  currency: fiat,
  amount: positive,
  saved: amount.default('0'),
});

@Controller('finance')
export class FinanceController {
  constructor(@Inject(PRISMA) private db: PrismaClient) {}

  @Post('statements/:id')
  @HttpCode(200)
  async upload(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = validate(
      z.object({
        format: z.enum(['csv', 'xlsx']),
        content: z.base64().max(1000000),
        confirm: z.string().length(64).optional(),
        currency: fiat.optional(),
        offset: z
          .string()
          .regex(/^[+-](?:0\d|1[0-4]):[0-5]\d$/)
          .optional(),
      }),
      body,
    );
    return importStatement(this.db, user.id, id, input.format, Buffer.from(input.content, 'base64'), input.confirm, {
      ...(input.currency && { currency: input.currency }),
      ...(input.offset && { offset: input.offset }),
    });
  }

  @Post('report')
  @HttpCode(200)
  async report(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    const input = validate(reportInput, body);
    const report = await this.projection(user.id, input);
    return input.question ? answer(report, input.question) : report;
  }

  @Get('report/:month/csv')
  async download(
    @CurrentUser() user: SessionUser,
    @Param('month') requested: string,
    @Res() res: Response,
  ): Promise<void> {
    // Only the validated month goes into the file and the audit log.
    const input = validate(reportInput, { month: requested });
    const { month } = input;
    const report = await this.projection(user.id, input);
    const csv = toCsv(
      [
        'section',
        'date',
        'account',
        'source',
        'event_id',
        'kind',
        'category',
        'role',
        'asset',
        'amount',
        'original_kind',
        'transfer_status',
        'counterpart_id',
        'match_kind',
        'match_key',
        'fx_rate',
      ],
      [
        ...(['income', 'expenses', 'fees'] as const).flatMap((key) =>
          report[key].map((m) => [key, month, '', '', '', '', '', '', m.asset, m.amount, '', '', '', '', '', '']),
        ),
        ...report.activity.flatMap((e) =>
          e.legs.map((l) => [
            e.excluded ? 'excluded_duplicate' : 'activity',
            e.date,
            e.account,
            e.source,
            e.id,
            e.kind,
            e.category,
            l.role,
            l.asset,
            l.quantity,
            e.originalKind,
            e.link?.status ?? e.transfer?.status ?? '',
            e.link
              ? e.link.ids.filter((id) => id !== e.id).join('|')
              : e.transfer?.status === 'AUTO' || e.transfer?.status === 'CONFIRMED'
                ? e.transfer.candidates[0]!.id
                : '',
            e.link?.kind ?? '',
            e.link?.key ?? '',
            e.link?.rate ?? e.conversion?.rate ?? '',
          ]),
        ),
      ],
    );
    await this.db.auditLog.create({
      data: {
        userId: user.id,
        actor: user.id,
        entity: 'monthlyReport',
        entityId: month,
        action: 'report.exported.csv',
      },
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="monthly.csv"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  }

  private async projection(userId: string, { month, scenario }: z.infer<typeof reportInput>) {
    return this.db.$transaction(
      async (tx) => {
        const { history, refs } = await readHistory(tx, userId);
        const decisions = await tx.transferDecision.findMany({ where: { userId } });
        const plans = await tx.financePlan.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
        return monthly(
          history,
          month,
          plans.map((p) => ({
            id: p.id,
            kind: p.kind,
            label: p.label,
            currency: p.currency,
            amount: p.amount.toFixed(),
            saved: p.saved.toFixed(),
          })),
          scenario,
          decisions,
          refs,
          await tx.reconciliation.findMany({ where: { userId } }),
          { checkpoints: await readCheckpoints(tx, userId), scenarios: await readScenarios(tx, userId) },
        );
      },
      { isolationLevel: 'RepeatableRead', timeout: 30000 },
    );
  }

  @Put('reconciliations')
  async group(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    const { key, accepted, keepId } = validate(
      z.object({
        key: z.string().regex(/^[a-f0-9]{64}$/),
        accepted: z.boolean(),
        keepId: z.string().max(512).optional(),
      }),
      body,
    );
    const userId = user.id;
    try {
      return await this.db.$transaction(
        async (tx) => {
          // Never trust a client-supplied list of members or quantities.
          const { history, refs } = await readHistory(tx, userId);
          const saved = await tx.reconciliation.findMany({ where: { userId } });
          const state = reconcile(history, await tx.transferDecision.findMany({ where: { userId } }), refs, saved);
          const group = state.groups.find((g) => g.key === key);
          if (!group) throw new NotFoundException();
          const { kind, ids } = group;
          if (accepted && kind === 'DUPLICATE') {
            if (!keepId || !ids.includes(keepId)) throw new BadRequestException({ code: 'INVALID_KEEPER' });
            const dropped = ids.find((id) => id !== keepId)!;
            if ((group.status === 'CONFIRMED' && group.keepId !== keepId) || state.keepers.has(dropped))
              throw new ConflictException({ code: 'PAIR_CHANGED' });
          } else if (keepId !== undefined) throw new BadRequestException({ code: 'INVALID_KEEPER' });
          const data = { accepted, keepId: keepId ?? null };
          const previous = saved.find((d) => d.key === key);
          await tx.reconciliation.upsert({
            where: { userId_key: { userId, key } },
            create: { userId, key, kind, ids, ...data },
            update: data,
          });
          const member = history.find((r) => r.id === ids[0])!;
          const tax = kind === 'DUPLICATE' && ['BYBIT_EU', 'OKX_EU', 'MEXC'].includes(member.source);
          await tx.auditLog.create({
            data: {
              userId,
              actor: userId,
              entity: 'reconciliation',
              entityId: tax ? member.date.slice(0, 4) : key,
              action: tax ? 'duplicate.changed' : 'reconciliation.changed',
              before: { accepted: previous?.accepted ?? null, keepId: previous?.keepId ?? null },
              after: { key, ids, kind, ...data },
            },
          });
          return { key, ...data };
        },
        { isolationLevel: 'Serializable', timeout: 30000 },
      );
    } catch (e) {
      if (['P2002', 'P2034'].includes((e as { code?: string }).code ?? ''))
        throw new ConflictException({ code: 'PAIR_CHANGED' });
      throw e;
    }
  }

  @Put('transfers')
  async decide(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    const id = z.string().min(1).max(512);
    const { outId, inId, accepted } = validate(z.object({ outId: id, inId: id, accepted: z.boolean() }), body);
    const userId = user.id;
    try {
      return await this.db.$transaction(
        async (tx) => {
          const { history, refs } = await readHistory(tx, userId, [outId, inId]);
          if (history.length !== 2) throw new NotFoundException();
          const match = reconcileTransfers(history, [], refs).get(outId);
          if (match?.side !== 'OUT' || match.candidates[0]?.id !== inId)
            throw new BadRequestException({ code: 'INVALID_PAIR' });
          const key = { userId, outId, inId };
          const where = { userId_outId_inId: key };
          const previous = await tx.transferDecision.findUnique({ where });
          if (accepted) {
            const saved = await tx.reconciliation.findMany({
              where: { userId, accepted: true, ids: { hasSome: [inId, outId] } },
            });
            if (saved.length) {
              const evidence = await readHistory(tx, userId, [...new Set(saved.flatMap((g) => g.ids))]);
              const state = reconcile(evidence.history, [], evidence.refs, saved);
              if (
                [outId, inId].some(
                  (id) =>
                    state.excluded.has(id) ||
                    state.groups.some((g) => g.status === 'CONFIRMED' && g.kind !== 'DUPLICATE' && g.ids.includes(id)),
                )
              )
                throw new ConflictException({ code: 'PAIR_CHANGED' });
            }
            await tx.transferDecision.deleteMany({
              where: {
                userId,
                accepted: true,
                OR: [
                  { outId, incoming: { status: { not: 'ACTIVE' } } },
                  { inId, outgoing: { status: { not: 'ACTIVE' } } },
                ],
              },
            });
          }
          await tx.transferDecision.upsert({ where, create: { ...key, accepted }, update: { accepted } });
          await tx.auditLog.create({
            data: {
              userId,
              actor: userId,
              entity: 'transferDecision',
              entityId: outId,
              action: accepted ? 'transfer.confirmed' : 'transfer.rejected',
              before: { inId, accepted: previous?.accepted ?? null },
              after: { inId, accepted },
            },
          });
          return { outId, inId, accepted };
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (e) {
      if (['P2002', 'P2034'].includes((e as { code?: string }).code ?? ''))
        throw new ConflictException({ code: 'PAIR_CHANGED' });
      throw e;
    }
  }

  @Post('origin')
  @HttpCode(200)
  async origin(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    const { id } = validate(z.object({ id: z.string().max(512) }), body);
    const userId = user.id;
    const e = await this.db.ledgerEvent.findFirst({ where: { id, userId, account: { userId } } });
    if (!e) throw new NotFoundException();
    return this.db.rawRecord.findMany({
      where: { userId, accountId: e.accountId, idempotencyKey: { in: e.rawKeys }, syncRun: { userId } },
      select: {
        dataset: true,
        externalId: true,
        fileRow: true,
        payload: true,
        syncRun: { select: { id: true, origin: true, adapterVersion: true } },
      },
    });
  }

  @Put('category')
  async label(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    const { id, category } = validate(
      z.object({ id: z.string().max(512), category: z.enum(CATEGORIES).nullable() }),
      body,
    );
    const userId = user.id;
    return this.db.$transaction(async (tx) => {
      const where = {
        id,
        userId,
        financeKind: { in: ['EXPENSE', 'INCOME', 'BANK_TRANSFER'] },
        status: 'ACTIVE' as const,
      };
      const prev = await tx.ledgerEvent.findFirst({ where });
      if (!prev) throw new NotFoundException();
      const changed = await tx.ledgerEvent.updateMany({
        where: { ...where, category: prev.category },
        data: { category },
      });
      if (!changed.count) throw new ConflictException();
      await tx.auditLog.create({
        data: {
          userId,
          actor: userId,
          action: 'category.confirmed',
          entity: 'ledgerEvent',
          entityId: id,
          before: { category: prev.category },
          after: { category },
        },
      });
      return { id, category };
    });
  }

  @Post('plans')
  async plan(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    const input = validate(planInput, body);
    const userId = user.id;
    return this.db.$transaction(async (tx) => {
      const { id } = await tx.financePlan.create({
        data: { ...input, userId, saved: input.kind === 'SUBSCRIPTION' ? '0' : input.saved },
      });
      await tx.auditLog.create({
        data: { userId, actor: userId, entity: 'financePlan', entityId: id, action: 'plan.created' },
      });
      return { id };
    });
  }

  @Put('plans/:id')
  async progress(
    @CurrentUser() user: SessionUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const { saved } = validate(z.object({ saved: amount }), body);
    const userId = user.id;
    return this.db.$transaction(async (tx) => {
      const result = await tx.financePlan.updateMany({
        where: { id, userId, kind: { in: ['GOAL', 'RESERVE'] } },
        data: { saved },
      });
      if (!result.count) throw new NotFoundException();
      await tx.auditLog.create({
        data: { userId, actor: userId, entity: 'financePlan', entityId: id, action: 'plan.updated' },
      });
      return { id };
    });
  }

  @Delete('plans/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string) {
    const userId = user.id;
    await this.db.$transaction(async (tx) => {
      const deleted = await tx.financePlan.deleteMany({ where: { id, userId } });
      if (!deleted.count) throw new NotFoundException();
      await tx.auditLog.create({
        data: { userId, actor: userId, entity: 'financePlan', entityId: id, action: 'plan.deleted' },
      });
    });
  }

  @Delete('me')
  @HttpCode(204)
  async erase(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    const { password } = validate(
      z.object({ confirm: z.literal('DELETE'), password: z.string().min(1).max(128) }),
      body,
    );
    const userId = user.id;
    const auth = await this.db.account.findFirst({ where: { userId, providerId: 'credential' } });
    if (!auth?.password || !(await verifyPassword({ hash: auth.password, password }))) throw new ForbiddenException();
    await this.db.$transaction(
      async (tx) => {
        if (await tx.syncRun.count({ where: { userId, status: { in: ['RUNNING', 'QUEUED'] } } }))
          throw new ConflictException({ code: 'SYNC_ACTIVE' });
        // Remove references before cascading the owner because RawRecord -> SyncRun is RESTRICT.
        await tx.rawRecord.deleteMany({ where: { userId, account: { userId } } });
        await tx.verification.deleteMany({ where: { identifier: { in: [user.email, userId] } } });
        await tx.$executeRaw`DELETE FROM pgboss.job WHERE data->>'userId' = ${userId}`;
        await tx.user.delete({ where: { id: userId } });
      },
      { isolationLevel: 'Serializable' },
    );
  }
}

@Module({
  controllers: [FinanceController, ScenariosController, BalancesController, PortfolioController],
  providers: [
    { provide: NBP_FETCH, useValue: null },
    { provide: MARKET_FETCH, useValue: null },
  ],
})
export class FinanceModule {}
