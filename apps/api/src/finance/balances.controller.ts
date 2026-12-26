import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import type { PrismaClient } from '@finoryt/database';
import type { SessionUser } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/session.guard.js';
import { PRISMA } from '../database.module.js';
import { asDate, asDay, assetCode, pastDay, signedAmount, validate } from './input.js';

/** Stated balances to compare with recorded operations. They never change operations or tax inputs. */
@Controller('finance/balances')
export class BalancesController {
  constructor(@Inject(PRISMA) private db: PrismaClient) {}

  @Put()
  async put(@CurrentUser() { id: userId }: SessionUser, @Body() body: unknown) {
    const { accountId, asset, date, amount } = validate(
      z.object({ accountId: z.uuid(), asset: assetCode, date: pastDay, amount: signedAmount }),
      body,
    );
    return this.db.$transaction(async (tx) => {
      const account = await tx.exchangeAccount.findFirst({ where: { id: accountId, userId } });
      if (!account) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND' });
      const key = { accountId, asset, date: asDate(date) };
      const { id } = await tx.balanceCheckpoint.upsert({
        where: { accountId_asset_date: key },
        create: { ...key, userId, amount, origin: 'MANUAL' },
        update: { amount, origin: 'MANUAL' },
      });
      await tx.auditLog.create({
        data: {
          userId,
          actor: userId,
          entity: 'balanceCheckpoint',
          entityId: id,
          action: 'balance.stated',
          after: { accountId, asset, date },
        },
      });
      return { id };
    });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() { id: userId }: SessionUser, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.db.$transaction(async (tx) => {
      const where = { id, userId, account: { userId } };
      const checkpoint = await tx.balanceCheckpoint.findFirst({ where });
      if (!checkpoint) throw new NotFoundException();
      const { accountId, asset, date } = checkpoint;
      await tx.balanceCheckpoint.delete({ where: { id } });
      await tx.auditLog.create({
        data: {
          userId,
          actor: userId,
          entity: 'balanceCheckpoint',
          entityId: id,
          action: 'balance.removed',
          before: { accountId, asset, date: asDay(date) },
        },
      });
    });
  }
}
