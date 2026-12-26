import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UnprocessableEntityException,
  type DynamicModule,
} from '@nestjs/common';
import {storeEntries} from '../finance/import.js';
import { storeBrokerPrices } from '../finance/prices.js';
import { positions, fills } from './positions.js';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PrismaClient } from '@finoryt/database';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { PRISMA } from '../database.module.js';
import { CurrentUser } from '../auth/session.guard.js';
import type { SessionUser } from '../auth/auth.service.js';
import { AUTO_SYNC_INTERVAL_DAYS, isPaused, loadSyncState } from '../sync/auto-sync.js';
import { CredentialCipher, maskKey, type ApiCredentials } from './credential-cipher.js';
import { CREDENTIAL_VERIFIER, ExchangeCredentialVerifier, type CredentialVerifier } from './credential-verifier.js';

const API_SOURCES = ['OKX_EU', 'BYBIT_EU', 'MEXC', 'TRADING_212'] as const;
const ALL_SOURCES = [...API_SOURCES, 'REVOLUT', 'ZEN', 'MBANK', 'XTB', 'MANUAL'] as const;

const CreateAccount = z.object({ source: z.enum(ALL_SOURCES), label: z.string().trim().min(1).max(80) });
const PutCredentials = z.object({
  apiKey: z.string().trim().min(8).max(256),
  apiSecret: z.string().trim().min(8).max(512),
  passphrase: z.string().min(1).max(256).optional(),
});

const UpdateAccount = z.strictObject({ autoSync: z.boolean() });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    // Field names and messages only; submitted values (secrets!) are never echoed.
    throw new BadRequestException({ code: 'VALIDATION_FAILED', detail: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
  }
  return result.data;
}

export const CREDENTIAL_CIPHER = Symbol('CREDENTIAL_CIPHER');

/** Prisma 7 Bytes fields take Uint8Array<ArrayBuffer>; Node Buffers may be backed by a shared pool. */
const bytes = (b: Buffer): Uint8Array<ArrayBuffer> => new Uint8Array(b);

export interface AccountView {
  id: string;
  source: string;
  label: string;
  createdAt: string;
  credential: null | { maskedKey: string; verification: string; createdAt: string; lastUsedAt: string | null };
  /** null without a stored key or a scheduled source (Trading 212 is read on request); `paused`: the exchange rejects the key, so it must be replaced. */
  autoSync: null | { enabled: boolean; intervalDays: number; paused: boolean };
}

