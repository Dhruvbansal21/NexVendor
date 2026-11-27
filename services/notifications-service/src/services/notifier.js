import { internalRequest, logger } from '@marketplace/shared';
import { Notification } from '../models/Notification.js';

const AUTH_URL = () => process.env.AUTH_URL || 'http://127.0.0.1:4001';
const VENDOR_URL = () => process.env.VENDOR_URL || 'http://127.0.0.1:4002';

const rupees = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
const short = (id) => String(id).slice(-6).toUpperCase();

async function vendorUserId(vendorId, correlationId) {
  const res = await internalRequest(`${VENDOR_URL()}/internal/vendors/${vendorId}`, { correlationId });
  return res.data.userId;
}

async function sendEmail(userId, title, message, correlationId) {
  try {
    const { data: user } = await internalRequest(`${AUTH_URL()}/internal/users/${userId}`, { correlationId });
    if (!process.env.SENDGRID_API_KEY) {
      logger.info({ to: user.email, subject: title }, '[Notifications] email (SendGrid not configured — logged only)');
      return 'logged';
    }
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: user.email, name: user.name }] }],
        from: { email: process.env.EMAIL_FROM || 'no-reply@nexvendor.example', name: 'NexVendor' },
        subject: title,
        content: [{ type: 'text/plain', value: message }]
      })
    });
    return res.ok ? 'sent' : 'failed';
  } catch (err) {
    logger.warn({ err: err.message }, '[Notifications] email delivery failed (in-app notification kept)');
    return 'failed';
  }
}

/** Create one notification per recipient. Idempotent on (eventId, recipient). */
async function deliver(envelope, { userId = null, role = null }, { type, title, message, data = {}, email = true }) {
  const eventKey = `${envelope.id}:${userId || role}`;
  let doc;
  try {
    doc = await Notification.create({ eventKey, userId, role, type, title, message, data });
  } catch (err) {
    if (err.code === 11000) return; // replay
    throw err;
  }
  if (email && userId) {
    const emailStatus = await sendEmail(userId, title, message, envelope.correlationId);
    await Notification.updateOne({ _id: doc._id }, { $set: { emailStatus } });
  }
}

/**
 * Event → notification templates. Every handler is idempotent because `deliver` is.
 * Vendor recipients are resolved vendorId → userId via the vendor service (HTTP, internal key).
 */
