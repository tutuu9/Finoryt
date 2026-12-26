import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import type { PrismaClient } from '@finoryt/database';
import { OkxPublicPrices, type FetchLike } from '@finoryt/integrations';
import { FIAT_CURRENCIES, portfolio, portfolioScope, shiftDay } from '@finoryt/ledger';
import { warsawLocalDate } from '@finoryt/shared';
import type { SessionUser } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/session.guard.js';
import { PRISMA } from '../database.module.js';
import { RatesRepository } from '../tax/rates.repository.js';
import { NBP_FETCH } from '../tax/tax.module.js';
import { readCheckpoints } from './checkpoints.js';
import { readHistory } from './history.js';
import { asDate, asDay, month, pastDay, validate } from './input.js';
import { neededPrices, updateMarketPrices } from './market.js';
import { decodePrices, investmentCode, priceCurrency, priceInput, readPrices, storeFilePrices } from './prices.js';
import { RowError } from './statement.js';

/** Injectable for tests; defaults to the global fetch against the public price endpoint of OKX EU. */
export const MARKET_FETCH = Symbol('MARKET_FETCH');

/** Value and returns of the investments. Estimates for information: nothing here is a tax input. */
@Controller('finance')
export class PortfolioController {
  private readonly rates: RatesRepository;
  private readonly market: OkxPublicPrices;
  private readonly updating = new Set<string>();

  constructor(
    @Inject(PRISMA) private db: PrismaClient,
    @Inject(NBP_FETCH) nbp: FetchLike | null,
    @Inject(MARKET_FETCH) market: FetchLike | null,
  ) {
    this.rates = new RatesRepository(db, nbp ?? undefined);
    this.market = new OkxPublicPrices(market ? { fetch: market } : {});
  }

  @Post('portfolio')
  @HttpCode(200)
  async report(@CurrentUser() { id: userId }: SessionUser, @Body() body: unknown) {
    const input = validate(z.object({ month, currency: z.enum(['PLN', 'EUR', 'USD']).default('PLN') }), body);
    const data = await this.db.$transaction(
      async (tx) => ({
        ...(await readHistory(tx, userId)),
        prices: await readPrices(tx, userId),
        checkpoints: await readCheckpoints(tx, userId),
        decisions: await tx.transferDecision.findMany({ where: { userId } }),
        groups: await tx.reconciliation.findMany({ where: { userId } }),
      }),
      { isolationLevel: 'RepeatableRead', timeout: 30000 },
    );
    const { history, prices, checkpoints } = data;
    const [today, end] = [warsawLocalDate(new Date()), lastDay(input.month)];
    const until = end < today ? end : today;
    const { currency } = input;
    const scope = portfolioScope(history, prices, currency, checkpoints);
    // NBP is asked outside of the transaction, and only for days that are not stored yet.
    const rates = scope && scope.from <= until && (await this.rates.lastKnown(scope.currencies, scope.from, until));
    const codes = [...history.flatMap((e) => e.legs), ...checkpoints].map((l) => l.asset);
    return {
      portfolio: rates ? (portfolio({ ...data, rate: rates.on, currency, until }) ?? null) : null,
      ratesAvailable: rates ? rates.available : true,
      assets: [...new Set(codes)].filter((c) => !FIAT_CURRENCIES.has(c)).sort(),
      sources: summary(prices),
    };
  }

  /** Enters or corrects one closing price. */
  @Put('prices')
  async put(@CurrentUser() { id: userId }: SessionUser, @Body() body: unknown) {
    const { asset, date, price, currency } = validate(priceInput, body);
    const key = { userId, asset, date: asDate(date) };
    const data = { price, currency, origin: 'MANUAL' };
    return this.db.$transaction(async (tx) => {
      await tx.assetPrice.upsert({
        where: { userId_asset_date: key },
        create: { ...key, ...data },
        update: data,
      });
      await tx.auditLog.create({
        data: { userId, actor: userId, entity: 'assetPrice', entityId: asset + '|' + date, action: 'price.stated' },
      });
      return { asset, date };
    });
  }

