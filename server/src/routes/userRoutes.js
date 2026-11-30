import express from "express";
import mongoose from "mongoose";
import auth from "../middleware/auth.js";
import { reportLimiter } from "../middleware/rateLimiters.js";
import connectionModel from "../models/connectionModel.js";
import User from "../models/userModel.js";
import Block from "../models/blockModel.js";
import Report from "../models/reportModel.js";
import Chat from "../models/chatModel.js";
import { DAILY_SWIPE_LIMIT, checkAndResetDailySwipes } from "./connectionRoutes.js";

const userRouter = express.Router();

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// 0. Public Teaser Feed (Curated synthetic cards only — zero real student profile leakage)
userRouter.get("/user/teaser-feed", async (req, res) => {
  try {
    const activeStudentCount = await User.countDocuments({
      isBanned: { $ne: true },
      isPaused: { $ne: true },
    });

    const campusTeasers = [
      {
        _id: "teaser_1",
        firstName: "Aanchal",
        age: 20,
        gender: "female",
        branch: "Computer Engineering (CE)",
        year: "3rd Year",
        photoUrl: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80",
        bio: "Looking for someone to explain DSA and share Maggi at Canteen 🍜 | Culmyca dancer ✨",
        interest: ["Coding", "NescafeChai", "Dance", "HostelLife"],
        isCurated: true,
      },
      {
        _id: "teaser_2",
        firstName: "Rohan",
        age: 21,
        gender: "male",
        branch: "Mechanical Engineering (ME)",
        year: "4th Year",
        photoUrl: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=800&q=80",
        bio: "Final year Mech engineer surviving on 2 hours of sleep and Nescafe cutting chai ☕",
        interest: ["Gym", "LateNightRides", "RockMusic", "Badminton"],
        isCurated: true,
      },
      {
        _id: "teaser_3",
        firstName: "Priya",
        age: 19,
        gender: "female",
        branch: "Information Technology (IT)",
        year: "2nd Year",
        photoUrl: "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=800&q=80",
        bio: "Always down for spontaneous road trips outside campus gate & fest prep meetings 🎸",
        interest: ["Photography", "FestCoordinator", "Aesthetics", "Chai"],
        isCurated: true,
      },
      {
        _id: "teaser_4",
        firstName: "Aryan",
        age: 20,
        gender: "male",
        branch: "Electrical Engineering (EE)",
        year: "3rd Year",
        photoUrl: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=800&q=80",
        bio: "Will debug your circuit and make you laugh between back-to-back lectures ⚡",
        interest: ["Anime", "Guitar", "Gaming", "StreetFood"],
        isCurated: true,
      },
      {
        _id: "teaser_5",
        firstName: "Sneha",
        age: 21,
        gender: "female",
        branch: "Electronics & Comm (ECE)",
        year: "Final Year",
        photoUrl: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=800&q=80",
        bio: "Hostel terrace gossip > Any Netflix series 🌙 Book lover & coffee addict",
        interest: ["Books", "SunsetWalks", "Coffee", "Podcasts"],
        isCurated: true,
      },
    ];

    const stats = {
      totalSwiping: Math.max(52, activeStudentCount),
      departments: ["Computer Engineering", "Mechanical", "Electrical", "IT", "ECE"],
      campus: "JC Bose UST (YMCA), Faridabad",
      activeNow: Math.min(24, Math.max(4, Math.floor(activeStudentCount / 3))),
    };

    res.status(200).json({
      success: true,
      data: campusTeasers,
      stats,
    });
  } catch (err) {
    console.error("Error in teaser-feed:", err);
    res.status(500).json({ success: false, message: "Failed to load teaser feed" });
  }
});

