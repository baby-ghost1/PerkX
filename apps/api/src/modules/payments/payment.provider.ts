import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface PaymentProviderIntent {
  provider: 'SANDBOX' | 'RAZORPAY';
  providerOrderId: string;
  amountPaise: number;
  sandbox: boolean;
}

export interface PaymentProviderResult {
  providerPaymentId: string;
  status: 'CAPTURED' | 'FAILED';
  failureReason?: string;
}

export interface PaymentProviderRefund {
  providerRefundId: string;
  status: 'PROCESSED' | 'FAILED';
  failureReason?: string;
}

/**
 * Payment provider boundary.
 *
 * Only the sandbox adapter is implemented in this build. A live adapter
 * (Razorpay or any provider-approved gateway) must implement this interface,
 * verify webhook signatures itself and never be enabled without provider
 * approval. The sandbox is refused in production by env validation.
 */
export interface PaymentProvider {
  readonly name: 'SANDBOX' | 'RAZORPAY';
  readonly sandbox: boolean;
  createIntent(input: { orderId: string; amountPaise: number; idempotencyKey: string }): Promise<PaymentProviderIntent>;
  capture(input: { providerOrderId: string; amountPaise: number }): Promise<PaymentProviderResult>;
  refund(input: {
    providerPaymentId: string;
    amountPaise: number;
    idempotencyKey: string;
    reason: string;
  }): Promise<PaymentProviderRefund>;
  /** Verifies a webhook payload signature; throws when the signature is invalid. */
  verifyWebhook(rawBody: string, signature: string | undefined): void;
}

export class SandboxPaymentProvider implements PaymentProvider {
  readonly name = 'SANDBOX' as const;
  readonly sandbox = true;

  constructor(private readonly webhookSecret: string) {}

  async createIntent(input: { orderId: string; amountPaise: number; idempotencyKey: string }): Promise<PaymentProviderIntent> {
    if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new Error('Payment amount must be positive integer paise');
    }
    return {
      provider: this.name,
      providerOrderId: `sbx_order_${randomBytes(16).toString('hex')}`,
      amountPaise: input.amountPaise,
      sandbox: true,
    };
  }

  async capture(input: { providerOrderId: string; amountPaise: number }): Promise<PaymentProviderResult> {
    if (!input.providerOrderId.startsWith('sbx_order_')) {
      throw new Error('Unknown sandbox provider order');
    }
    return { providerPaymentId: `sbx_pay_${randomBytes(16).toString('hex')}`, status: 'CAPTURED' };
  }

  async refund(input: {
    providerPaymentId: string;
    amountPaise: number;
    idempotencyKey: string;
    reason: string;
  }): Promise<PaymentProviderRefund> {
    if (!input.providerPaymentId.startsWith('sbx_pay_')) {
      throw new Error('Unknown sandbox provider payment');
    }
    return { providerRefundId: `sbx_rfnd_${randomBytes(16).toString('hex')}`, status: 'PROCESSED' };
  }

  verifyWebhook(rawBody: string, signature: string | undefined): void {
    if (!signature) throw new Error('Missing webhook signature');
    const expected = createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Error('Invalid webhook signature');
    }
  }
}