  @Delete('prices/:asset/:date')
  @HttpCode(204)
  async remove(
    @CurrentUser() { id }: SessionUser,
    @Param('asset') asset: string,
    @Param('date') date: string,
  ): Promise<void> {
    await this.erase(id, validate(investmentCode, asset), validate(pastDay, date));
  }

  @Delete('prices/:asset')
  @HttpCode(204)
  async removeAll(@CurrentUser() { id }: SessionUser, @Param('asset') asset: string): Promise<void> {
    await this.erase(id, validate(investmentCode, asset));
  }

  @Post('prices/import')
  @HttpCode(200)
  async upload(@CurrentUser() { id: userId }: SessionUser, @Body() body: unknown) {
    const target = z.object({ asset: investmentCode, currency: priceCurrency }).refine((t) => t.asset !== t.currency);
    const input = validate(z.object({ content: z.base64().max(1000000), target: target.optional() }), body);
    let file: ReturnType<typeof decodePrices>;
    try {
      file = decodePrices(Buffer.from(input.content, 'base64'), input.target);
    } catch (e) {
      throw new BadRequestException({ code: e instanceof RowError ? 'INVALID_ROW_' + e.row : 'INVALID_TABLE' });
    }
    return this.db.$transaction(async (tx) => {
      const stored = await storeFilePrices(tx, userId, file.points);
      await tx.auditLog.create({
        data: {
          userId,
          actor: userId,
          entity: 'assetPrice',
          entityId: 'file',
          action: 'price.imported',
          after: { stored },
        },
      });
      return { stored, manual: file.points.length - stored, skipped: file.skipped };
    });
  }

  /** Downloads public daily closing prices of the user's coins. Runs only when the user asks for it. */
  @Post('prices/update')
  @HttpCode(200)
  async update(@CurrentUser() { id: userId }: SessionUser) {
    if (this.updating.has(userId)) throw new ConflictException({ code: 'UPDATE_RUNNING' });
    this.updating.add(userId);
    try {
      const { history } = await readHistory(this.db, userId);
      const yesterday = shiftDay(asDay(new Date()), -1);
      const spans = neededPrices(history, await readCheckpoints(this.db, userId), yesterday);
      const result = await updateMarketPrices(this.db, this.market, userId, spans);
      await this.db.auditLog.create({
        data: {
          userId,
          actor: userId,
          entity: 'assetPrice',
          entityId: 'market',
          action: 'price.updated',
          after: { stored: result.stored },
        },
      });
      return result;
    } finally {
      this.updating.delete(userId);
    }
  }

  private async erase(userId: string, asset: string, date?: string) {
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.assetPrice.deleteMany({
        where: { userId, asset, ...(date && { date: asDate(date) }) },
      });
      if (!count) throw new NotFoundException();
      await tx.auditLog.create({
        data: {
          userId,
          actor: userId,
          entity: 'assetPrice',
          entityId: date ? asset + '|' + date : asset,
          action: 'price.removed',
          before: { count },
        },
      });
    });
  }
}

function lastDay(month: string) {
  const [year, number] = month.split('-').map((n) => Number.parseInt(n, 10)) as [number, number];
  return asDay(new Date(Date.UTC(year, number, 0)));
}

/** Where stored prices come from, for each asset. */
function summary(prices: Awaited<ReturnType<typeof readPrices>>) {
  const found = new Map<
    string,
    { asset: string; origin: string; currency: string; count: number; from: string; to: string }
  >();
  for (const { asset, origin, currency, date } of prices) {
    const key = [asset, origin, currency].join('|');
    const s = found.get(key) ?? { asset, origin, currency, count: 0, from: date, to: date };
    found.set(key, { ...s, count: s.count + 1, to: date });
  }
  return [...found.values()].sort((a, b) => a.asset.localeCompare(b.asset) || a.from.localeCompare(b.from));
}
