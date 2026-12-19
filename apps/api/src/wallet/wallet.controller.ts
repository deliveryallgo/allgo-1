import { Controller, Get, InternalServerErrorException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import type { AuthenticatedIdentity } from '@org/types';
import { getDb, walletLedger, wallets, eq, desc } from '@org/database';

@ApiTags('Wallet')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('wallet')
@UseGuards(AuthGuard)
export class WalletController {
  @Get('mine')
  async getMyWallet(@CurrentIdentity() identity: AuthenticatedIdentity) {
    const db = getDb();
    const [wallet] = await db
      .insert(wallets)
      .values({ userId: identity.userId, currency: 'INR' })
      .onConflictDoNothing({ target: wallets.userId })
      .returning();
    const [account] = wallet
      ? [wallet]
      : await db.select().from(wallets).where(eq(wallets.userId, identity.userId)).limit(1);
    if (!account) throw new InternalServerErrorException('Unable to initialize wallet');
    const transactions = await db
      .select()
      .from(walletLedger)
      .where(eq(walletLedger.walletId, account.id))
      .orderBy(desc(walletLedger.createdAt))
      .limit(50);
    return {
      balancePaise: account.balancePaise,
      currency: account.currency,
      transactions,
    };
  }
}
