import mongoose from "mongoose";

export const ALLOWED_NOTIFICATION_TYPES = [
  "announcement",
  "campus",
  "warning",
  "tip",
  "match",
  "like",
  "superlike",
  "system",
];

const isSafeInternalLink = (value) => {
  if (!value) return true;
  return typeof value === "string" && /^\/(?!\/)[a-zA-Z0-9_/?=&%-]*$/.test(value);
};

const notificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxLength: 100,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxLength: 500,
    },
    type: {
      type: String,
      enum: ALLOWED_NOTIFICATION_TYPES,
      default: "announcement",
    },
    link: {
      type: String,
      trim: true,
      maxLength: 200,
      default: "",
      validate: {
        validator: isSafeInternalLink,
        message: "Notification link must be a safe internal path starting with /",
      },
    },
    senderLabel: {
      type: String,
      trim: true,
      maxLength: 60,
      default: "YMCA Match HQ",
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    broadcastId: {
      type: String,
      trim: true,
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

notificationSchema.index({ userId: 1, createdAt: -1 });
// Automatically purge notifications older than 60 days to keep DB lean
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 });

const Notification = mongoose.model("Notification", notificationSchema);
export default Notification;
