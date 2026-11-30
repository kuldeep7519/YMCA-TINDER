import express from "express";
import mongoose from "mongoose";
import auth from "../middleware/auth.js";
import Notification from "../models/notificationModel.js";

const notificationRouter = express.Router();

// GET /notifications - Fetch latest notifications & unread count for logged-in student
notificationRouter.get("/notifications", auth, async (req, res) => {
  try {
    const userId = req.user._id;
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ userId })
        .sort({ createdAt: -1 })
        .limit(40)
        .select("-__v")
        .lean(),
      Notification.countDocuments({ userId, isRead: false }),
    ]);

    res.status(200).json({
      success: true,
      data: notifications,
      unreadCount,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load notifications" });
  }
});

// PATCH /notifications/read-all - Mark all unread notifications as read
notificationRouter.patch("/notifications/read-all", auth, async (req, res) => {
  try {
    await Notification.updateMany(
      { userId: req.user._id, isRead: false },
      { $set: { isRead: true } }
    );

    res.status(200).json({ success: true, message: "All notifications marked as read" });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update notifications" });
  }
});

// PATCH /notifications/:notificationId/read - Mark single notification as read (ownership enforced)
notificationRouter.patch("/notifications/:notificationId/read", auth, async (req, res) => {
  try {
    const { notificationId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(notificationId)) {
      return res.status(400).json({ success: false, message: "Invalid notification ID" });
    }

    const updated = await Notification.findOneAndUpdate(
      { _id: notificationId, userId: req.user._id },
      { $set: { isRead: true } },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ success: false, message: "Notification not found" });
    }

    res.status(200).json({ success: true, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update notification" });
  }
});

// DELETE /notifications/clear-all - Clear user's entire notification inbox
notificationRouter.delete("/notifications/clear-all", auth, async (req, res) => {
  try {
    await Notification.deleteMany({ userId: req.user._id });
    res.status(200).json({ success: true, message: "Notifications cleared" });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to clear notifications" });
  }
});

// DELETE /notifications/:notificationId - Delete one notification (ownership enforced)
notificationRouter.delete("/notifications/:notificationId", auth, async (req, res) => {
  try {
    const { notificationId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(notificationId)) {
      return res.status(400).json({ success: false, message: "Invalid notification ID" });
    }

    const deleted = await Notification.findOneAndDelete({
      _id: notificationId,
      userId: req.user._id,
    });

    if (!deleted) {
      return res.status(404).json({ success: false, message: "Notification not found" });
    }

    res.status(200).json({ success: true, notificationId });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to delete notification" });
  }
});

export default notificationRouter;
