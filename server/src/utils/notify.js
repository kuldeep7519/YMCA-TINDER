import Notification, { ALLOWED_NOTIFICATION_TYPES } from "../models/notificationModel.js";

/**
 * Validates that an optional notification action link is a safe internal route.
 * Rejects protocol-relative URLs (//evil.com), javascript: URIs, and external domains.
 */
export const sanitizeNotificationLink = (rawLink) => {
  if (typeof rawLink !== "string") return "";
  const trimmed = rawLink.trim();
  if (!trimmed) return "";
  if (/^\/(?!\/)[a-zA-Z0-9_/?=&%-]*$/.test(trimmed)) {
    return trimmed.slice(0, 200);
  }
  return "";
};

const normalizePayload = ({ title, message, type = "announcement", link = "", senderLabel = "YMCA Match HQ" }) => ({
  title: String(title || "").trim().slice(0, 100),
  message: String(message || "").trim().slice(0, 500),
  type: ALLOWED_NOTIFICATION_TYPES.includes(type) ? type : "announcement",
  link: sanitizeNotificationLink(link),
  senderLabel: String(senderLabel || "YMCA Match HQ").trim().slice(0, 60) || "YMCA Match HQ",
});

const toSocketPayload = (doc) => ({
  _id: doc._id,
  title: doc.title,
  message: doc.message,
  type: doc.type,
  link: doc.link || "",
  senderLabel: doc.senderLabel || "YMCA Match HQ",
  isRead: Boolean(doc.isRead),
  broadcastId: doc.broadcastId || null,
  createdAt: doc.createdAt,
  isSystem: true,
});

/**
 * Persists a notification for a single user and pushes a real-time socket event if connected.
 */
export const sendUserNotification = async ({
  io,
  userId,
  title,
  message,
  type = "announcement",
  link = "",
  senderLabel = "YMCA Match HQ",
  broadcastId = null,
  throwOnError = false,
}) => {
  try {
    if (!userId) return null;
    const clean = normalizePayload({ title, message, type, link, senderLabel });
    if (!clean.title || !clean.message) return null;

    const doc = await Notification.create({
      userId,
      ...clean,
      broadcastId: broadcastId || null,
    });

    if (io) {
      io.to(userId.toString()).emit("systemNotification", toSocketPayload(doc));
    }

    return doc;
  } catch (err) {
    console.error("Failed to create notification:", err.message);
    if (throwOnError) throw err;
    return null;
  }
};

/**
 * Bulk-inserts notifications for many students and pushes live Socket.IO notifications.
 */
export const sendBulkNotifications = async ({
  io,
  userIds = [],
  title,
  message,
  type = "announcement",
  link = "",
  senderLabel = "YMCA Match HQ",
  broadcastId = null,
}) => {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean).map((id) => id.toString())));
  if (uniqueIds.length === 0) return 0;

  const clean = normalizePayload({ title, message, type, link, senderLabel });
  if (!clean.title || !clean.message) {
    throw new Error("Notification title and message are required");
  }

  const docsToInsert = uniqueIds.map((uid) => ({
    userId: uid,
    ...clean,
    broadcastId: broadcastId || null,
  }));

  let insertedCount = 0;
  const CHUNK_SIZE = 500;

  for (let i = 0; i < docsToInsert.length; i += CHUNK_SIZE) {
    const chunk = docsToInsert.slice(i, i + CHUNK_SIZE);
    const inserted = await Notification.insertMany(chunk, { ordered: false });
    insertedCount += inserted.length;

    if (io) {
      for (const doc of inserted) {
        io.to(doc.userId.toString()).emit("systemNotification", toSocketPayload(doc));
      }
    }
  }

  return insertedCount;
};
