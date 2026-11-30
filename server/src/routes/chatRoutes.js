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

    // Atomically mark unread messages from targetUser as read without loading the entire chat
    const readResult = await Chat.updateOne(
      { participants: { $all: [loggedInUserId, targetUserId] } },
      { $set: { "messages.$[elem].isRead": true } },
      {
        arrayFilters: [
          {
            "elem.senderId": new mongoose.Types.ObjectId(targetUserId),
            "elem.isRead": { $ne: true },
          },
        ],
      }
    );

    if (readResult.modifiedCount > 0) {
      const roomId = [loggedInUserId.toString(), targetUserId.toString()].sort().join("_");
      const io = req.app.get("io");
      if (io) {
        io.to(roomId).emit("messagesMarkedRead", { readerId: loggedInUserId.toString() });
      }
    }

    // Fetch latest bounded slice of chat history cleanly
    const chat = await Chat.findOne(
      { participants: { $all: [loggedInUserId, targetUserId] } },
      { theme: 1, streak: 1, participants: 1, messages: { $slice: -200 } }
    ).populate({
      path: "messages.senderId",
      select: "firstName lastName photoUrl",
    });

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

// POST /chat/react - React to a message atomically (only participants may react)
chatRouter.post("/chat/react", auth, async (req, res) => {
  try {
    const loggedInUserId = req.user._id;
    const loggedInUserIdStr = loggedInUserId.toString();
    const { messageId, emoji } = req.body;

    if (!messageId || !mongoose.Types.ObjectId.isValid(messageId) || typeof emoji !== "string" || !emoji.trim() || emoji.length > 16) {
      return res.status(400).json({ message: "Valid messageId and emoji are required" });
    }

    const msgObjId = new mongoose.Types.ObjectId(messageId);
    const chat = await Chat.findOne({
      participants: loggedInUserId,
      "messages._id": msgObjId,
    })
      .select({ participants: 1, messages: { $elemMatch: { _id: msgObjId } } })
      .lean();

    if (!chat || !chat.messages?.length) {
      return res.status(404).json({ message: "Chat or message not found" });
    }

    const currentReactions = Array.isArray(chat.messages[0].reactions)
      ? chat.messages[0].reactions.map((r) => ({ ...r }))
      : [];

    const cleanEmoji = emoji.trim();
    const existingIndex = currentReactions.findIndex(
      (r) => r.userId?.toString() === loggedInUserIdStr
    );

    if (existingIndex > -1) {
      if (currentReactions[existingIndex].emoji === cleanEmoji) {
        currentReactions.splice(existingIndex, 1);
      } else {
        currentReactions[existingIndex].emoji = cleanEmoji;
      }
    } else {
      currentReactions.push({ userId: loggedInUserId, emoji: cleanEmoji });
    }

    await Chat.updateOne(
      { _id: chat._id, "messages._id": msgObjId },
      { $set: { "messages.$.reactions": currentReactions } }
    );

    res.status(200).json({ success: true, reactions: currentReactions, messageId });
  } catch (err) {
    res.status(500).json({ message: "Error reacting to message" });
  }
});

// DELETE /chat/message/:messageId - Atomically unsend a message (only sender in participant chat)
chatRouter.delete("/chat/message/:messageId", auth, async (req, res) => {
  try {
    const loggedInUserId = req.user._id;
    const { messageId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: "Invalid messageId" });
    }

    const msgObjId = new mongoose.Types.ObjectId(messageId);
    const chat = await Chat.findOne({
      participants: loggedInUserId,
      "messages._id": msgObjId,
    })
      .select({ messages: { $elemMatch: { _id: msgObjId } } })
      .lean();

    if (!chat || !chat.messages?.length) {
      return res.status(404).json({ message: "Chat or message not found" });
    }

    if (chat.messages[0].senderId?.toString() !== loggedInUserId.toString()) {
      return res.status(403).json({ message: "You can only unsend your own messages" });
    }

    await Chat.updateOne(
      { _id: chat._id },
      { $pull: { messages: { _id: msgObjId, senderId: loggedInUserId } } }
    );

    res.status(200).json({ success: true, messageId });
  } catch (err) {
    res.status(500).json({ message: "Error deleting message" });
  }
});

// DELETE /chat/clear/:targetUserId - Clear all messages in conversation atomically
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

    await Chat.updateOne(
      { participants: { $all: [loggedInUserId, targetUserId] } },
      { $set: { messages: [] } }
    );

    res.status(200).json({ success: true, message: "Chat cleared successfully" });
  } catch (err) {
    res.status(500).json({ message: "Error clearing chat" });
  }
});

// POST /chat/theme - Update chat theme atomically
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

    const sortedParticipants = [loggedInUserId.toString(), targetUserId.toString()].sort();
    await Chat.findOneAndUpdate(
      { participants: { $all: [loggedInUserId, targetUserId] } },
      {
        $setOnInsert: { participants: sortedParticipants, messages: [] },
        $set: { theme },
      },
      { upsert: true, new: true }
    );

    res.status(200).json({ success: true, theme });
  } catch (err) {
    res.status(500).json({ message: "Error updating theme" });
  }
});

export default chatRouter;