@Injectable()
export class AccountsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CREDENTIAL_CIPHER) private readonly cipher: CredentialCipher,
    @Inject(CREDENTIAL_VERIFIER) private readonly verifier: CredentialVerifier,
  ) {}

  /** Ownership check: a foreign or unknown id is indistinguishable (404). */
  private async owned(userId: string, accountId: string) {
    const account = await this.prisma.exchangeAccount.findFirst({ where: { id: accountId, userId }, include: { credential: true } });
    if (!account) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND' });
    return account;
  }

  private async view(account: Awaited<ReturnType<AccountsService['owned']>>): Promise<AccountView> {
    const c = account.credential && !account.credential.revokedAt ? account.credential : null;
    const intervalDays = (AUTO_SYNC_INTERVAL_DAYS as Partial<Record<string, number>>)[account.source];
    return {
      id: account.id,
      source: account.source,
      label: account.label,
      createdAt: account.createdAt.toISOString(),
      credential: c ? { maskedKey: c.maskedKey, verification: c.verifiedPerm ?? 'unverifiable', createdAt: c.createdAt.toISOString(), lastUsedAt: c.lastUsedAt?.toISOString() ?? null } : null,
      autoSync: c && intervalDays ? {
        enabled: account.autoSync,
        intervalDays,
        paused: isPaused(await loadSyncState(this.prisma, account.id, c.createdAt)),
      } : null,
    };
  }

  async list(userId: string): Promise<AccountView[]> {
    const accounts = await this.prisma.exchangeAccount.findMany({ where: { userId }, include: { credential: true }, orderBy: { createdAt: 'asc' } });
    return Promise.all(accounts.map((a) => this.view(a)));
  }

  async create(userId: string, input: z.infer<typeof CreateAccount>): Promise<AccountView> {
    const account = await this.prisma.exchangeAccount.create({ data: { userId, source: input.source, label: input.label }, include: { credential: true } });
    await this.prisma.auditLog.create({ data: { userId, actor: userId, action: 'account.created', entity: 'exchangeAccount', entityId: account.id, after: { source: input.source, label: input.label } } });
    return this.view(account);
  }

  async update(userId: string, accountId: string, { autoSync }: z.infer<typeof UpdateAccount>): Promise<AccountView> {
    const before = await this.owned(userId, accountId);
    if (before.autoSync !== autoSync) {
      await this.prisma.$transaction([
        this.prisma.exchangeAccount.update({ where: { id: accountId }, data: { autoSync } }),
        this.prisma.auditLog.create({ data: { userId, actor: userId, action: 'account.updated', entity: 'exchangeAccount', entityId: accountId, before: { autoSync: before.autoSync }, after: { autoSync } } }),
      ]);
    }
    return this.view({ ...before, autoSync });
  }

  async remove(userId: string, accountId: string): Promise<void> {
    await this.owned(userId, accountId);
    await this.prisma.$transaction([
      this.prisma.exchangeAccount.delete({ where: { id: accountId } }),
      this.prisma.auditLog.create({ data: { userId, actor: userId, action: 'account.deleted', entity: 'exchangeAccount', entityId: accountId } }),
    ]);
  }

  async putCredentials(userId: string, accountId: string, credentials: ApiCredentials): Promise<AccountView> {
    const account = await this.owned(userId, accountId);
    if (!(API_SOURCES as readonly string[]).includes(account.source)) {
      throw new UnprocessableEntityException({ code: 'SOURCE_HAS_NO_API', detail: `${account.source} is imported from files.` });
    }
    const result = await this.verifier.verify(account.source, credentials);
    if (result.status === 'rejected') throw new UnprocessableEntityException({ code: result.code, detail: result.detail });

    const sealed = this.cipher.seal(account.id, credentials);
    const data = {
      ciphertext: bytes(sealed.ciphertext),
      iv: bytes(sealed.iv),
      authTag: bytes(sealed.authTag),
      keyVersion: sealed.keyVersion,
      maskedKey: maskKey(credentials.apiKey),
      verifiedPerm: result.status === 'verified' ? result.permission : null,
      revokedAt: null,
      lastUsedAt: null,
    };
    await this.prisma.$transaction([
      this.prisma.credential.upsert({ where: { accountId }, create: { accountId, ...data }, update: { ...data, createdAt: new Date() } }),
      this.prisma.auditLog.create({ data: { userId, actor: userId, action: 'credential.stored', entity: 'exchangeAccount', entityId: accountId, after: { maskedKey: data.maskedKey, verification: result.status } } }),
    ]);
    return this.view(await this.owned(userId, accountId));
  }

  /** Deletes the ciphertext (revocation on the exchange side remains the user's job). */
  async deleteCredentials(userId: string, accountId: string): Promise<void> {
    const account = await this.owned(userId, accountId);
    if (!account.credential) return;
    await this.prisma.$transaction([
      this.prisma.credential.delete({ where: { accountId } }),
      this.prisma.auditLog.create({ data: { userId, actor: userId, action: 'credential.deleted', entity: 'exchangeAccount', entityId: accountId } }),
    ]);
  }

  async positions(userId:string, accountId:string) {
    const account=await this.owned(userId,accountId);
    if(account.source!=='TRADING_212') throw new UnprocessableEntityException({code:'UNSUPPORTED_SOURCE'});
    const credentials=await this.decryptedCredentials(userId,accountId);
    await this.prisma.auditLog.create({data:{userId,actor:userId,entity:'exchangeAccount',entityId:accountId,action:'positions.requested'}});
    const rows=await positions(credentials).catch(()=>{throw new BadGatewayException({code:'POSITIONS_UNAVAILABLE'});});
    await this.prisma.$transaction((tx)=>storeBrokerPrices(tx,userId,accountId,rows));
    return rows;
  }

  async importFills(userId:string,accountId:string,cursor?:string) {
    const account=await this.owned(userId,accountId);
    if(account.source!=='TRADING_212') throw new UnprocessableEntityException({code:'UNSUPPORTED_SOURCE'});
    const credentials=await this.decryptedCredentials(userId,accountId);
    const page=await fills(accountId,credentials,cursor).catch(()=>{throw new BadGatewayException({code:'FILLS_UNAVAILABLE'});});
    return storeEntries(this.prisma,userId,accountId,page.entries,{format:'trading212',skippedFills:page.skipped,nextCursor:page.nextCursor});
  }

  /** For internal services only. */
  async decryptedCredentials(userId: string, accountId: string): Promise<ApiCredentials> {
    const account = await this.owned(userId, accountId);
    const c = account.credential;
    if (!c || c.revokedAt) throw new NotFoundException({ code: 'CREDENTIAL_NOT_FOUND' });
    const credentials = this.cipher.open(account.id, { ciphertext: Buffer.from(c.ciphertext), iv: Buffer.from(c.iv), authTag: Buffer.from(c.authTag), keyVersion: c.keyVersion });
    await this.prisma.credential.update({ where: { accountId }, data: { lastUsedAt: new Date() } });
    return credentials;
  }

  /** Re-encrypts all credentials with the current key version; returns how many were updated. */
  async rotateAll(): Promise<number> {
    const rows = await this.prisma.credential.findMany({ where: { keyVersion: { not: this.cipher.currentVersion } } });
    for (const row of rows) {
      const next = this.cipher.reseal(row.accountId, { ciphertext: Buffer.from(row.ciphertext), iv: Buffer.from(row.iv), authTag: Buffer.from(row.authTag), keyVersion: row.keyVersion });
      await this.prisma.credential.update({ where: { id: row.id }, data: { ciphertext: bytes(next.ciphertext), iv: bytes(next.iv), authTag: bytes(next.authTag), keyVersion: next.keyVersion } });
    }
    return rows.length;
  }
}

