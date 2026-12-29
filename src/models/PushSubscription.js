const mongoose = require("mongoose");

const pushSubscriptionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    endpoint: {
      type: String,
      required: true,
      unique: true,
    },
    keys: {
      p256dh: {
        type: String,
        required: true,
      },
      auth: {
        type: String,
        required: true,
      },
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    hour: {
      type: Number,
      required: true,
      min: 0,
      max: 23,
      default: 7,
    },
    minute: {
      type: Number,
      required: true,
      min: 0,
      max: 59,
      default: 0,
    },
    timeZone: {
      type: String,
      required: true,
      default: "Asia/Manila",
    },
    lastSentLocalDate: {
      type: String,
      default: null,
    },
    failureCount: {
      type: Number,
      default: 0,
    },
    lastFailureAt: {
      type: Date,
      default: null,
    },
    userAgent: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

pushSubscriptionSchema.index({ enabled: 1, lastSentLocalDate: 1 });

module.exports = mongoose.model("PushSubscription", pushSubscriptionSchema);
