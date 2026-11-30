import express from "express";
import crypto from "crypto";
import mongoose from "mongoose";
import adminAuth from "../middleware/adminAuth.js";
import { adminVerifyLimiter } from "../middleware/rateLimiters.js";
import Report from "../models/reportModel.js";
import User from "../models/userModel.js";
import connectionModel from "../models/connectionModel.js";
import Chat from "../models/chatModel.js";
import Block from "../models/blockModel.js";
import OTP from "../models/otpModel.js";
import Notification, { ALLOWED_NOTIFICATION_TYPES } from "../models/notificationModel.js";
import SupportThread from "../models/supportModel.js";
import { sanitizeNotificationLink, sendBulkNotifications } from "../utils/notify.js";
import { deleteCloudOrLocalAsset } from "../utils/uploader.js";

const adminRouter = express.Router();

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// POST /admin/verify-passcode - Verify master admin passcode (Requires verified admin session + rate limit)
adminRouter.post("/admin/verify-passcode", adminAuth, adminVerifyLimiter, (req, res) => {
  const { passcode } = req.body;
  const configuredPasscode = process.env.ADMIN_PASSCODE;

  if (!configuredPasscode) {
    return res.status(503).json({
      success: false,
      message: "Admin passcode verification is not configured on the server.",
    });
  }

  if (typeof passcode !== "string" || !passcode.trim()) {
    return res.status(401).json({ success: false, message: "Invalid admin passcode" });
  }

  const providedHash = crypto.createHash("sha256").update(passcode.trim(), "utf8").digest();
  const expectedHash = crypto.createHash("sha256").update(configuredPasscode.trim(), "utf8").digest();

  if (crypto.timingSafeEqual(providedHash, expectedHash)) {
    return res.status(200).json({ success: true, message: "Admin access granted" });
  }
  return res.status(401).json({ success: false, message: "Invalid admin passcode" });
});

// GET /admin/stats - Overview metrics for moderation dashboard
adminRouter.get("/admin/stats", adminAuth, async (req, res) => {
  try {
    const [
      totalReports,
      pendingReports,
      reviewedReports,
      dismissedReports,
      totalUsers,
      bannedUsers,
      unreadSupportThreads,
    ] = await Promise.all([
      Report.countDocuments(),
      Report.countDocuments({ status: "pending" }),
      Report.countDocuments({ status: "reviewed" }),
      Report.countDocuments({ status: "dismissed" }),
      User.countDocuments(),
      User.countDocuments({ isBanned: true }),
      SupportThread.countDocuments({ unreadForAdmin: { $gt: 0 } }),
    ]);

    const io = req.app.get("io");
    const onlineUsersCount = io?.getOnlineUserIds ? io.getOnlineUserIds().length : 0;

    res.status(200).json({
      success: true,
      stats: {
        totalReports,
        pendingReports,
        reviewedReports,
        dismissedReports,
        totalUsers,
        bannedUsers,
        unreadSupportThreads,
        onlineUsersCount,
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Error loading admin stats: " + err.message });
  }
});

// GET /admin/reports - Fetch all reports with reporter & reported user details
adminRouter.get("/admin/reports", adminAuth, async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status && status !== "all") {
      filter.status = status;
    }

    const reports = await Report.find(filter)
      .populate("reporterId", "firstName lastName email photoUrl branch year")
      .populate("reportedUserId", "firstName lastName email photoUrl branch year isBanned banReason")
      .sort({ createdAt: -1 });

    res.status(200).json({ success: true, data: reports });
  } catch (err) {
    res.status(500).json({ message: "Error loading reports: " + err.message });
  }
});

// PATCH /admin/report/:reportId/status - Update report status (reviewed / dismissed)
adminRouter.patch("/admin/report/:reportId/status", adminAuth, async (req, res) => {
  try {
    const { reportId } = req.params;
    const { status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(reportId)) {
      return res.status(400).json({ message: "Invalid report ID" });
    }

    if (!["pending", "reviewed", "dismissed"].includes(status)) {
      return res.status(400).json({ message: "Invalid report status" });
    }

    const report = await Report.findByIdAndUpdate(
      reportId,
      { status },
      { new: true }
    )
      .populate("reporterId", "firstName lastName email photoUrl branch year")
      .populate("reportedUserId", "firstName lastName email photoUrl branch year isBanned banReason");

    if (!report) {
      return res.status(404).json({ message: "Report not found" });
    }

    res.status(200).json({ success: true, message: `Report marked as ${status}`, report });
  } catch (err) {
    res.status(500).json({ message: "Error updating report: " + err.message });
  }
});

