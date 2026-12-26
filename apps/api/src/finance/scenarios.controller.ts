import {
  Body,
  ConflictException,
  Controller,
  Delete,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '@finoryt/database';
import type { SavedScenario } from '@finoryt/ledger';
import type { SessionUser } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/session.guard.js';
import { PRISMA } from '../database.module.js';
import { signedAmount, validate } from './input.js';
import { amount, fiat } from './statement.js';

const MAX_SCENARIOS = 20;
export const scenarioInput = z.object({
  currency: fiat,
  monthlyIncome: amount,
  monthlyExpenses: amount,
  once: signedAmount,
  months: z.number().int().min(1).max(60),
});
const savedInput = scenarioInput.extend({ name: z.string().trim().min(1).max(80) });

export async function readScenarios(tx: Prisma.TransactionClient, userId: string): Promise<SavedScenario[]> {
  const rows = await tx.financeScenario.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    currency: s.currency,
    monthlyIncome: s.monthlyIncome.toFixed(),
    monthlyExpenses: s.monthlyExpenses.toFixed(),
    once: s.once.toFixed(),
    months: s.months,
  }));
}

/** Saved inputs only. Forecasts are calculated with every monthly report. */
@Controller('finance/scenarios')
export class ScenariosController {
  constructor(@Inject(PRISMA) private db: PrismaClient) {}

  @Post()
  create(@CurrentUser() { id: userId }: SessionUser, @Body() body: unknown) {
    const input = validate(savedInput, body);
    return this.change(userId, 'scenario.created', async (tx) => {
      if ((await tx.financeScenario.count({ where: { userId } })) >= MAX_SCENARIOS)
        throw new ConflictException({ code: 'SCENARIO_LIMIT' });
      return (await tx.financeScenario.create({ data: { ...input, userId } })).id;
    });
  }

  @Put(':id')
  update(
    @CurrentUser() { id: userId }: SessionUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const input = validate(savedInput, body);
    return this.change(userId, 'scenario.updated', async (tx) => {
      const { count } = await tx.financeScenario.updateMany({ where: { id, userId }, data: input });
      if (!count) throw new NotFoundException();
      return id;
    });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() { id: userId }: SessionUser, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.change(userId, 'scenario.deleted', async (tx) => {
      const { count } = await tx.financeScenario.deleteMany({ where: { id, userId } });
      if (!count) throw new NotFoundException();
      return id;
    });
  }

  private async change(userId: string, action: string, write: (tx: Prisma.TransactionClient) => Promise<string>) {
    try {
      return await this.db.$transaction(async (tx) => {
        const id = await write(tx);
        await tx.auditLog.create({
          data: { userId, actor: userId, entity: 'financeScenario', entityId: id, action },
        });
        return { id };
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'SCENARIO_NAME_TAKEN' });
      throw e;
    }
  }
}
