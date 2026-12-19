import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
  and,
  desc,
  eq,
  getDb,
  orders,
  supportMessages,
  supportTickets,
} from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import { createSupportMessageSchema, createSupportTicketSchema } from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';

@ApiTags('Support')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('support/tickets')
@UseGuards(AuthGuard)
export class SupportController {
  @Get()
  async listMine(@CurrentIdentity() identity: AuthenticatedIdentity) {
    const db = getDb();
    return db
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.userId, identity.userId))
      .orderBy(desc(supportTickets.updatedAt));
  }

  @Post()
  async create(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createSupportTicketSchema))
    body: z.infer<typeof createSupportTicketSchema>,
  ) {
    const db = getDb();
    if (body.orderId) {
      const [order] = await db
        .select({ id: orders.id })
        .from(orders)
        .where(and(eq(orders.id, body.orderId), eq(orders.customerId, identity.customerProfile?.id ?? '')))
        .limit(1);
      if (!order) throw new NotFoundException('Related order was not found');
    }
    return db.transaction(async (tx) => {
      const [ticket] = await tx
        .insert(supportTickets)
        .values({
          userId: identity.userId,
          subject: body.subject,
          category: body.category,
          orderId: body.orderId ?? null,
        })
        .returning();
      const [message] = await tx
        .insert(supportMessages)
        .values({
          ticketId: ticket.id,
          senderId: identity.userId,
          senderRole: 'customer',
          body: body.message,
        })
        .returning();
      return { ...ticket, messages: [message] };
    });
  }

  @Get(':ticketId')
  async getOne(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
  ) {
    const db = getDb();
    const [ticket] = await db
      .select()
      .from(supportTickets)
      .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.userId, identity.userId)))
      .limit(1);
    if (!ticket) throw new NotFoundException('Support ticket not found');
    const messages = await db
      .select()
      .from(supportMessages)
      .where(eq(supportMessages.ticketId, ticket.id))
      .orderBy(supportMessages.createdAt);
    return { ...ticket, messages };
  }

  @Post(':ticketId/messages')
  async addMessage(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body(new ZodValidationPipe(createSupportMessageSchema))
    body: z.infer<typeof createSupportMessageSchema>,
  ) {
    const db = getDb();
    const [ticket] = await db
      .select()
      .from(supportTickets)
      .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.userId, identity.userId)))
      .limit(1);
    if (!ticket) throw new NotFoundException('Support ticket not found');
    if (ticket.status === 'closed' || ticket.status === 'resolved') {
      throw new BadRequestException('This ticket is closed');
    }
    const [message] = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(supportMessages)
        .values({ ticketId, senderId: identity.userId, senderRole: 'customer', body: body.body })
        .returning();
      await tx
        .update(supportTickets)
        .set({ updatedAt: new Date() })
        .where(eq(supportTickets.id, ticketId));
      return inserted;
    });
    return message;
  }
}
