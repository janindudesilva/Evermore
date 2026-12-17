import mongoose from "mongoose";

const newsletterSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: [true, "Email address is required"],
      unique: true,
      trim: true,
      lowercase: true,
      match: [/^\S+@\S+\.\S+$/, "Please provide a valid email address"],
    },
    status: {
      type: String,
      enum: ["pending", "subscribed", "unsubscribed"],
      default: "pending",
    },
    consent: {
      type: Boolean,
      required: [true, "Consent to receive editorial newsletters is required"],
      validate: {
        validator: (v) => v === true,
        message: "You must agree to receive newsletters",
      },
    },
    subscribedAt: {
      type: Date,
      default: null,
    },
    unsubscribedAt: {
      type: Date,
      default: null,
    },
    confirmationTokenHash: { type: String, select: false, unique: true, sparse: true },
    confirmationExpiresAt: Date,
    lastConfirmationAttemptAt: Date,
    unsubscribeTokenHash: { type: String, select: false, unique: true, sparse: true },
    unsubscribeExpiresAt: Date,
    lastUnsubscribeAttemptAt: Date,
  },
  { timestamps: true }
);

newsletterSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model("Newsletter", newsletterSchema);
