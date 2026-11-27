import mongoose from 'mongoose';

const toJSON = {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    for (const k of ['orderId', 'subOrderId', 'vendorId', 'paymentId', 'payoutId']) {
      if (ret[k]) ret[k] = ret[k].toString();
    }
    delete ret._id;
    delete ret.__v;
    return ret;
  }
};

/**
 * One row per sub-order captured. This is the settlement ledger:
 *   held → releasable → payout_pending → paid_out      (happy path)
 *   held|releasable → refunded                          (full refund before payout)
 */
const ledgerEntrySchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    subOrderId: { type: mongoose.Schema.Types.ObjectId, required: true },
    vendorId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    paymentId: { type: mongoose.Schema.Types.ObjectId, required: true },
    gross: { type: Number, required: true, min: 0 },
    commissionPct: { type: Number, required: true },
    commission: { type: Number, required: true, min: 0 },
    refundedGross: { type: Number, default: 0, min: 0 },
    commissionReversed: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ['held', 'releasable', 'payout_pending', 'paid_out', 'refunded'],
      default: 'held',
      index: true
    },
    deliveredAt: { type: Date, default: null },
    holdUntil: { type: Date, default: null },
    payoutId: { type: mongoose.Schema.Types.ObjectId, default: null }
  },
  { timestamps: true, toJSON }
);
ledgerEntrySchema.index({ orderId: 1, subOrderId: 1 }, { unique: true });
ledgerEntrySchema.index({ vendorId: 1, status: 1, holdUntil: 1 });

/** Debt owed BY a vendor because a refund landed after their payout. Recovered from future payouts. */
const adjustmentSchema = new mongoose.Schema(
  {
    vendorId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    refundId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true },
    amount: { type: Number, required: true, min: 0 },
    remaining: { type: Number, required: true, min: 0 },
    reason: { type: String, default: '' }
  },
  { timestamps: true, toJSON }
);

export const LedgerEntry = mongoose.model('LedgerEntry', ledgerEntrySchema);
export const Adjustment = mongoose.model('Adjustment', adjustmentSchema);
