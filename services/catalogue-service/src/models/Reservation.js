import mongoose from 'mongoose';

/**
 * Stock reservation per order. Created when payment.succeeded is consumed.
 *  - unique orderId  → replaying payment.succeeded can never decrement stock twice
 *  - per-line `released` flag → cancelling a sub-order twice can never re-credit stock twice
 */
const lineSchema = new mongoose.Schema(
  {
    subOrderId: { type: String, required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, required: true },
    qty: { type: Number, required: true, min: 1 },
    released: { type: Boolean, default: false }
  },
  { _id: false }
);

const reservationSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true },
    status: { type: String, enum: ['reserved', 'failed'], required: true },
    failureReason: { type: String, default: null },
    lines: [lineSchema]
  },
  { timestamps: true }
);

export const Reservation = mongoose.model('Reservation', reservationSchema);
