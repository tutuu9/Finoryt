/**
 * Telegram account linking (ADR-0011, #54). Only linked Telegram accounts may use the bot.
 * Link codes: 24 random bytes (base64url, valid as a /start deep-link parameter), stored as SHA-256 only,
 * valid 10 minutes, single use.
 */
import type { PrismaClient } from '@finoryt/database';
import { createHash, randomBytes } from 'node:crypto';

export const LINK_CODE_TTL_MS = 10 * 60 * 1000;
const hash = (code: string): string => createHash('sha256').update(code, 'utf8').digest('hex');

export type ConsumeResult = { status: 'linked'; userId: string } | { status: 'invalid' } | { status: 'already_linked_other' };

export class TelegramLinkService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createCode(userId: string): Promise<{ code: string; expiresAt: Date }> {
    const code = randomBytes(24).toString('base64url');
    const expiresAt = new Date(this.now().getTime() + LINK_CODE_TTL_MS);
    await this.prisma.telegramLinkCode.create({ data: { userId, codeHash: hash(code), expiresAt } });
    return { code, expiresAt };
  }

  async consume(code: string, telegramUserId: bigint): Promise<ConsumeResult> {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) return { status: 'invalid' };
    const now = this.now();
    return this.prisma.$transaction(async (tx) => {
      // Atomic single use: only one request can flip usedAt from null.
      const claimed = await tx.telegramLinkCode.updateMany({ where: { codeHash: hash(code), usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (claimed.count !== 1) return { status: 'invalid' } as const;
      const row = await tx.telegramLinkCode.findUniqueOrThrow({ where: { codeHash: hash(code) } });
      const existing = await tx.telegramLink.findFirst({ where: { telegramUserId, revokedAt: null } });
      if (existing && existing.userId !== row.userId) return { status: 'already_linked_other' } as const;
      if (!existing) await tx.telegramLink.create({ data: { userId: row.userId, telegramUserId } });
      await tx.auditLog.create({ data: { userId: row.userId, actor: `telegram:${telegramUserId}`, action: 'telegram.linked', entity: 'telegramLink', entityId: String(telegramUserId) } });
      return { status: 'linked', userId: row.userId } as const;
    });
  }

  async userFor(telegramUserId: bigint): Promise<string | null> {
    const link = await this.prisma.telegramLink.findFirst({ where: { telegramUserId, revokedAt: null } });
    return link?.userId ?? null;
  }

  async unlinkTelegram(telegramUserId: bigint): Promise<boolean> {
    return this.revoke({ telegramUserId }, `telegram:${telegramUserId}`);
  }

  async unlinkUser(userId: string): Promise<boolean> {
    return this.revoke({ userId }, userId);
  }

  async status(userId: string): Promise<{ linked: boolean; linkedAt: string | null }> {
    const link = await this.prisma.telegramLink.findFirst({ where: { userId, revokedAt: null }, orderBy: { linkedAt: 'desc' } });
    return { linked: !!link, linkedAt: link?.linkedAt.toISOString() ?? null };
  }

  private async revoke(where: { telegramUserId: bigint } | { userId: string }, actor: string): Promise<boolean> {
    const links = await this.prisma.telegramLink.findMany({ where: { ...where, revokedAt: null } });
    if (links.length === 0) return false;
    await this.prisma.$transaction([
      this.prisma.telegramLink.updateMany({ where: { id: { in: links.map((l) => l.id) } }, data: { revokedAt: this.now() } }),
      ...links.map((l) => this.prisma.auditLog.create({ data: { userId: l.userId, actor, action: 'telegram.unlinked', entity: 'telegramLink', entityId: String(l.telegramUserId) } })),
    ]);
    return true;
  }
}
