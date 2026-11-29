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
    ] = await Promise.all([
      Report.countDocuments(),
      Report.countDocuments({ status: "pending" }),
      Report.countDocuments({ status: "reviewed" }),
      Report.countDocuments({ status: "dismissed" }),
      User.countDocuments(),
      User.countDocuments({ isBanned: true }),
    ]);

    res.status(200).json({
      success: true,
      stats: {
        totalReports,
        pendingReports,
        reviewedReports,
        dismissedReports,
        totalUsers,
        bannedUsers,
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
    ]);

    const io = req.app.get("io");
    if (io) io.in(userId.toString()).disconnectSockets(true);

    res.status(200).json({
      success: true,
      message: `Account for ${user.firstName} ${user.lastName || ""} has been permanently deleted.`,
    });
  } catch (err) {
    res.status(500).json({ message: "Error deleting user account: " + err.message });
  }
});

// GET /admin/users - Search or view students (including banned)
adminRouter.get("/admin/users", adminAuth, async (req, res) => {
  try {
    const { search, bannedOnly } = req.query;
    const filter = {};

    if (bannedOnly === "true") {
      filter.isBanned = true;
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
      .limit(50);

    res.status(200).json({ success: true, data: users });
  } catch (err) {
    res.status(500).json({ message: "Error loading users: " + err.message });
  }
});

export default adminRouter;
