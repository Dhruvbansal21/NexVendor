import mongoose from 'mongoose';

const refundSchema = new mongoose.Schema(
  {
    // Natural idempotency key, e.g. "return:<id>", "suborder:<id>", "order:<id>:stock_failed"
    refundKey: { type: String, required: true, unique: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    subOrderId: { type: mongoose.Schema.Types.ObjectId, default: null },
    returnId: { type: String, default: null },
    paymentId: { type: mongoose.Schema.Types.ObjectId, required: true },
    vendorId: { type: mongoose.Schema.Types.ObjectId, default: null },
    amount: { type: Number, required: true, min: 1 },
    commissionReversed: { type: Number, default: 0 },
    reason: { type: String, default: '' },
    status: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending', index: true },
    providerRef: { type: String, default: null },
    ledgerApplied: { type: Boolean, default: false },
    // 'adjustment' = vendor had already been paid; 'ledger' = netted before payout
    settlement: { type: String, enum: ['ledger', 'adjustment', null], default: null }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        for (const k of ['orderId', 'subOrderId', 'paymentId', 'vendorId']) if (ret[k]) ret[k] = ret[k].toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const Refund = mongoose.model('Refund', refundSchema);
