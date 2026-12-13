import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, getDb, sql, walletLedger, wallets } from '@org/database';

export type WalletCreditType = 'credit_refund' | 'credit_cashback' | 'credit_topup';
type WalletTransaction = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

@Injectable()
export class WalletService {
  async creditUser(
    input: {
      userId: string;
      amountPaise: number;
      type: WalletCreditType;
      idempotencyKey: string;
      description: string;
      referenceType?: string;
      referenceId?: string;
    },
    transaction?: WalletTransaction,
  ) {
    if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new BadRequestException('Wallet credit must be a positive whole paise amount');
    }
    if (input.type === 'credit_topup') {
      throw new BadRequestException('Top-ups may only be credited by a verified payment webhook');
    }
    if (transaction) {
      return this.creditUserInTransaction(transaction, input);
    }
    return getDb().transaction((tx) => this.creditUserInTransaction(tx, input));
  }

  private async creditUserInTransaction(
    tx: WalletTransaction,
    input: {
      userId: string;
      amountPaise: number;
      type: WalletCreditType;
      idempotencyKey: string;
      description: string;
      referenceType?: string;
      referenceId?: string;
    },
  ) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${input.idempotencyKey}))`);
    const [existing] = await tx
      .select()
      .from(walletLedger)
      .where(eq(walletLedger.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (existing) return existing;

    const [wallet] = await tx
      .insert(wallets)
      .values({ userId: input.userId, currency: 'INR' })
      .onConflictDoNothing({ target: wallets.userId })
      .returning();
    const [account] = wallet
      ? [wallet]
      : await tx.select().from(wallets).where(eq(wallets.userId, input.userId)).limit(1);
    if (!account) throw new NotFoundException('Wallet not found');

    await tx.execute(sql`SELECT id FROM wallets WHERE id = ${account.id} FOR UPDATE`);
    const [updated] = await tx
      .update(wallets)
      .set({
        balancePaise: sql`${wallets.balancePaise} + ${input.amountPaise}`,
        updatedAt: new Date(),
      })
      .where(eq(wallets.id, account.id))
      .returning({ balancePaise: wallets.balancePaise });
    const [entry] = await tx
      .insert(walletLedger)
      .values({
        walletId: account.id,
        type: input.type,
        amountPaise: input.amountPaise,
        balanceAfterPaise: updated.balancePaise,
        idempotencyKey: input.idempotencyKey,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        description: input.description,
      })
      .returning();
    return entry;
  }

  async debitUser(
    input: {
      userId: string;
      amountPaise: number;
      idempotencyKey: string;
      description: string;
      referenceType?: string;
      referenceId?: string;
    },
    transaction?: WalletTransaction,
  ) {
    if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new BadRequestException('Wallet debit must be a positive whole paise amount');
    }
    if (transaction) {
      return this.debitUserInTransaction(transaction, input);
    }
    return getDb().transaction((tx) => this.debitUserInTransaction(tx, input));
  }

  private async debitUserInTransaction(
    tx: WalletTransaction,
    input: {
      userId: string;
      amountPaise: number;
      idempotencyKey: string;
      description: string;
      referenceType?: string;
      referenceId?: string;
    },
  ) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${input.idempotencyKey}))`);
    const [existing] = await tx
      .select()
      .from(walletLedger)
      .where(eq(walletLedger.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (existing) return existing;
    const [account] = await tx
      .select()
      .from(wallets)
      .where(eq(wallets.userId, input.userId))
      .limit(1);
    if (!account) throw new NotFoundException('Wallet not found');
    await tx.execute(sql`SELECT id FROM wallets WHERE id = ${account.id} FOR UPDATE`);
    const [updated] = await tx
      .update(wallets)
      .set({
        balancePaise: sql`${wallets.balancePaise} - ${input.amountPaise}`,
        updatedAt: new Date(),
      })
      .where(and(eq(wallets.id, account.id), sql`${wallets.balancePaise} >= ${input.amountPaise}`))
      .returning({ balancePaise: wallets.balancePaise });
    if (!updated) throw new BadRequestException('Insufficient wallet balance');
    const [entry] = await tx
      .insert(walletLedger)
      .values({
        walletId: account.id,
        type: 'debit_order',
        amountPaise: -input.amountPaise,
        balanceAfterPaise: updated.balancePaise,
        idempotencyKey: input.idempotencyKey,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        description: input.description,
      })
      .returning();
    return entry;
  }
}
