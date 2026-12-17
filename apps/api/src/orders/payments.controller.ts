import { BadRequestException, Body, Controller, Headers, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { normalizeProviderWebhookPayload } from '@org/payments';
import { paymentWebhookSchema } from '@org/validation';
import { PaymentWebhookService } from './payments/payment-webhook.service';

@ApiTags('Payments')
@Controller('payments')
@SkipThrottle()
export class PaymentsController {
  constructor(private readonly service: PaymentWebhookService) {}

  @Post('webhook/:provider')
  async handleWebhook(
    @Param('provider') provider: string,
    @Headers('x-webhook-signature') xWebhookSignature: string | undefined,
    @Headers('x-razorpay-signature') razorpaySignature: string | undefined,
    @Headers('stripe-signature') stripeSignature: string | undefined,
    @Req() req: { rawBody?: Buffer },
    @Body() rawPayload: Record<string, unknown>,
  ) {
    const signature =
      xWebhookSignature ??
      (provider === 'razorpay'
        ? razorpaySignature
        : provider === 'stripe'
          ? stripeSignature
          : undefined);

    const normalized = normalizeProviderWebhookPayload(provider, rawPayload ?? {});
    const parsed = paymentWebhookSchema.safeParse(normalized ?? rawPayload);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: parsed.error.issues,
      });
    }

    return this.service.handleWebhook(provider, signature, req, parsed.data);
  }
}
