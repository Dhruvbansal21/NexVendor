import mongoose from 'mongoose';

const payoutSchema = new mongoose.Schema(
  {
    vendorId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    grossAmount: { type: Number, required: true },
    commission: { type: Number, required: true },
    refunds: { type: Number, default: 0 },
    commissionReversed: { type: Number, default: 0 },
    adjustments: { type: Number, default: 0 },
    netAmount: { type: Number, required: true },
    status: { type: String, enum: ['processing', 'paid', 'failed'], default: 'processing', index: true },
    transferId: { type: String, default: null },
    destination: { type: String, default: null },
    failureReason: { type: String, default: null },
    entryIds: [{ type: mongoose.Schema.Types.ObjectId }],
    allocations: [{ adjustmentId: mongoose.Schema.Types.ObjectId, amount: Number, _id: false }],
    runBy: { type: String, default: 'system' },
    paidAt: { type: Date, default: null }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        ret.vendorId = ret.vendorId?.toString();
        ret.entryIds = (ret.entryIds || []).map(String);
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

/** Makes POST /payouts/run replay-safe: same Idempotency-Key ⇒ same stored result. */
const payoutRunSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    status: { type: String, enum: ['running', 'done'], default: 'running' }
  },
  { timestamps: true }
);

export const Payout = mongoose.model('Payout', payoutSchema);
export const PayoutRun = mongoose.model('PayoutRun', payoutRunSchema);