// POST /admin/user/:userId/ban - Ban or unban a user
adminRouter.post("/admin/user/:userId/ban", adminAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { isBanned, banReason } = req.body;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const protectedEmails = [
      "kuldeeprao9812@gmail.com",
      "1kuldeeprao9812@gmail.com",
    ];

    // Protection: Never allow banning an admin or founder account
    if (isBanned && (user.role === "admin" || protectedEmails.includes(user.email))) {
      return res.status(403).json({ message: "Protected account: Administrator profiles cannot be suspended." });
    }

    user.isBanned = Boolean(isBanned);
    user.banReason = isBanned ? (banReason || "Violating campus safety guidelines") : "";
    if (isBanned) {
      user.tokenVersion = (user.tokenVersion || 0) + 1;
    }
    await user.save();

    // Immediately terminate active OTPs and WebSocket sessions on suspension
    if (isBanned) {
      await Promise.all([
        Report.updateMany(
          { reportedUserId: userId, status: "pending" },
          { status: "reviewed" }
        ),
        OTP.deleteMany({ email: user.email }),
      ]);
      const io = req.app.get("io");
      if (io) io.in(userId.toString()).disconnectSockets(true);
    }

    res.status(200).json({
      success: true,
      message: isBanned
        ? `${user.firstName} has been suspended.`
        : `${user.firstName} has been reinstated.`,
      user: {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        isBanned: user.isBanned,
        banReason: user.banReason,
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Error updating user ban state: " + err.message });
  }
});

// DELETE /admin/user/:userId - Permanently delete a rogue / fake account
adminRouter.delete("/admin/user/:userId", adminAuth, async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const protectedEmails = [
      "kuldeeprao9812@gmail.com",
      "1kuldeeprao9812@gmail.com",
    ];

    // Protection: Never allow deleting an admin or founder account
    if (user.role === "admin" || protectedEmails.includes(user.email)) {
      return res.status(403).json({ message: "Protected account: Administrator profiles cannot be deleted." });
    }

    // Clean up all related connections, chats, blocks, OTPs, and reports
    await Promise.all([
      User.findByIdAndDelete(userId),
      connectionModel.deleteMany({
        $or: [{ fromuserid: userId }, { touserid: userId }],
      }),
      Chat.deleteMany({ participants: userId }),
      Block.deleteMany({
        $or: [{ userId }, { blockedUserId: userId }],
      }),
      OTP.deleteMany({ email: user.email }),
      Report.deleteMany({
        $or: [{ reporterId: userId }, { reportedUserId: userId }],
      }),
      Notification.deleteMany({ userId }),
      SupportThread.deleteMany({ userId }),
    ]);

    const io = req.app.get("io");
    if (io) io.in(userId.toString()).disconnectSockets(true);

    if (user.photoUrl) {
      void deleteCloudOrLocalAsset(user.photoUrl);
    }

    res.status(200).json({
      success: true,
      message: `Account for ${user.firstName} ${user.lastName || ""} has been permanently deleted.`,
    });
  } catch (err) {
    res.status(500).json({ message: "Error deleting user account: " + err.message });
  }
});

// GET /admin/users - Search or view students (including banned & live active status)
adminRouter.get("/admin/users", adminAuth, async (req, res) => {
  try {
    const { search, bannedOnly, onlineOnly } = req.query;
    const io = req.app.get("io");
    const onlineUserIds = io?.getOnlineUserIds ? io.getOnlineUserIds() : [];
    const onlineSet = new Set(onlineUserIds.map((id) => id.toString()));

    const filter = {};

    if (bannedOnly === "true") {
      filter.isBanned = true;
    }

    if (onlineOnly === "true") {
      const validOnlineIds = onlineUserIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
      filter._id = { $in: validOnlineIds };
    }

    if (search && typeof search === "string" && search.trim()) {
      const q = escapeRegex(search.trim().slice(0, 64));
      filter.$or = [
        { firstName: { $regex: q, $options: "i" } },
        { lastName: { $regex: q, $options: "i" } },
        { email: { $regex: q, $options: "i" } },
        { branch: { $regex: q, $options: "i" } },
      ];
    }

    const users = await User.find(filter)
      .select("firstName lastName email photoUrl branch year gender age role isBanned banReason createdAt")
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const enrichedUsers = users
      .map((u) => ({
        ...u,
        isOnline: onlineSet.has(u._id.toString()),
      }))
      .sort((a, b) => Number(b.isOnline) - Number(a.isOnline));

    res.status(200).json({
      success: true,
      data: enrichedUsers,
      onlineUserIds,
    });
  } catch (err) {
    res.status(500).json({ message: "Error loading users: " + err.message });
  }
});

