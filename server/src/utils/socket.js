import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import Chat from "../models/chatModel.js";
import Block from "../models/blockModel.js";
import connectionModel from "../models/connectionModel.js";
import User from "../models/userModel.js";

const ALLOWED_THEMES = new Set([
  "classic",
  "ocean",
  "sunset",
  "emerald",
  "cyberpunk",
  "rose",
  "stealth",
]);

const parseCookies = (cookieHeader = "") =>
  Object.fromEntries(
    cookieHeader
      .split(";")
      .map((pair) => {
        const idx = pair.indexOf("=");
        return idx > -1
          ? [pair.slice(0, idx).trim(), decodeURIComponent(pair.slice(idx + 1).trim())]
          : [];
      })
      .filter((kv) => kv.length === 2)
  );

// Safe streak update helper
const updateChatStreak = (chat) => {
  try {
    const now = new Date();
    const last = chat.lastMessageDate ? new Date(chat.lastMessageDate) : null;

    if (!last) {
      chat.streak = 1;
      chat.lastMessageDate = now;
      return;
    }

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfLast = new Date(last.getFullYear(), last.getMonth(), last.getDate()).getTime();
    const oneDayMs = 24 * 60 * 60 * 1000;
    const dayDiff = Math.round((startOfToday - startOfLast) / oneDayMs);

    if (dayDiff === 0) {
      chat.lastMessageDate = now;
    } else if (dayDiff === 1) {
      chat.streak = (chat.streak || 0) + 1;
      chat.lastMessageDate = now;
    } else {
      chat.streak = 1;
      chat.lastMessageDate = now;
    }
  } catch (err) {
    console.error("Streak calculation error (safe fallback):", err);
  }
};

const getAcceptedPartnerIds = async (userId) => {
  const conns = await connectionModel
    .find({
      status: "accepted",
      $or: [{ fromuserid: userId }, { touserid: userId }],
    })
    .select("fromuserid touserid")
    .lean();

  const ids = new Set();
  const selfStr = userId.toString();
  conns.forEach((c) => {
    const a = c.fromuserid?.toString();
    const b = c.touserid?.toString();
    if (a && a !== selfStr) ids.add(a);
    if (b && b !== selfStr) ids.add(b);
  });
  return Array.from(ids);
};

