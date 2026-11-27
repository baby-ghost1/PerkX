import { Body, Controller, Headers, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../../common/auth/auth.decorators';
import { CurrentAuth } from '../../common/auth/current-user.decorator';
import type { RequestAuth } from '../../common/auth/auth.types';
import { DomainError } from '../../common/errors/domain-error';
import { ZodValidationPipe } from '../../common/http/zod-validation.pipe';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AppConfig } from '../../config/app-config.service';
import { PaymentsService } from './payments.service';

const paymentIdSchema = z.object({
  paymentId: z.string().uuid(),
  reason: z.string().trim().max(200).optional(),
});

const webhookSchema = z.object({
  id: z.string().min(3).max(120),
  type: z.enum(['payment.captured', 'payment.failed']),
  data: z.record(z.string(), z.unknown()),
});

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  @Post('sandbox/confirm')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sandbox only: simulate a successful payment' })
  async confirm(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(paymentIdSchema)) body: { paymentId: string; reason?: string },
  ) {
    this.assertSandbox();
    await this.assertBuyer(auth.user.id, body.paymentId);
    const outcome = await this.payments.capture(body.paymentId);
    const payment = await this.prisma.payment.findUniqueOrThrow({ where: { id: body.paymentId } });
    return { data: { orderId: outcome.orderId, paymentId: payment.id, status: payment.status } };
  }

  @Post('sandbox/fail')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sandbox only: simulate a failed payment attempt' })
  async fail(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(paymentIdSchema)) body: { paymentId: string; reason?: string },
  ) {
    this.assertSandbox();
    await this.assertBuyer(auth.user.id, body.paymentId);
    const result = await this.payments.failPayment(
      body.paymentId,
      body.reason ?? 'Sandbox: the payment attempt was declined',
    );
    return { data: { orderId: result.orderId, applied: result.applied, status: 'FAILED' } };
  }

  @Public()
  @Post('webhooks/sandbox')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Provider webhook with HMAC signature verification' })
  async webhook(
    @Req() request: Request & { rawBody?: Buffer },
    @Headers('x-perkx-signature') signature: string | undefined,
  ) {
    const raw = request.rawBody ?? Buffer.from('');
    let parsed: z.infer<typeof webhookSchema>;
    try {
      parsed = webhookSchema.parse(JSON.parse(raw.toString('utf8')));
    } catch {
      throw new DomainError('VALIDATION_ERROR', 'Malformed webhook payload', 400);
    }
    const result = await this.payments.handleWebhook({
      rawBody: raw.toString('utf8'),
      signature,
      payload: parsed,
    });
    return { data: { eventId: result.eventId, duplicate: result.duplicate, accepted: true } };
  }

  private assertSandbox(): void {
    if (this.config.isProduction) {
      throw new DomainError('PAYMENT_NOT_CONFIGURED', 'Sandbox payments are disabled in production', 503);
    }
    if (this.config.paymentProvider !== 'sandbox') {
      throw new DomainError('PAYMENT_NOT_CONFIGURED', 'No sandbox provider is configured', 503);
    }
  }

  private async assertBuyer(userId: string, paymentId: string): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: { order: { select: { buyerId: true } } },
    });
    if (!payment) throw DomainError.notFound('Payment not found');
    if (payment.order.buyerId !== userId) throw DomainError.forbidden();
  }
}
