import mongoose from 'mongoose';

/**
 * Return / dispute lifecycle:
 *   requested -> approved -> refunded
 *   requested -> rejected -> disputed -> resolved_refund -> refunded
 *                                     -> resolved_rejected
 */
const returnSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    subOrderId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    vendorId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, required: true },
        title: String,
        unitPrice: Number,
        qty: Number,
        _id: false
      }
    ],
    amount: { type: Number, required: true, min: 1 },
    reason: { type: String, required: true },
    status: {
      type: String,
      enum: ['requested', 'approved', 'rejected', 'disputed', 'resolved_refund', 'resolved_rejected', 'refunded'],
      default: 'requested',
      index: true
    },
    vendorNote: { type: String, default: '' },
    disputeReason: { type: String, default: '' },
    resolution: {
      decision: { type: String, default: null },
      note: { type: String, default: '' },
      amount: { type: Number, default: null },
      resolvedBy: { type: String, default: null },
      resolvedAt: { type: Date, default: null }
    },
    refundedAt: { type: Date, default: null }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        for (const k of ['orderId', 'subOrderId', 'customerId', 'vendorId']) if (ret[k]) ret[k] = ret[k].toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const ReturnRequest = mongoose.model('ReturnRequest', returnSchema);