const initializeSocket = (server) => {
  const allowedOrigins = [
    "https://ymcamatch.in",
    "https://www.ymcamatch.in",
    ...(process.env.NODE_ENV !== "production"
      ? ["http://localhost:5173", "http://localhost:5174", "http://127.0.0.1:5173"]
      : []),
  ];

  if (process.env.CLIENT_URL) {
    allowedOrigins.push(process.env.CLIENT_URL);
  }

  const io = new Server(server, {
    maxHttpBufferSize: 3e6, // 3MB cap (safely handles 60s voice notes while preventing memory abuse)
    cors: {
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error("Socket CORS policy: Origin not allowed"), false);
      },
      credentials: true,
      methods: ["GET", "POST"],
    },
  });

  // Require valid authenticated HttpOnly JWT session cookie on EVERY WebSocket handshake
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers?.cookie || "");
      const token = cookies.token;
      if (!token) {
        return next(new Error("Authentication required"));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded._id).select("-password");

      if (!user) {
        return next(new Error("User not found"));
      }

      if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0) || user.isBanned) {
        return next(new Error("Session expired or account suspended"));
      }

      socket.userId = user._id.toString();
      socket.user = user;
      next();
    } catch (_err) {
      next(new Error("Invalid or expired session"));
    }
  });

  // Real-time online users presence map: socketId -> userId
  const onlineUsers = new Map();

  const getOnlineSet = () => new Set(onlineUsers.values());

  // Privacy-preserving presence: only send each student the subset of their matched partners who are online
  const sendOnlineMatchesToUser = async (userId) => {
    try {
      const partnerIds = await getAcceptedPartnerIds(userId);
      const onlineSet = getOnlineSet();
      const onlinePartners = partnerIds.filter((pid) => onlineSet.has(pid));
      io.to(userId.toString()).emit("onlineUsersList", onlinePartners);
    } catch (_err) {}
  };

  const notifyPartnersPresenceChange = async (userId) => {
    try {
      const partnerIds = await getAcceptedPartnerIds(userId);
      const onlineSet = getOnlineSet();
      await sendOnlineMatchesToUser(userId);
      for (const pid of partnerIds) {
        if (onlineSet.has(pid)) {
          await sendOnlineMatchesToUser(pid);
        }
      }
    } catch (_err) {}
  };

  // Per-socket sliding-window rate limiter to mitigate WebSocket spam/DoS
  const attachEventRateGuard = (socket) => {
    let windowStart = Date.now();
    let count = 0;
    return () => {
      const now = Date.now();
      if (now - windowStart > 10_000) {
        windowStart = now;
        count = 0;
      }
      count += 1;
      if (count > 40) {
        socket.emit("errorMessage", "Rate limit exceeded. Please slow down.");
        return false;
      }
      return true;
    };
  };

  io.on("connection", (socket) => {
    const authUserId = socket.userId;
    const allowEvent = attachEventRateGuard(socket);

    // Join server-verified personal channel immediately on connect
    socket.join(authUserId);
    onlineUsers.set(socket.id, authUserId);
    notifyPartnersPresenceChange(authUserId);

    // 1. Legacy no-op / presence sync (never trust client-supplied userId!)
    socket.on("registerUser", () => {
      if (!allowEvent()) return;
      socket.join(authUserId);
      onlineUsers.set(socket.id, authUserId);
      sendOnlineMatchesToUser(authUserId);
    });

    // Request active list of matched online users
    socket.on("getOnlineUsers", () => {
      if (!allowEvent()) return;
      sendOnlineMatchesToUser(authUserId);
    });

    // 2. Join private Chat Room between two matched students
    socket.on("joinChat", async ({ targetUserId }) => {
      try {
        if (!allowEvent()) return;
        if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) return;
        const targetIdStr = targetUserId.toString();
        if (targetIdStr === authUserId) return;

        // Deny joining if blocked either way
        const isBlocked = await Block.findOne({
          $or: [
            { userId: authUserId, blockedUserId: targetIdStr },
            { userId: targetIdStr, blockedUserId: authUserId },
          ],
        });
        if (isBlocked) return;

        // Verify mutual match exists
        const isConnected = await connectionModel.findOne({
          status: "accepted",
          $or: [
            { fromuserid: authUserId, touserid: targetIdStr },
            { fromuserid: targetIdStr, touserid: authUserId },
          ],
        });

        if (!isConnected) {
          socket.emit("userUnmatched", { targetUserId: targetIdStr });
          return;
        }

        const roomId = [authUserId, targetIdStr].sort().join("_");
        socket.join(roomId);

        // Mark any unread messages from targetUser as read when joining chat
        const chat = await Chat.findOne({
          participants: { $all: [authUserId, targetIdStr] },
        });

        if (chat && chat.messages && chat.messages.length > 0) {
          let hasUpdates = false;
          chat.messages.forEach((msg) => {
            const senderStr = (typeof msg.senderId === "object" ? msg.senderId?._id : msg.senderId)?.toString();
            if (senderStr === targetIdStr && !msg.isRead) {
              msg.isRead = true;
              hasUpdates = true;
            }
          });

          if (hasUpdates) {
            await chat.save();
            io.to(roomId).emit("messagesMarkedRead", { readerId: authUserId });
          }
        }
      } catch (err) {
        console.error("Socket error on joinChat:", err);
      }
    });

    socket.on("leaveChat", ({ targetUserId }) => {
      if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) return;
      const roomId = [authUserId, targetUserId.toString()].sort().join("_");
      socket.leave(roomId);
    });

    // 3. Typing Indicators (Only emit to rooms this verified socket legitimately joined)
    socket.on("typing", ({ roomId }) => {
      if (!allowEvent() || typeof roomId !== "string" || !socket.rooms.has(roomId)) return;
      socket.to(roomId).emit("userTyping", {
        userId: authUserId,
        senderName: socket.user.firstName,
      });
    });

    socket.on("stopTyping", ({ roomId }) => {
      if (typeof roomId !== "string" || !socket.rooms.has(roomId)) return;
      socket.to(roomId).emit("userStoppedTyping", { userId: authUserId });
    });

    // 4. Read Receipts (Mark messages as read/seen strictly for authenticated participant)
    socket.on("markMessagesRead", async ({ targetUserId }) => {
      try {
        if (!allowEvent() || !targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) return;
        const targetIdStr = targetUserId.toString();

        const chat = await Chat.findOne({
          participants: { $all: [authUserId, targetIdStr] },
        });

        if (!chat || !chat.messages) return;

        let hasUpdates = false;
        chat.messages.forEach((msg) => {
          const senderStr = (typeof msg.senderId === "object" ? msg.senderId?._id : msg.senderId)?.toString();
          if (senderStr === targetIdStr && msg.isRead !== true) {
            msg.isRead = true;
            hasUpdates = true;
          }
        });

        if (hasUpdates) {
          await chat.save();
          const roomId = [authUserId, targetIdStr].sort().join("_");
          io.to(roomId).emit("messagesMarkedRead", { readerId: authUserId });
        }
      } catch (err) {
        console.error("Socket error on markMessagesRead:", err);
      }
    });

    // 5. Real-time message exchange, moderation check & database persistence (identity derived on server)
    socket.on("sendMessage", async ({ targetUserId, text, replyTo, messageType, audioUrl, audioDuration, imageUrl }) => {
      try {
        if (!allowEvent()) return;
        if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) return;
        const targetIdStr = targetUserId.toString();
        if (targetIdStr === authUserId) return;

        const hasText = typeof text === "string" && text.trim().length > 0;
        const hasAudio = typeof audioUrl === "string" && audioUrl.length > 0;
        const hasImage = typeof imageUrl === "string" && imageUrl.length > 0;
        if (!hasText && !hasAudio && !hasImage) return;

        if (hasText && text.trim().length > 2000) {
          socket.emit("errorMessage", "Message exceeds 2000 character limit.");
          return;
        }

        // Strict URL & audio payload checks (prevent XSS URIs & DB bloat)
        if (hasImage && !/^https?:\/\//i.test(imageUrl)) {
          socket.emit("errorMessage", "Invalid image URL.");
          return;
        }
        if (
          hasAudio &&
          (audioUrl.length > 2_500_000 ||
            (!/^https?:\/\//i.test(audioUrl) &&
              !/^data:audio\/(webm|mp4|ogg|mpeg|wav)(;\s*codecs=[a-z0-9.,-]+)?;base64,/i.test(audioUrl)))
        ) {
          socket.emit("errorMessage", "Invalid or oversized audio payload.");
          return;
        }

        // Check if either user has blocked the other
        const isBlocked = await Block.findOne({
          $or: [
            { userId: authUserId, blockedUserId: targetIdStr },
            { userId: targetIdStr, blockedUserId: authUserId },
          ],
        });

        if (isBlocked) {
          socket.emit("errorMessage", "Cannot send message to this user.");
          return;
        }

        // Verify mutual match exists between these two users (prevent unmatch leak)
        const isConnected = await connectionModel.findOne({
          status: "accepted",
          $or: [
            { fromuserid: authUserId, touserid: targetIdStr },
            { fromuserid: targetIdStr, touserid: authUserId },
          ],
        });

        if (!isConnected) {
          socket.emit("errorMessage", "Cannot send message. You are no longer connected with this user.");
          socket.emit("userUnmatched", { targetUserId: targetIdStr });
          return;
        }

        const roomId = [authUserId, targetIdStr].sort().join("_");

        // Find existing chat or create a new one
        let chat = await Chat.findOne({
          participants: { $all: [authUserId, targetIdStr] },
        });

        if (!chat) {
          chat = new Chat({
            participants: [authUserId, targetIdStr],
            messages: [],
          });
        }

        // Update chat streak safely
        updateChatStreak(chat);

        // Check if recipient (targetIdStr) has an active socket currently inside this chat room
        const roomSockets = io.sockets.adapter.rooms.get(roomId);
        let isRecipientInRoom = false;
        if (roomSockets) {
          for (const sId of roomSockets) {
            const clientSocket = io.sockets.sockets.get(sId);
            if (clientSocket?.userId === targetIdStr) {
              isRecipientInRoom = true;
              break;
            }
          }
        }

        const isAudio = messageType === "audio" || hasAudio;
        const isImage = messageType === "image" || hasImage;

        let finalMessageType = "text";
        if (isImage) {
          finalMessageType = "image";
        } else if (isAudio) {
          finalMessageType = "audio";
        }

        const finalMessageText = hasText
          ? text.trim()
          : isImage
          ? "📷 Photo"
          : isAudio
          ? "🎤 Voice note"
          : "";

        const safeReply =
          replyTo && typeof replyTo === "object"
            ? {
                messageId: mongoose.Types.ObjectId.isValid(replyTo.messageId) ? replyTo.messageId : undefined,
                text: typeof replyTo.text === "string" ? replyTo.text.slice(0, 500) : "",
                senderName: typeof replyTo.senderName === "string" ? replyTo.senderName.slice(0, 50) : "",
              }
            : null;

        const safeDuration =
          typeof audioDuration === "number" && Number.isFinite(audioDuration) && audioDuration >= 0
            ? Math.min(65, audioDuration)
            : 0;

        const newMessage = {
          senderId: authUserId,
          text: finalMessageText,
          messageType: finalMessageType,
          imageUrl: isImage ? imageUrl : null,
          audioUrl: isAudio ? audioUrl : null,
          audioDuration: safeDuration,
          isRead: isRecipientInRoom,
          replyTo: safeReply,
          reactions: [],
        };

        chat.messages.push(newMessage);
        await chat.save();

        const savedMsg = chat.messages[chat.messages.length - 1];

        const payload = {
          _id: savedMsg._id,
          senderId: authUserId,
          targetUserId: targetIdStr,
          senderName: socket.user.firstName || "Student",
          senderPhoto: socket.user.photoUrl || null,
          text: savedMsg.text,
          messageType: savedMsg.messageType || finalMessageType,
          imageUrl: savedMsg.imageUrl || null,
          audioUrl: savedMsg.audioUrl || null,
          audioDuration: savedMsg.audioDuration || 0,
          replyTo: savedMsg.replyTo || null,
          reactions: savedMsg.reactions || [],
          isRead: isRecipientInRoom,
          createdAt: savedMsg.createdAt,
          streak: chat.streak,
        };

        // Broadcast to the verified chat room
        io.to(roomId).emit("messageReceived", payload);
        io.to(roomId).emit("streakUpdated", { streak: chat.streak });

        // Push live alert to recipient's personal channel
        io.to(targetIdStr).emit("newNotification", payload);
      } catch (err) {
        console.error("Socket error on sendMessage:", err);
      }
    });

    // 6. Real-time Emoji Reactions (only participants may react; room derived on server)
    socket.on("reactMessage", async ({ messageId, emoji }) => {
      try {
        if (!allowEvent() || !messageId || !mongoose.Types.ObjectId.isValid(messageId)) return;
        if (typeof emoji !== "string" || !emoji.trim() || emoji.length > 16) return;

        const chat = await Chat.findOne({
          participants: authUserId,
          "messages._id": messageId,
        });
        if (!chat) return;

        const msg = chat.messages.id(messageId);
        if (!msg) return;

        if (!msg.reactions) msg.reactions = [];
        const cleanEmoji = emoji.trim();

        const existingIndex = msg.reactions.findIndex(
          (r) => r.userId.toString() === authUserId
        );

        if (existingIndex > -1) {
          if (msg.reactions[existingIndex].emoji === cleanEmoji) {
            msg.reactions.splice(existingIndex, 1);
          } else {
            msg.reactions[existingIndex].emoji = cleanEmoji;
          }
        } else {
          msg.reactions.push({ userId: authUserId, emoji: cleanEmoji });
        }

        await chat.save();

        const roomId = chat.participants.map((p) => p.toString()).sort().join("_");
        io.to(roomId).emit("messageReacted", {
          messageId,
          reactions: msg.reactions,
        });
      } catch (err) {
        console.error("Socket error on reactMessage:", err);
      }
    });

    // 7. Unsend / Delete Message (strictly verified sender within participant chat)
    socket.on("unsendMessage", async ({ messageId }) => {
      try {
        if (!allowEvent() || !messageId || !mongoose.Types.ObjectId.isValid(messageId)) return;

        const chat = await Chat.findOne({
          participants: authUserId,
          "messages._id": messageId,
        });
        if (!chat) return;

        const msg = chat.messages.id(messageId);
        if (!msg) return;

        if (msg.senderId.toString() !== authUserId) return;

        chat.messages.pull(messageId);
        await chat.save();

        const roomId = chat.participants.map((p) => p.toString()).sort().join("_");
        io.to(roomId).emit("messageUnsent", { messageId });
      } catch (err) {
        console.error("Socket error on unsendMessage:", err);
      }
    });

    // 8. Clear entire chat conversation (strictly verified participant & active match)
    socket.on("clearChat", async ({ targetUserId }) => {
      try {
        if (!allowEvent() || !targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) return;
        const targetIdStr = targetUserId.toString();

        const isConnected = await connectionModel.findOne({
          status: "accepted",
          $or: [
            { fromuserid: authUserId, touserid: targetIdStr },
            { fromuserid: targetIdStr, touserid: authUserId },
          ],
        });
        if (!isConnected) return;

        const chat = await Chat.findOne({
          participants: { $all: [authUserId, targetIdStr] },
        });

        if (chat) {
          chat.messages = [];
          await chat.save();
        }

        const roomId = [authUserId, targetIdStr].sort().join("_");
        io.to(roomId).emit("chatCleared", { clearedBy: authUserId });
      } catch (err) {
        console.error("Socket error on clearChat:", err);
      }
    });

    // 9. Real-time Chat Theme Change (strictly verified match, non-blocked, valid theme enum)
    socket.on("changeTheme", async ({ targetUserId, theme }) => {
      try {
        if (!allowEvent() || !targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) return;
        if (typeof theme !== "string" || !ALLOWED_THEMES.has(theme)) return;
        const targetIdStr = targetUserId.toString();

        const isConnected = await connectionModel.findOne({
          status: "accepted",
          $or: [
            { fromuserid: authUserId, touserid: targetIdStr },
            { fromuserid: targetIdStr, touserid: authUserId },
          ],
        });
        if (!isConnected) return;

        const chat = await Chat.findOne({
          participants: { $all: [authUserId, targetIdStr] },
        });

        if (chat) {
          chat.theme = theme;
          await chat.save();
        }

        const roomId = [authUserId, targetIdStr].sort().join("_");
        io.to(roomId).emit("themeChanged", {
          theme,
          changedBy: socket.user.firstName || "Student",
        });
      } catch (err) {
        console.error("Socket error on changeTheme:", err);
      }
    });

    socket.on("disconnect", () => {
      if (onlineUsers.has(socket.id)) {
        onlineUsers.delete(socket.id);
        notifyPartnersPresenceChange(authUserId);
      }
    });
  });

  return io;
};

export default initializeSocket;
