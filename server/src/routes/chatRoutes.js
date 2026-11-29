import express from "express";
import mongoose from "mongoose";
import auth from "../middleware/auth.js";
import Chat from "../models/chatModel.js";
import connectionModel from "../models/connectionModel.js";
import Block from "../models/blockModel.js";
import User from "../models/userModel.js";

const chatRouter = express.Router();

const ALLOWED_THEMES = new Set([
  "classic",
  "ocean",
  "sunset",
  "emerald",
  "cyberpunk",
  "rose",
  "stealth",
]);

const verifyChatMatch = async (userA, userB) => {
  return connectionModel.findOne({
    status: "accepted",
    $or: [
      { fromuserid: userA, touserid: userB },
      { fromuserid: userB, touserid: userA },
    ],
  });
};

// GET /chat/:targetUserId - Fetch chat history between logged-in user and matched user
chatRouter.get("/chat/:targetUserId", auth, async (req, res) => {
  try {
    const loggedInUserId = req.user._id;
    const { targetUserId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const targetUser = await User.findById(targetUserId).select(
      "firstName lastName photoUrl age gender branch year bio interest isBanned"
    );

    if (!targetUser || targetUser.isBanned) {
      return res.status(404).json({ message: "User not found" });
    }

    // Verify mutual match exists between these two users
    const isMatch = await verifyChatMatch(loggedInUserId, targetUserId);

    if (!isMatch) {
      return res.status(403).json({
        message: "You can only chat with matched YMCA students",
      });
    }

    // Check block status between loggedInUser and targetUser
    const myBlock = await Block.findOne({
      userId: loggedInUserId,
      blockedUserId: targetUserId,
    });

    const theirBlock = await Block.findOne({
      userId: targetUserId,
      blockedUserId: loggedInUserId,
    });

    // Find chat conversation
    let chat = await Chat.findOne({
      participants: { $all: [loggedInUserId, targetUserId] },
    });

    if (chat && chat.messages && chat.messages.length > 0) {
      let hasUnread = false;
      chat.messages.forEach((msg) => {
        const senderStr = (typeof msg.senderId === "object" ? msg.senderId?._id : msg.senderId)?.toString();
        if (senderStr === targetUserId.toString() && !msg.isRead) {
          msg.isRead = true;
          hasUnread = true;
        }
      });
      if (hasUnread) {
        await chat.save();
        const roomId = [loggedInUserId.toString(), targetUserId.toString()].sort().join("_");
        const io = req.app.get("io");
        if (io) {
          io.to(roomId).emit("messagesMarkedRead", { readerId: loggedInUserId.toString() });
        }
      }
    }

    if (chat) {
      await chat.populate({
        path: "messages.senderId",
        select: "firstName lastName photoUrl",
      });
    }

    res.status(200).json({
      messages: chat ? chat.messages : [],
      theme: chat?.theme || "classic",
      streak: chat?.streak || 0,
      targetUser,
      isBlockedByMe: Boolean(myBlock),
      isBlockedByThem: Boolean(theirBlock),
    });
  } catch (err) {
    res.status(500).json({ message: "Error fetching chat: " + err.message });
  }
});

// POST /chat/react - React to a message (only participants may react)
chatRouter.post("/chat/react", auth, async (req, res) => {
  try {
    const loggedInUserId = req.user._id;
    const { messageId, emoji } = req.body;

    if (!messageId || !mongoose.Types.ObjectId.isValid(messageId) || typeof emoji !== "string" || !emoji.trim() || emoji.length > 16) {
      return res.status(400).json({ message: "Valid messageId and emoji are required" });
    }

    const chat = await Chat.findOne({
      participants: loggedInUserId,
      "messages._id": messageId,
    });
    if (!chat) {
      return res.status(404).json({ message: "Chat or message not found" });
    }

    const msg = chat.messages.id(messageId);
    if (!msg) {
      return res.status(404).json({ message: "Message not found" });
    }

    if (!msg.reactions) msg.reactions = [];

    const cleanEmoji = emoji.trim();
    const existingIndex = msg.reactions.findIndex(
      (r) => r.userId.toString() === loggedInUserId.toString()
    );

    if (existingIndex > -1) {
      if (msg.reactions[existingIndex].emoji === cleanEmoji) {
        msg.reactions.splice(existingIndex, 1);
      } else {
        msg.reactions[existingIndex].emoji = cleanEmoji;
      }
    } else {
      msg.reactions.push({ userId: loggedInUserId, emoji: cleanEmoji });
    }

    await chat.save();

    res.status(200).json({ success: true, reactions: msg.reactions, messageId });
  } catch (err) {
    res.status(500).json({ message: "Error reacting to message" });
  }
});

// DELETE /chat/message/:messageId - Unsend a message (only sender in participant chat)
chatRouter.delete("/chat/message/:messageId", auth, async (req, res) => {
  try {
    const loggedInUserId = req.user._id;
    const { messageId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: "Invalid messageId" });
    }

    const chat = await Chat.findOne({
      participants: loggedInUserId,
      "messages._id": messageId,
    });
    if (!chat) {
      return res.status(404).json({ message: "Chat not found" });
    }

    const msg = chat.messages.id(messageId);
    if (!msg) {
      return res.status(404).json({ message: "Message not found" });
    }

    if (msg.senderId.toString() !== loggedInUserId.toString()) {
      return res.status(403).json({ message: "You can only unsend your own messages" });
    }

    chat.messages.pull(messageId);
    await chat.save();

    res.status(200).json({ success: true, messageId });
  } catch (err) {
    res.status(500).json({ message: "Error deleting message" });
  }
});