export const handlers = {
  'order.created': async (p, e) =>
    deliver(e, { userId: p.customerId }, {
      type: 'order.created',
      title: 'Order placed',
      message: `We received order #${short(p.orderId)} for ${rupees(p.totalAmount)}. Payment is being processed.`,
      data: { orderId: p.orderId },
      email: false
    }),

  'payment.failed': async (p, e) =>
    deliver(e, { userId: p.customerId }, {
      type: 'payment.failed',
      title: 'Payment failed',
      message: `Payment for order #${short(p.orderId)} failed (${p.reason}). No money was taken and nothing was reserved.`,
      data: { orderId: p.orderId }
    }),

  'order.confirmed': async (p, e) => {
    await deliver(e, { userId: p.customerId }, {
      type: 'order.confirmed',
      title: 'Order confirmed',
      message: `Order #${short(p.orderId)} is confirmed and your vendors have been notified.`,
      data: { orderId: p.orderId }
    });
    for (const s of p.subOrders || []) {
      const uid = await vendorUserId(s.vendorId, e.correlationId);
      await deliver(e, { userId: uid }, {
        type: 'order.new',
        title: 'New order to fulfil',
        message: `New paid sub-order worth ${rupees(s.subtotal)} (order #${short(p.orderId)}).`,
        data: { orderId: p.orderId, subOrderId: s.subOrderId },
        email: false
      });
    }
  },

  'order.cancelled': async (p, e) =>
    deliver(e, { userId: p.customerId }, {
      type: 'order.cancelled',
      title: 'Order cancelled',
      message: `Order #${short(p.orderId)} was cancelled: ${p.reason}. Any payment is being refunded automatically.`,
      data: { orderId: p.orderId }
    }),

  'suborder.status_changed': async (p, e) =>
    deliver(e, { userId: p.customerId }, {
      type: 'suborder.status',
      title: `Order ${p.status}`,
      message: `${p.storeName || 'Your vendor'} marked part of order #${short(p.orderId)} as ${p.status}${p.trackingNumber ? ` (tracking ${p.trackingNumber})` : ''}.`,
      data: { orderId: p.orderId, subOrderId: p.subOrderId },
      email: p.status === 'shipped' || p.status === 'delivered'
    }),

  'payment.refunded': async (p, e) => {
    await deliver(e, { userId: p.customerId }, {
      type: 'refund.completed',
      title: 'Refund processed',
      message: `${rupees(p.amount)} was refunded for order #${short(p.orderId)} (${p.reason}).`,
      data: { orderId: p.orderId, refundId: p.refundId }
    });
    if (p.vendorId) {
      const uid = await vendorUserId(p.vendorId, e.correlationId);
      await deliver(e, { userId: uid }, {
        type: 'refund.vendor',
        title: 'A refund affected your earnings',
        message: `${rupees(p.amount)} was refunded to a customer on order #${short(p.orderId)}. Your payout is adjusted accordingly.`,
        data: { orderId: p.orderId },
        email: false
      });
    }
  },

  'return.requested': async (p, e) => {
    const uid = await vendorUserId(p.vendorId, e.correlationId);
    await deliver(e, { userId: uid }, {
      type: 'return.requested',
      title: 'Return requested',
      message: `A customer requested a return worth ${rupees(p.amount)} on order #${short(p.orderId)}: "${p.reason}".`,
      data: { returnId: p.returnId, orderId: p.orderId }
    });
  },

  'return.decided': async (p, e) =>
    deliver(e, { userId: p.customerId }, {
      type: 'return.decided',
      title: `Return ${p.decision}`,
      message:
        p.decision === 'approved'
          ? `Your return for order #${short(p.orderId)} was approved. A refund of ${rupees(p.amount)} is on its way.`
          : `Your return for order #${short(p.orderId)} was rejected. You can open a dispute from My Orders.`,
      data: { returnId: p.returnId, orderId: p.orderId }
    }),

  'dispute.opened': async (p, e) =>
    deliver(e, { role: 'admin' }, {
      type: 'dispute.opened',
      title: 'Dispute needs resolution',
      message: `Customer disputed a rejected return on order #${short(p.orderId)} (${rupees(p.amount)}).`,
      data: { returnId: p.returnId, orderId: p.orderId },
      email: false
    }),

  'dispute.resolved': async (p, e) => {
    await deliver(e, { userId: p.customerId }, {
      type: 'dispute.resolved',
      title: 'Dispute resolved',
      message: `Your dispute on order #${short(p.orderId)} was resolved: ${p.resolution}.`,
      data: { returnId: p.returnId, orderId: p.orderId }
    });
    const uid = await vendorUserId(p.vendorId, e.correlationId);
    await deliver(e, { userId: uid }, {
      type: 'dispute.resolved',
      title: 'Dispute resolved',
      message: `Admin resolved the dispute on order #${short(p.orderId)}: ${p.resolution}.`,
      data: { returnId: p.returnId, orderId: p.orderId },
      email: false
    });
  },

  'payout.completed': async (p, e) => {
    const uid = await vendorUserId(p.vendorId, e.correlationId);
    await deliver(e, { userId: uid }, {
      type: 'payout.completed',
      title: 'Payout sent',
      message: p.netAmount > 0
        ? `${rupees(p.netAmount)} was transferred to your payout account (ref ${p.transferId}).`
        : 'Your settlement was fully offset by earlier refund adjustments; no transfer was needed.',
      data: { payoutId: p.payoutId }
    });
  },

  'payout.failed': async (p, e) => {
    const uid = await vendorUserId(p.vendorId, e.correlationId);
    await deliver(e, { userId: uid }, {
      type: 'payout.failed',
      title: 'Payout failed',
      message: `We could not complete your payout (${p.reason}). It will be retried on the next settlement run.`,
      data: { payoutId: p.payoutId }
    });
  },

  'vendor.status_changed': async (p, e) =>
    deliver(e, { userId: p.userId }, {
      type: 'vendor.status',
      title: `Store ${p.status}`,
      message:
        p.status === 'verified'
          ? `Your store "${p.storeName}" is verified — you can publish products.`
          : `Your store "${p.storeName}" is now ${p.status}${p.reason ? `: ${p.reason}` : ''}.`,
      data: { vendorId: p.vendorId }
    })
};