// 1. Pending received connection requests
userRouter.get("/user/request/recieved", auth, async (req, res) => {
  try {
    const loggedinuser = req.user;

    // Find all blocks involving this user
    const blocks = await Block.find({
      $or: [{ userId: loggedinuser._id }, { blockedUserId: loggedinuser._id }],
    });
    const blockedIds = new Set(
      blocks.map((b) =>
        b.userId.toString() === loggedinuser._id.toString()
          ? b.blockedUserId.toString()
          : b.userId.toString()
      )
    );

    const connectionrequest = await connectionModel
      .find({
        touserid: loggedinuser._id,
        status: { $in: ["interested", "superlike"] },
      })
      .populate("fromuserid", [
        "firstName",
        "lastName",
        "photoUrl",
        "age",
        "gender",
        "branch",
        "year",
        "bio",
        "interest",
      ]);

    // Filter out any requests from blocked or banned users
    const filteredRequests = connectionrequest.filter(
      (r) => r.fromuserid && !r.fromuserid.isBanned && !blockedIds.has(r.fromuserid._id.toString())
    );

    res.status(200).json({
      data: filteredRequests,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load connection requests" });
  }
});

// 2. Active mutual matches (Connections)
userRouter.get("/user/connection", auth, async (req, res) => {
  try {
    const loggedinuser = req.user;

    // Find all blocked user IDs involving logged-in user
    const blocks = await Block.find({
      $or: [{ userId: loggedinuser._id }, { blockedUserId: loggedinuser._id }],
    });
    const myBlockedIds = new Set(
      blocks
        .filter((b) => b.userId.toString() === loggedinuser._id.toString())
        .map((b) => b.blockedUserId.toString())
    );
    const theirBlockedIds = new Set(
      blocks
        .filter((b) => b.blockedUserId.toString() === loggedinuser._id.toString())
        .map((b) => b.userId.toString())
    );

    const connections = await connectionModel
      .find({
        status: "accepted",
        $or: [
          { touserid: loggedinuser._id },
          { fromuserid: loggedinuser._id },
        ],
      })
      .populate("fromuserid", [
        "firstName",
        "lastName",
        "photoUrl",
        "age",
        "gender",
        "branch",
        "year",
        "bio",
        "interest",
        "isBanned",
      ])
      .populate("touserid", [
        "firstName",
        "lastName",
        "photoUrl",
        "age",
        "gender",
        "branch",
        "year",
        "bio",
        "interest",
        "isBanned",
      ]);

    // Fetch all active chats involving logged-in user to attach streak & last message safely
    let streakMap = new Map();
    let lastMessageMap = new Map();

    try {
      const chats = await Chat.find({ participants: loggedinuser._id })
        .select({
          participants: 1,
          streak: 1,
          lastMessageDate: 1,
          messages: { $slice: -1 },
        })
        .lean();

      chats.forEach((c) => {
        const otherId = c.participants.find(
          (p) => p.toString() !== loggedinuser._id.toString()
        );
        if (otherId) {
          const key = otherId.toString();
          streakMap.set(key, c.streak || 0);

          if (c.messages && c.messages.length > 0) {
            const lastMsg = c.messages[0];
            const senderStr = (
              typeof lastMsg.senderId === "object"
                ? lastMsg.senderId?._id
                : lastMsg.senderId
            )?.toString();

            const isFromMe = senderStr === loggedinuser._id.toString();

            lastMessageMap.set(key, {
              _id: lastMsg._id,
              text: lastMsg.text,
              messageType: lastMsg.messageType || "text",
              imageUrl: lastMsg.imageUrl || null,
              audioUrl: lastMsg.audioUrl || null,
              audioDuration: lastMsg.audioDuration || 0,
              isRead: Boolean(lastMsg.isRead),
              isFromMe,
              createdAt: lastMsg.createdAt,
            });
          }
        }
      });
    } catch (e) {
      console.error("Streak & lastMessage lookup error (handled):", e);
    }

    const data = connections
      .map((connection) => {
        if (!connection.fromuserid || !connection.touserid) return null;
        const target =
          connection.fromuserid._id.toString() === loggedinuser._id.toString()
            ? connection.touserid
            : connection.fromuserid;

        if (target.isBanned) return null;

        const targetObj = target.toObject ? target.toObject() : { ...target };
        delete targetObj.isBanned;
        targetObj.isBlockedByMe = myBlockedIds.has(target._id.toString());
        targetObj.isBlockedByThem = theirBlockedIds.has(target._id.toString());
        targetObj.streak = streakMap.get(target._id.toString()) || 0;
        targetObj.lastMessage = lastMessageMap.get(target._id.toString()) || null;
        return targetObj;
      })
      .filter(Boolean);

    // Sort matches: conversations with the most recent message appear first
    data.sort((a, b) => {
      const timeA = a.lastMessage?.createdAt ? new Date(a.lastMessage.createdAt).getTime() : 0;
      const timeB = b.lastMessage?.createdAt ? new Date(b.lastMessage.createdAt).getTime() : 0;
      return timeB - timeA;
    });

    res.status(200).json({
      data,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load connections" });
  }
});

// 3. The Tinder Feed with Discovery Filters & Block Exclusions
userRouter.get("/user/feed", auth, async (req, res) => {
  try {
    const loggedinuser = req.user;
    const { gender, branch, year, limit: rawLimit, excludeIds } = req.query;
    const limit = Math.min(40, Math.max(1, parseInt(rawLimit, 10) || 25));

    // A. Find all connection requests involving logged-in user
    const connections = await connectionModel
      .find({
        $or: [{ touserid: loggedinuser._id }, { fromuserid: loggedinuser._id }],
      })
      .select("fromuserid touserid");

    const hideusersfromfeed = new Set();
    connections.forEach((req) => {
      if (req.fromuserid) hideusersfromfeed.add(req.fromuserid.toString());
      if (req.touserid) hideusersfromfeed.add(req.touserid.toString());
    });

    // Exclude profiles already queued in the client's current deck batch
    if (typeof excludeIds === "string" && excludeIds.trim()) {
      excludeIds
        .split(",")
        .slice(0, 60)
        .forEach((id) => {
          const clean = id.trim();
          if (mongoose.Types.ObjectId.isValid(clean)) {
            hideusersfromfeed.add(clean);
          }
        });
    }

    // B. Find all blocks involving logged-in user
    const blocks = await Block.find({
      $or: [{ userId: loggedinuser._id }, { blockedUserId: loggedinuser._id }],
    });
    blocks.forEach((b) => {
      hideusersfromfeed.add(b.userId.toString());
      hideusersfromfeed.add(b.blockedUserId.toString());
    });

    // C. Always hide yourself
    hideusersfromfeed.add(loggedinuser._id.toString());

    // D. Build query filters (strictly exclude paused & banned accounts)
    const query = {
      _id: { $nin: Array.from(hideusersfromfeed) },
      isPaused: { $ne: true },
      isBanned: { $ne: true },
    };

    if (typeof gender === "string" && gender !== "all") {
      const cleanGender = gender.toLowerCase().trim();
      if (["male", "female", "others"].includes(cleanGender)) {
        query.gender = cleanGender;
      }
    }
    if (typeof branch === "string" && branch !== "all") {
      const cleanBranch = escapeRegex(branch.replace(/[()]/g, "").trim().split(" ")[0]);
      if (cleanBranch) {
        query.branch = { $regex: new RegExp(cleanBranch, "i") };
      }
    }
    if (typeof year === "string" && year !== "all") {
      const yearMatch = year.match(/\d+(?:st|nd|rd|th)?/i);
      if (yearMatch) {
        query.year = { $regex: new RegExp(escapeRegex(yearMatch[0]), "i") };
      } else {
        query.year = year.trim();
      }
    }

    const users = await User.find(query)
      .select([
        "firstName",
        "lastName",
        "photoUrl",
        "age",
        "gender",
        "branch",
        "year",
        "bio",
        "interest",
      ])
      .limit(limit + 1)
      .lean();

    const hasMore = users.length > limit;
    const batchUsers = users.slice(0, limit);

    // Fisher-Yates (Knuth) Shuffle algorithm for fair, randomized campus discovery
    const shuffledUsers = [...batchUsers];
    for (let i = shuffledUsers.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffledUsers[i], shuffledUsers[j]] = [shuffledUsers[j], shuffledUsers[i]];
    }

    // Smart Campus Sorting: Profiles with bio/photo appear first (shuffled), followed by basic profiles
    const completeProfiles = [];
    const basicProfiles = [];

    shuffledUsers.forEach((u) => {
      const hasBio = Boolean(u.bio && u.bio.trim().length > 0);
      const hasPhoto = Boolean(u.photoUrl && typeof u.photoUrl === "string" && u.photoUrl.trim().length > 0);
      if (hasBio || hasPhoto) {
        completeProfiles.push(u);
      } else {
        basicProfiles.push(u);
      }
    });

    const finalFeed = [...completeProfiles, ...basicProfiles];

    await checkAndResetDailySwipes(loggedinuser);
    const remainingSwipes = Math.max(0, DAILY_SWIPE_LIMIT - (loggedinuser.dailySwipesCount || 0));

    res.json({
      data: finalFeed,
      hasMore,
      quota: {
        dailyLimit: DAILY_SWIPE_LIMIT,
        remainingSwipes,
        swipesUsed: loggedinuser.dailySwipesCount || 0,
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load discover feed" });
  }
});

// 4. Block a User (Safety Feature)
userRouter.post(["/user/block/:targetUserId", "/user/block"], auth, async (req, res) => {
  try {
    const loggedinuser = req.user;
    const targetUserId = req.params.targetUserId || req.body.targetUserId;

    if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ message: "Valid targetUserId is required" });
    }

    if (loggedinuser._id.toString() === targetUserId.toString()) {
      return res.status(400).json({ message: "You cannot block yourself" });
    }

    // Check target exists
    const target = await User.findById(targetUserId).select("firstName");
    if (!target) {
      return res.status(404).json({ message: "User not found" });
    }

    // Save block in DB
    await Block.findOneAndUpdate(
      { userId: loggedinuser._id, blockedUserId: targetUserId },
      { userId: loggedinuser._id, blockedUserId: targetUserId },
      { upsert: true, new: true }
    );

    res.status(200).json({
      success: true,
      message: `${target.firstName} has been blocked.`,
      targetUserId,
    });
  } catch (err) {
    res.status(500).json({ message: "Error blocking user" });
  }
});

// 5. Unblock a User
userRouter.post(["/user/unblock/:targetUserId", "/user/unblock"], auth, async (req, res) => {
  try {
    const loggedinuser = req.user;
    const targetUserId = req.params.targetUserId || req.body.targetUserId;

    if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ message: "Valid targetUserId is required" });
    }

    await Block.findOneAndDelete({
      userId: loggedinuser._id,
      blockedUserId: targetUserId,
    });

    res.status(200).json({
      success: true,
      message: "User unblocked successfully.",
      targetUserId,
    });
  } catch (err) {
    res.status(500).json({ message: "Error unblocking user" });
  }
});

