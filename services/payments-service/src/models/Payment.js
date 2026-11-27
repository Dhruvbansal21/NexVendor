import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['captured', 'failed', 'refunded', 'partially_refunded'],
      required: true,
      index: true
    },
    // Escrow: the platform holds captured funds until sub-orders are delivered + hold window passes.
    escrow: { type: String, enum: ['held', 'n/a'], default: 'held' },
    provider: { type: String, default: 'demo' },
    providerRef: { type: String, default: null },
    failureReason: { type: String, default: null },
    refundedAmount: { type: Number, default: 0 },
    capturedAt: { type: Date, default: null }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        ret.orderId = ret.orderId?.toString();
        ret.customerId = ret.customerId?.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const Payment = mongoose.model('Payment', paymentSchema);