// DELETE /chat/clear/:targetUserId - Clear all messages in conversation
chatRouter.delete("/chat/clear/:targetUserId", auth, async (req, res) => {
  try {
    const loggedInUserId = req.user._id;
    const { targetUserId } = req.params;

    if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ message: "Valid targetUserId is required" });
    }

    const isMatch = await verifyChatMatch(loggedInUserId, targetUserId);
    if (!isMatch) {
      return res.status(403).json({ message: "Only matched users can modify this conversation" });
    }

    const chat = await Chat.findOne({
      participants: { $all: [loggedInUserId, targetUserId] },
    });

    if (chat) {
      chat.messages = [];
      await chat.save();
    }

    res.status(200).json({ success: true, message: "Chat cleared successfully" });
  } catch (err) {
    res.status(500).json({ message: "Error clearing chat" });
  }
});

// POST /chat/theme - Update chat theme
chatRouter.post("/chat/theme", auth, async (req, res) => {
  try {
    const loggedInUserId = req.user._id;
    const { targetUserId, theme } = req.body;

    if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId) || typeof theme !== "string" || !ALLOWED_THEMES.has(theme)) {
      return res.status(400).json({ message: "Valid targetUserId and allowed theme are required" });
    }

    const isMatch = await verifyChatMatch(loggedInUserId, targetUserId);
    if (!isMatch) {
      return res.status(403).json({ message: "You can only customize chat themes with matched students" });
    }

    const isBlocked = await Block.findOne({
      $or: [
        { userId: loggedInUserId, blockedUserId: targetUserId },
        { userId: targetUserId, blockedUserId: loggedInUserId },
      ],
    });
    if (isBlocked) {
      return res.status(403).json({ message: "Cannot modify blocked conversation" });
    }

    let chat = await Chat.findOne({
      participants: { $all: [loggedInUserId, targetUserId] },
    });

    if (!chat) {
      chat = new Chat({
        participants: [loggedInUserId, targetUserId],
        messages: [],
        theme,
      });
    } else {
      chat.theme = theme;
    }

    await chat.save();
    res.status(200).json({ success: true, theme });
  } catch (err) {
    res.status(500).json({ message: "Error updating theme" });
  }
});

export default chatRouter;
