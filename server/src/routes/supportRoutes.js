import express from "express";
import mongoose from "mongoose";
import auth from "../middleware/auth.js";
import adminAuth from "../middleware/adminAuth.js";
import { supportMessageLimiter } from "../middleware/rateLimiters.js";
import SupportThread from "../models/supportModel.js";
import User from "../models/userModel.js";
import { sendUserNotification } from "../utils/notify.js";

const supportRouter = express.Router();

// ==========================================================
// STUDENT ENDPOINTS (Verified Student Session)
// ==========================================================

// GET /support/thread - Fetch logged-in student's support conversation & mark admin replies read
supportRouter.get("/support/thread", auth, async (req, res) => {
  try {
    const userId = req.user._id;
    const thread = await SupportThread.findOne({ userId });

    if (!thread) {
      return res.status(200).json({
        success: true,
        status: "open",
        messages: [],
        unreadForStudent: 0,
      });
    }

    let dirty = false;
    if (thread.unreadForStudent > 0) {
      thread.unreadForStudent = 0;
      dirty = true;
    }
    thread.messages.forEach((msg) => {
      if (!msg.isReadByStudent) {
        msg.isReadByStudent = true;
        dirty = true;
      }
    });
    if (dirty) {
      await thread.save();
    }

    res.status(200).json({
      success: true,
      status: thread.status,
      messages: thread.messages,
      unreadForStudent: 0,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load support chat" });
  }
});

// POST /support/message - Student sends a message to YMCA Match Support
supportRouter.post("/support/message", auth, supportMessageLimiter, async (req, res) => {
  try {
    const userId = req.user._id;
    const rawText = req.body?.text;

    if (typeof rawText !== "string" || !rawText.trim()) {
      return res.status(400).json({ success: false, message: "Please enter a message." });
    }

    const cleanText = rawText.trim();
    if (cleanText.length > 2000) {
      return res.status(400).json({ success: false, message: "Message exceeds 2000 character limit." });
    }

    const now = new Date();
    const newMsg = {
      _id: new mongoose.Types.ObjectId(),
      senderRole: "student",
      senderId: userId,
      text: cleanText,
      isReadByStudent: true,
      isReadByAdmin: false,
      createdAt: now,
      updatedAt: now,
    };

    const thread = await SupportThread.findOneAndUpdate(
      { userId },
      {
        $setOnInsert: { userId },
        $set: {
          status: "open",
          lastMessageAt: now,
          lastMessagePreview: cleanText.slice(0, 140),
        },
        $inc: { unreadForAdmin: 1 },
        $push: { messages: { $each: [newMsg], $slice: -500 } },
      },
      { upsert: true, new: true, projection: { status: 1, unreadForAdmin: 1, messages: { $slice: -1 } } }
    );

    const savedMsg = thread?.messages?.[thread.messages.length - 1] || newMsg;

    const io = req.app.get("io");
    if (io) {
      const eventPayload = {
        userId: userId.toString(),
        studentName: `${req.user.firstName} ${req.user.lastName || ""}`.trim(),
        studentPhoto: req.user.photoUrl || null,
        studentBranch: req.user.branch || "",
        status: thread.status,
        unreadForAdmin: thread.unreadForAdmin,
        message: savedMsg,
      };
      io.to(userId.toString()).emit("supportMessage", eventPayload);
      io.to("admin_support_room").emit("supportMessage", eventPayload);
    }

    res.status(201).json({
      success: true,
      message: savedMsg,
      status: thread.status,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to send support message" });
  }
});

// ==========================================================
// ADMIN ENDPOINTS (Founder / Moderation HQ)
// ==========================================================

// GET /admin/support/threads - List all student support conversations sorted by latest activity
supportRouter.get("/admin/support/threads", adminAuth, async (req, res) => {
  try {
    const threads = await SupportThread.find()
      .populate("userId", "firstName lastName email photoUrl branch year isBanned")
      .select("-messages")
      .sort({ lastMessageAt: -1 })
      .limit(100)
      .lean();

    const validThreads = threads.filter((t) => Boolean(t.userId));
    const totalUnreadSupport = validThreads.reduce(
      (sum, t) => sum + (t.unreadForAdmin || 0),
      0
    );

    res.status(200).json({
      success: true,
      data: validThreads,
      totalUnreadSupport,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Error loading support threads: " + err.message });
  }
});

// GET /admin/support/thread/:userId - Open or inspect a specific student's support conversation
supportRouter.get("/admin/support/thread/:userId", adminAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: "Invalid student ID" });
    }

    const student = await User.findById(userId)
      .select("firstName lastName email photoUrl branch year isBanned banReason")
      .lean();
    if (!student) {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    const thread = await SupportThread.findOne({ userId });
    if (!thread) {
      return res.status(200).json({
        success: true,
        student,
        status: "open",
        messages: [],
      });
    }

    let dirty = false;
    if (thread.unreadForAdmin > 0) {
      thread.unreadForAdmin = 0;
      dirty = true;
    }
    thread.messages.forEach((msg) => {
      if (!msg.isReadByAdmin) {
        msg.isReadByAdmin = true;
        dirty = true;
      }
    });
    if (dirty) {
      await thread.save();
    }

    res.status(200).json({
      success: true,
      student,
      status: thread.status,
      messages: thread.messages,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Error loading support thread: " + err.message });
  }
});

// POST /admin/support/thread/:userId/reply - Admin sends message/reply to a student
supportRouter.post("/admin/support/thread/:userId/reply", adminAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const rawText = req.body?.text;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: "Invalid student ID" });
    }
    if (typeof rawText !== "string" || !rawText.trim()) {
      return res.status(400).json({ success: false, message: "Reply message cannot be empty" });
    }

    const cleanText = rawText.trim();
    if (cleanText.length > 2000) {
      return res.status(400).json({ success: false, message: "Message exceeds 2000 character limit." });
    }

    const student = await User.findById(userId).select("firstName lastName email photoUrl branch");
    if (!student) {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    const now = new Date();
    const newMsg = {
      _id: new mongoose.Types.ObjectId(),
      senderRole: "admin",
      senderId: req.user._id,
      text: cleanText,
      isReadByStudent: false,
      isReadByAdmin: true,
      createdAt: now,
      updatedAt: now,
    };

    const thread = await SupportThread.findOneAndUpdate(
      { userId },
      {
        $setOnInsert: { userId },
        $set: {
          status: "open",
          unreadForAdmin: 0,
          lastMessageAt: now,
          lastMessagePreview: `Support: ${cleanText}`.slice(0, 140),
        },
        $inc: { unreadForStudent: 1 },
        $push: { messages: { $each: [newMsg], $slice: -500 } },
      },
      { upsert: true, new: true, projection: { status: 1, messages: { $slice: -1 } } }
    );

    const savedMsg = thread?.messages?.[thread.messages.length - 1] || newMsg;

    const io = req.app.get("io");
    if (io) {
      const eventPayload = {
        userId: userId.toString(),
        studentName: `${student.firstName} ${student.lastName || ""}`.trim(),
        studentPhoto: student.photoUrl || null,
        studentBranch: student.branch || "",
        status: thread.status,
        unreadForAdmin: 0,
        message: savedMsg,
      };
      io.to(userId.toString()).emit("supportMessage", eventPayload);
      io.to("admin_support_room").emit("supportMessage", eventPayload);
    }

    // Also deliver persistent Bell alert + live popup toast to the student
    await sendUserNotification({
      io,
      userId,
      title: "🛡️ Reply from YMCA Support",
      message: cleanText.length > 140 ? `${cleanText.slice(0, 137)}...` : cleanText,
      type: "system",
      link: "/support",
      senderLabel: "YMCA Support",
    });

    res.status(201).json({
      success: true,
      message: savedMsg,
      status: thread.status,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Error sending support reply: " + err.message });
  }
});

// PATCH /admin/support/thread/:userId/status - Mark support thread open or resolved
supportRouter.patch("/admin/support/thread/:userId/status", adminAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: "Invalid student ID" });
    }
    if (!["open", "resolved"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }

    const thread = await SupportThread.findOneAndUpdate(
      { userId },
      { $set: { status } },
      { new: true }
    );

    if (!thread) {
      return res.status(404).json({ success: false, message: "Support thread not found" });
    }

    res.status(200).json({ success: true, status: thread.status });
  } catch (err) {
    res.status(500).json({ success: false, message: "Error updating support status" });
  }
});

export default supportRouter;