// 6. Report a User (Moderation Feature)
const REPORT_REASON_ALIASES = {
  "Fake Profile": "Fake Profile / Impersonation",
  Spam: "Spam / Scams",
};

userRouter.post("/user/report/:targetUserId", auth, reportLimiter, async (req, res) => {
  try {
    const loggedinuser = req.user;
    const { targetUserId } = req.params;
    const { reason, details } = req.body;

    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ message: "Invalid targetUserId" });
    }

    if (!reason || typeof reason !== "string") {
      return res.status(400).json({ message: "Please select a reason for reporting" });
    }

    if (loggedinuser._id.toString() === targetUserId) {
      return res.status(400).json({ message: "You cannot report yourself" });
    }

    const targetExists = await User.exists({ _id: targetUserId });
    if (!targetExists) {
      return res.status(404).json({ message: "Reported user does not exist" });
    }

    const normalizedReason = REPORT_REASON_ALIASES[reason.trim()] || reason.trim();

    const report = new Report({
      reporterId: loggedinuser._id,
      reportedUserId: targetUserId,
      reason: normalizedReason,
      details: typeof details === "string" ? details.trim().slice(0, 500) : "",
    });

    await report.save();

    res.status(201).json({
      message: "Report submitted successfully. Our safety team will review it.",
    });
  } catch (err) {
    res.status(400).json({ message: err.message || "Error reporting user" });
  }
});

export default userRouter;
