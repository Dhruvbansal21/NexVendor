import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
  {
    // eventId + recipient → replaying the same event can never create a duplicate notification.
    eventKey: { type: String, required: true, unique: true },
    userId: { type: String, default: null, index: true },
    role: { type: String, enum: ['admin', null], default: null, index: true }, // broadcast target
    type: { type: String, required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    read: { type: Boolean, default: false },
    emailStatus: { type: String, enum: ['sent', 'logged', 'failed', 'skipped'], default: 'skipped' }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.eventKey;
        return ret;
      }
    }
  }
);
notificationSchema.index({ userId: 1, createdAt: -1 });

export const Notification = mongoose.model('Notification', notificationSchema);
