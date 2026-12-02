import { Schema, model, models } from "mongoose";

// A checkout where the customer entered their phone (and agreed to WhatsApp updates)
// but has not paid yet. The abandoned-checkout cron sends one WhatsApp reminder.
const AbandonedCheckoutSchema = new Schema(
  {
    phone: { type: String, required: true }, // 10-digit Indian mobile
    name: { type: String, default: "" },
    email: { type: String, default: "" },
    items: [
      {
        _id: false,
        productId: { type: String, required: true },
        name: { type: String, required: true },
        price: { type: Number, required: true },
        qty: { type: Number, required: true },
        uom: { type: String },
        image: { type: String },
      },
    ],
    total: { type: Number, default: 0 },
    consent: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["open", "reminded", "converted", "failed"],
      default: "open",
    },
    lastSeenAt: { type: Date, default: Date.now },
    remindedAt: { type: Date },
    convertedAt: { type: Date },
    lastError: { type: String },
  },
  { timestamps: true },
);

AbandonedCheckoutSchema.index({ status: 1, lastSeenAt: 1 });
AbandonedCheckoutSchema.index({ phone: 1, status: 1 });

const AbandonedCheckout =
  models.AbandonedCheckout || model("AbandonedCheckout", AbandonedCheckoutSchema);

export default AbandonedCheckout;
