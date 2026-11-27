import crypto from 'node:crypto';
import { logger } from '@marketplace/shared';

/**
 * Payment provider port. Every call carries an idempotency key and every adapter MUST
 * be safe to call twice with the same key (Stripe and Razorpay both guarantee this).
 *
 *   charge({ amount, currency, orderId, paymentMethod, idempotencyKey }) → { ok, providerRef, failureReason }
 *   refund({ providerRef, amount, idempotencyKey })                       → { refundRef }
 *   transfer({ amount, destination, idempotencyKey, description })        → { transferId }
 */

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

/** Deterministic sandbox. paymentMethod 'demo_fail' declines; destination 'acct_fail' fails the transfer. */
class DemoPaymentProvider {
  name = 'demo';

  async charge({ orderId, paymentMethod, idempotencyKey }) {
    if (paymentMethod === 'demo_fail') {
      return { ok: false, providerRef: null, failureReason: 'CARD_DECLINED' };
    }
    return { ok: true, providerRef: `pay_demo_${hash(idempotencyKey || String(orderId))}`, failureReason: null };
  }

  async refund({ amount, idempotencyKey }) {
    return { refundRef: `re_demo_${hash(`${idempotencyKey}:${amount}`)}` };
  }

  async transfer({ destination, idempotencyKey }) {
    if (destination === 'acct_fail') throw new Error('TRANSFER_REJECTED: destination account closed');
    return { transferId: `tr_demo_${hash(idempotencyKey)}` };
  }
}

/**
 * Stripe Connect "separate charges and transfers" adapter (REST via fetch, no SDK).
 * Charge -> PaymentIntent; payout -> Transfer to the vendor's connected account (payoutAccountId).
 * NOTE: written against Stripe's public API docs; it has NOT been exercised against a live
 * Stripe account in this repo. Enable with PAYMENT_PROVIDER=stripe + STRIPE_SECRET_KEY.
 */
class StripePaymentProvider {
  name = 'stripe';

  async #call(path, params, idempotencyKey) {
    const res = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': idempotencyKey
      },
      body: new URLSearchParams(params)
    });
    const body = await res.json();
    if (!res.ok) throw Object.assign(new Error(body?.error?.message || 'Stripe error'), { stripe: body?.error });
    return body;
  }

  async charge({ amount, currency, orderId, paymentMethod, idempotencyKey }) {
    try {
      const pi = await this.#call(
        'payment_intents',
        {
          amount: String(amount),
          currency: (currency || 'INR').toLowerCase(),
          payment_method: paymentMethod && paymentMethod.startsWith('pm_') ? paymentMethod : 'pm_card_visa',
          confirm: 'true',
          'automatic_payment_methods[enabled]': 'true',
          'automatic_payment_methods[allow_redirects]': 'never',
          transfer_group: `order_${orderId}`
        },
        `charge:${idempotencyKey}`
      );
      return pi.status === 'succeeded'
        ? { ok: true, providerRef: pi.id, failureReason: null }
        : { ok: false, providerRef: pi.id, failureReason: pi.status };
    } catch (err) {
      if (err.stripe?.type === 'card_error') {
        return { ok: false, providerRef: null, failureReason: err.stripe.code || 'CARD_ERROR' };
      }
      throw err; // network / 5xx -> let the consumer retry
    }
  }

  async refund({ providerRef, amount, idempotencyKey }) {
    const r = await this.#call(
      'refunds',
      { payment_intent: providerRef, amount: String(amount) },
      `refund:${idempotencyKey}`
    );
    return { refundRef: r.id };
  }

  async transfer({ amount, destination, idempotencyKey, description }) {
    const t = await this.#call(
      'transfers',
      { amount: String(amount), currency: 'inr', destination, description: description || 'Vendor payout' },
      `transfer:${idempotencyKey}`
    );
    return { transferId: t.id };
  }
}

let provider;
export function getProvider() {
  if (!provider) {
    const name = process.env.PAYMENT_PROVIDER || 'demo';
    provider = name === 'stripe' ? new StripePaymentProvider() : new DemoPaymentProvider();
    logger.info(`[Payments] provider = ${provider.name}`);
  }
  return provider;
}
