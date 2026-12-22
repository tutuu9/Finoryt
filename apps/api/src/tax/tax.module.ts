import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Res, UnprocessableEntityException, type DynamicModule } from '@nestjs/common';
import type { Response } from 'express';
import { buildExport } from './export.js';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PrismaClient } from '@finoryt/database';
import type { FetchLike } from '@finoryt/integrations';
import { PRISMA } from '../database.module.js';
import { CurrentUser } from '../auth/session.guard.js';
import type { SessionUser } from '../auth/auth.service.js';
import { CarryForwardService } from './carry-forward.js';
import { CalculationError, CalculationService, type SnapshotView } from './calculation.service.js';
import { CompletenessService, type CompletenessView } from './completeness.js';

/** Injectable for tests (fake NBP); defaults to the global fetch against api.nbp.pl. */
export const NBP_FETCH = Symbol('NBP_FETCH');
export const TODAY = Symbol('TODAY');

function year(value: number): number {
  if (value < 2019 || value > 2100) throw new UnprocessableEntityException({ code: 'UNSUPPORTED_YEAR', detail: `Tax year ${value} is not supported.` });
  return value;
}

@Injectable()
export class TaxService {
  private readonly calc: CalculationService;
  readonly carry: CarryForwardService;
  private readonly completenessService: CompletenessService;
  constructor(
    @Inject(PRISMA) readonly prisma: PrismaClient,
    @Inject(NBP_FETCH) nbpFetch: FetchLike | null,
    @Inject(TODAY) today: (() => string) | null,
  ) {
    this.calc = new CalculationService(prisma, nbpFetch ?? undefined, today ?? undefined);
    this.carry = new CarryForwardService(prisma);
    this.completenessService = new CompletenessService(prisma, today ?? undefined);
  }

  async calculate(userId: string, taxYear: number): Promise<SnapshotView> {
    try {
      return await this.calc.calculate(userId, year(taxYear));
    } catch (error) {
      if (error instanceof CalculationError) throw new UnprocessableEntityException({ code: error.code, detail: error.message });
      throw error;
    }
  }

  async latest(userId: string, taxYear: number): Promise<SnapshotView> {
    const s = await this.calc.latest(userId, year(taxYear));
    if (!s) throw new NotFoundException({ code: 'NO_SNAPSHOT', detail: 'Run a calculation first.' });
    return s;
  }

  completeness(userId: string, taxYear: number): Promise<CompletenessView> {
    return this.completenessService.get(userId, year(taxYear));
  }

  list(userId: string, taxYear: number) {
    return this.calc.list(userId, year(taxYear));
  }

  async get(userId: string, id: string): Promise<SnapshotView> {
    const s = await this.calc.get(userId, id);
    if (!s) throw new NotFoundException({ code: 'SNAPSHOT_NOT_FOUND' });
    return s;
  }

  async verify(userId: string, id: string) {
    try {
      return await this.calc.verify(userId, id);
    } catch (error) {
      if (error instanceof CalculationError) throw new NotFoundException({ code: error.code });
      throw error;
    }
  }
}

@ApiTags('tax')
@Controller()
export class TaxController {
  constructor(@Inject(TaxService) private readonly tax: TaxService) {}

  @Post('tax-years/:year/calculate')
  @HttpCode(201)
  @ApiOperation({ summary: 'Calculate the PIT-38 crypto part for the year and store an immutable snapshot' })
  calculate(@CurrentUser() user: SessionUser, @Param('year', ParseIntPipe) taxYear: number): Promise<SnapshotView> {
    return this.tax.calculate(user.id, taxYear);
  }

  @Get('tax-years/:year/summary')
  @ApiOperation({ summary: 'Latest snapshot: PIT-38 fields, explanations, blockers, stale flag' })
  summary(@CurrentUser() user: SessionUser, @Param('year', ParseIntPipe) taxYear: number): Promise<SnapshotView> {
    return this.tax.latest(user.id, taxYear);
  }

  @Get('tax-years/:year/completeness')
  @ApiOperation({ summary: 'Days of the year covered by completed syncs per account, source problems and assets without a qualification' })
  completeness(@CurrentUser() user: SessionUser, @Param('year', ParseIntPipe) taxYear: number): Promise<CompletenessView> {
    return this.tax.completeness(user.id, taxYear);
  }

  @Get('tax-years/:year/carry-forward')
  @ApiOperation({ summary: 'Carry-forward candidates from the previous year (snapshot value, filed-return value), selection and discrepancy' })
  carryForward(@CurrentUser() user: SessionUser, @Param('year', ParseIntPipe) taxYear: number) {
    return this.tax.carry.get(user.id, year(taxYear));
  }

  @Post('tax-years/:year/carry-forward')
  @HttpCode(200)
  @ApiOperation({ summary: 'Add a filed-return value with evidence (action=manual), take the Finoryt value (action=snapshot) or select a candidate (action=select)' })
  changeCarryForward(@CurrentUser() user: SessionUser, @Param('year', ParseIntPipe) taxYear: number, @Body() body: unknown) {
    return this.tax.carry.change(user.id, year(taxYear), body);
  }

  @Get('tax-years/:year/snapshots')
  snapshots(@CurrentUser() user: SessionUser, @Param('year', ParseIntPipe) taxYear: number) {
    return this.tax.list(user.id, taxYear);
  }

  @Get('snapshots/:id')
  snapshot(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<SnapshotView> {
    return this.tax.get(user.id, id);
  }

  @Get('snapshots/:id/export')
  @ApiOperation({ summary: 'CSV export of a snapshot: kind=summary (fields, blockers) or kind=detail (entries with NBP rates)' })
  async export(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string, @Query('kind') kind: string, @Res() res: Response): Promise<void> {
    if (kind !== 'summary' && kind !== 'detail') throw new BadRequestException({ code: 'VALIDATION_FAILED', detail: 'kind must be summary or detail' });
    const file = await buildExport(this.tax.prisma, user.id, id, kind);
    if (!file) throw new NotFoundException({ code: 'SNAPSHOT_NOT_FOUND' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.csv);
  }

  @Get('snapshots/:id/verify')
  @ApiOperation({ summary: 'Recompute the snapshot from its stored input and compare (reproducibility check)' })
  verify(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tax.verify(user.id, id);
  }
}

@Module({})
export class TaxModule {
  static forRoot(): DynamicModule {
    return {
      module: TaxModule,
      controllers: [TaxController],
      providers: [{ provide: NBP_FETCH, useValue: null }, { provide: TODAY, useValue: null }, TaxService],
    };
  }
}