@ApiTags('accounts')
@Controller('accounts')
export class AccountsController {
  constructor(@Inject(AccountsService) private readonly accounts: AccountsService) {}

  @Get()
  @ApiOperation({ summary: 'Exchange and bank accounts of the signed-in user' })
  list(@CurrentUser() user: SessionUser): Promise<AccountView[]> {
    return this.accounts.list(user.id);
  }

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: SessionUser, @Body() body: unknown): Promise<AccountView> {
    return this.accounts.create(user.id, parse(CreateAccount, body));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Turn the scheduled automatic sync of the account on or off' })
  update(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown): Promise<AccountView> {
    return this.accounts.update(user.id, id, parse(UpdateAccount, body));
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.accounts.remove(user.id, id);
  }

  @Post(':id/fills')
  @HttpCode(200)
  importFills(@CurrentUser() user: SessionUser,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:unknown) {
    const input=parse(z.object({confirm:z.literal(true),cursor:z.string().regex(/^[0-9]{1,30}$/).optional()}),body);
    return this.accounts.importFills(user.id,id,input.cursor);
  }

  @Post(':id/positions')
  @HttpCode(200)
  positions(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.accounts.positions(user.id, id);
  }

  @Put(':id/credentials')
  @ApiOperation({ summary: 'Store read-only API credentials (encrypted; OKX keys must be read_only)' })
  putCredentials(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown): Promise<AccountView> {
    const input = parse(PutCredentials, body);
    return this.accounts.putCredentials(user.id, id, { apiKey: input.apiKey, apiSecret: input.apiSecret, ...(input.passphrase && { passphrase: input.passphrase }) });
  }

  @Delete(':id/credentials')
  @HttpCode(204)
  deleteCredentials(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.accounts.deleteCredentials(user.id, id);
  }
}

@Module({})
export class AccountsModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AccountsModule,
      controllers: [AccountsController],
      providers: [
        { provide: CREDENTIAL_CIPHER, useFactory: () => new CredentialCipher(config.credentialKeys) },
        { provide: CREDENTIAL_VERIFIER, useClass: ExchangeCredentialVerifier },
        AccountsService,
      ],
      exports: [AccountsService],
    };
  }
}