// POST /admin/notifications/send - Send targeted or broadcast notification to YMCA students
adminRouter.post("/admin/notifications/send", adminAuth, async (req, res) => {
  try {
    const {
      targetType = "all",
      targetUserId,
      targetBranch,
      targetYear,
      title,
      message,
      type = "announcement",
      link = "",
      senderLabel = "YMCA Match HQ",
    } = req.body || {};

    if (!title || typeof title !== "string" || !title.trim()) {
      return res.status(400).json({ success: false, message: "Notification title is required" });
    }
    if (!message || typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ success: false, message: "Notification message is required" });
    }
    if (!ALLOWED_NOTIFICATION_TYPES.includes(type)) {
      return res.status(400).json({ success: false, message: "Invalid notification category" });
    }

    const rawLink = typeof link === "string" ? link.trim() : "";
    const safeLink = sanitizeNotificationLink(rawLink);
    if (rawLink && !safeLink) {
      return res.status(400).json({
        success: false,
        message: "Action link must be an internal path starting with / (e.g. /matches or /profile)",
      });
    }

    let userIds = [];
    let audienceLabel = "All Active Students";

    if (targetType === "single") {
      if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
        return res.status(400).json({ success: false, message: "Valid target student ID is required" });
      }
      const targetUser = await User.findById(targetUserId).select("_id firstName lastName email");
      if (!targetUser) {
        return res.status(404).json({ success: false, message: "Selected student not found" });
      }
      userIds = [targetUser._id];
      audienceLabel = `${targetUser.firstName} ${targetUser.lastName || ""}`.trim();
    } else if (targetType === "branch") {
      if (!targetBranch || typeof targetBranch !== "string" || !targetBranch.trim()) {
        return res.status(400).json({ success: false, message: "Please select a department/branch" });
      }
      const students = await User.find({
        branch: targetBranch.trim(),
        isBanned: { $ne: true },
      })
        .select("_id")
        .lean();
      userIds = students.map((s) => s._id);
      audienceLabel = targetBranch.trim();
    } else if (targetType === "year") {
      if (!targetYear || typeof targetYear !== "string" || !targetYear.trim()) {
        return res.status(400).json({ success: false, message: "Please select an academic year" });
      }
      const students = await User.find({
        year: targetYear.trim(),
        isBanned: { $ne: true },
      })
        .select("_id")
        .lean();
      userIds = students.map((s) => s._id);
      audienceLabel = targetYear.trim();
    } else if (targetType === "all") {
      const students = await User.find({ isBanned: { $ne: true } }).select("_id").lean();
      userIds = students.map((s) => s._id);
      audienceLabel = "All Active Students";
    } else {
      return res.status(400).json({ success: false, message: "Invalid target audience type" });
    }

    if (userIds.length === 0) {
      return res.status(404).json({
        success: false,
        message: `No matching students found for "${audienceLabel}".`,
      });
    }

    const broadcastId = crypto.randomUUID();
    const io = req.app.get("io");

    const sentCount = await sendBulkNotifications({
      io,
      userIds,
      title,
      message,
      type,
      link: safeLink,
      senderLabel,
      broadcastId,
    });

    res.status(201).json({
      success: true,
      message: `Notification delivered to ${sentCount} student${sentCount === 1 ? "" : "s"} (${audienceLabel})!`,
      sentCount,
      broadcastId,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to send notification: " + err.message });
  }
});

// GET /admin/notifications/history - List recent admin-sent notifications with read tracking
adminRouter.get("/admin/notifications/history", adminAuth, async (req, res) => {
  try {
    const history = await Notification.aggregate([
      { $match: { broadcastId: { $ne: null } } },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: "$broadcastId",
          title: { $first: "$title" },
          message: { $first: "$message" },
          type: { $first: "$type" },
          link: { $first: "$link" },
          senderLabel: { $first: "$senderLabel" },
          createdAt: { $first: "$createdAt" },
          recipientCount: { $sum: 1 },
          readCount: { $sum: { $cond: ["$isRead", 1, 0] } },
          singleUserId: { $first: "$userId" },
        },
      },
      { $sort: { createdAt: -1 } },
      { $limit: 30 },
    ]);

    // Enrich 1-to-1 notifications with recipient student name for admin clarity
    const singleIds = history.filter((h) => h.recipientCount === 1).map((h) => h.singleUserId);
    const singleUsers =
      singleIds.length > 0
        ? await User.find({ _id: { $in: singleIds } })
            .select("firstName lastName email")
            .lean()
        : [];
    const userMap = new Map(singleUsers.map((u) => [u._id.toString(), u]));

    const formatted = history.map((h) => {
      const recipient =
        h.recipientCount === 1 ? userMap.get(h.singleUserId?.toString()) || null : null;
      return {
        broadcastId: h._id,
        title: h.title,
        message: h.message,
        type: h.type,
        link: h.link,
        senderLabel: h.senderLabel,
        createdAt: h.createdAt,
        recipientCount: h.recipientCount,
        readCount: h.readCount,
        recipientName: recipient
          ? `${recipient.firstName} ${recipient.lastName || ""}`.trim()
          : null,
      };
    });

    res.status(200).json({ success: true, data: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Error loading notification history: " + err.message });
  }
});

// DELETE /admin/notifications/broadcast/:broadcastId - Recall/delete a sent notification from all inboxes
adminRouter.delete("/admin/notifications/broadcast/:broadcastId", adminAuth, async (req, res) => {
  try {
    const { broadcastId } = req.params;
    if (!broadcastId || typeof broadcastId !== "string" || broadcastId.length > 100) {
      return res.status(400).json({ success: false, message: "Invalid broadcast ID" });
    }

    const result = await Notification.deleteMany({ broadcastId });
    const io = req.app.get("io");
    if (io) {
      io.emit("notificationRecalled", { broadcastId });
    }

    res.status(200).json({
      success: true,
      message: `Recalled notification from ${result.deletedCount} inbox${result.deletedCount === 1 ? "" : "es"}.`,
      deletedCount: result.deletedCount,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Error recalling notification: " + err.message });
  }
});

export default adminRouter;
