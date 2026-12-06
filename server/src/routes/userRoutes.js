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

    const [connectionrequest, lockedConnections] = await Promise.all([
      connectionModel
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
        ]),
      connectionModel
        .find({
          status: { $in: ["accepted", "rejected"] },
          $or: [{ fromuserid: loggedinuser._id }, { touserid: loggedinuser._id }],
        })
        .select("fromuserid touserid")
        .lean(),
    ]);

    const lockedPartnerIds = new Set();
    const myIdReqStr = loggedinuser._id.toString();
    lockedConnections.forEach((c) => {
      const f = c.fromuserid?.toString();
      const t = c.touserid?.toString();
      if (f && f !== myIdReqStr) lockedPartnerIds.add(f);
      if (t && t !== myIdReqStr) lockedPartnerIds.add(t);
    });

    // Filter out any requests from blocked, banned, or already accepted/rejected users
    const filteredRequests = connectionrequest.filter((r) => {
      const senderId = r.fromuserid?._id?.toString();
      return (
        r.fromuserid &&
        !r.fromuserid.isBanned &&
        !blockedIds.has(senderId) &&
        !lockedPartnerIds.has(senderId)
      );
    });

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

    const seenPartnerIds = new Set();
    const data = connections
      .map((connection) => {
        if (!connection.fromuserid || !connection.touserid) return null;
        const target =
          connection.fromuserid._id.toString() === loggedinuser._id.toString()
            ? connection.touserid
            : connection.fromuserid;

        if (target.isBanned) return null;
        const targetIdStr = target._id.toString();
        if (seenPartnerIds.has(targetIdStr)) return null;
        seenPartnerIds.add(targetIdStr);

        const targetObj = target.toObject ? target.toObject() : { ...target };
        delete targetObj.isBanned;
        targetObj.isBlockedByMe = myBlockedIds.has(targetIdStr);
        targetObj.isBlockedByThem = theirBlockedIds.has(targetIdStr);
        targetObj.streak = streakMap.get(targetIdStr) || 0;
        targetObj.lastMessage = lastMessageMap.get(targetIdStr) || null;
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

const PASS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7-day cooldown before passed profiles become eligible to backfill

// 3. Smart Discover Feed: Unseen-First Sampling, Directional Pass Cooldown, Reverse-Like Boost & Affinity Ranking
userRouter.get("/user/feed", auth, async (req, res) => {
  try {
    const loggedinuser = req.user;
    const myIdStr = loggedinuser._id.toString();
    const { gender, branch, year, limit: rawLimit, excludeIds } = req.query;
    const limit = Math.min(40, Math.max(1, parseInt(rawLimit, 10) || 25));

    // A. Fetch connections, blocks, and refresh IST swipe quota in parallel
    const [connections, blocks] = await Promise.all([
      connectionModel
        .find({
          $or: [{ touserid: loggedinuser._id }, { fromuserid: loggedinuser._id }],
        })
        .select("fromuserid touserid status updatedAt")
        .lean(),
      Block.find({
        $or: [{ userId: loggedinuser._id }, { blockedUserId: loggedinuser._id }],
      })
        .select("userId blockedUserId")
        .lean(),
      checkAndResetDailySwipes(loggedinuser),
    ]);

    const permanentHideIds = new Set([myIdStr]);
    blocks.forEach((b) => {
      if (b.userId) permanentHideIds.add(b.userId.toString());
      if (b.blockedUserId) permanentHideIds.add(b.blockedUserId.toString());
    });

    const allMyIgnoredIds = new Set();
    const recentPassIds = new Set();
    const expiredPassIds = new Set();
    const admirerPriorityMap = new Map(); // Incoming interested/superlike stays visible + prioritized
    const nowMs = Date.now();

    connections.forEach((conn) => {
      const fromId = conn.fromuserid?.toString();
      const toId = conn.touserid?.toString();
      if (!fromId || !toId) return;

      if (conn.status === "accepted" || conn.status === "rejected") {
        permanentHideIds.add(fromId);
        permanentHideIds.add(toId);
        return;
      }

      if (fromId === myIdStr) {
        if (conn.status === "interested" || conn.status === "superlike") {
          permanentHideIds.add(toId);
        } else if (conn.status === "ignored") {
          allMyIgnoredIds.add(toId);
          const passedAtMs = conn.updatedAt ? new Date(conn.updatedAt).getTime() : 0;
          if (nowMs - passedAtMs < PASS_COOLDOWN_MS) {
            recentPassIds.add(toId);
          } else {
            expiredPassIds.add(toId);
          }
        }
      } else if (toId === myIdStr) {
        if (conn.status === "interested" || conn.status === "superlike") {
          admirerPriorityMap.set(fromId, conn.status);
        }
        // Incoming "ignored" is directional: only hides from the passer's feed, never locks out the other student
      }
    });

    // Exclude profiles already queued in the client's current deck batch
    const clientExcludedIds = new Set();
    if (typeof excludeIds === "string" && excludeIds.trim()) {
      excludeIds
        .split(",")
        .slice(0, 60)
        .forEach((id) => {
          const clean = id.trim();
          if (mongoose.Types.ObjectId.isValid(clean)) {
            clientExcludedIds.add(clean);
          }
        });
    }

    let recoverablePassCount = 0;
    recentPassIds.forEach((id) => {
      if (!permanentHideIds.has(id)) {
        recoverablePassCount += 1;
      }
    });

    const unseenExcludedIds = new Set([
      ...permanentHideIds,
      ...allMyIgnoredIds,
      ...clientExcludedIds,
    ]);
    const unseenExcludedObjectIds = Array.from(unseenExcludedIds)
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    // B. Build reusable attribute filters (strictly exclude paused & banned accounts)
    const baseFilterQuery = {
      isPaused: { $ne: true },
      isBanned: { $ne: true },
    };

    if (typeof gender === "string" && gender !== "all") {
      const cleanGender = gender.toLowerCase().trim();
      if (["male", "female", "others"].includes(cleanGender)) {
        baseFilterQuery.gender = cleanGender;
      }
    }
    if (typeof branch === "string" && branch !== "all" && branch.trim()) {
      const baseBranch = branch.split("(")[0].trim();
      const cleanBranch = escapeRegex(baseBranch || branch.trim());
      if (cleanBranch) {
        baseFilterQuery.branch = { $regex: new RegExp(cleanBranch, "i") };
      }
    }
    if (typeof year === "string" && year !== "all" && year.trim()) {
      const yearMatch = year.match(/\d+(?:st|nd|rd|th)?/i);
      if (yearMatch) {
        baseFilterQuery.year = { $regex: new RegExp(escapeRegex(yearMatch[0]), "i") };
      } else {
        baseFilterQuery.year = { $regex: new RegExp(escapeRegex(year.trim()), "i") };
      }
    }

    const unseenQuery = {
      ...baseFilterQuery,
      _id: { $nin: unseenExcludedObjectIds },
    };

    const projectionFields = {
      firstName: 1,
      lastName: 1,
      photoUrl: 1,
      age: 1,
      gender: 1,
      branch: 1,
      year: 1,
      bio: 1,
      interest: 1,
      createdAt: 1,
    };

    // C. Sample truly unseen students first (prevents old 2,200+ passes from crowding unseen profiles)
    const sampleSize = Math.min(150, Math.max(limit * 3, 60));
    const [totalUnseen, sampledUnseen] = await Promise.all([
      User.countDocuments(unseenQuery),
      User.aggregate([
        { $match: unseenQuery },
        { $sample: { size: sampleSize } },
        { $project: projectionFields },
      ]),
    ]);

    // Eligible expired (>7d) passes are only used to backfill once unseen students < limit
    const eligibleExpiredIds = Array.from(expiredPassIds).filter(
      (id) => !permanentHideIds.has(id) && !clientExcludedIds.has(id) && mongoose.Types.ObjectId.isValid(id)
    );

    let sampledExpired = [];
    let totalExpiredMatching = 0;
    if (eligibleExpiredIds.length > 0) {
      const expiredQuery = {
        ...baseFilterQuery,
        _id: { $in: eligibleExpiredIds.map((id) => new mongoose.Types.ObjectId(id)) },
      };
      if (sampledUnseen.length < limit) {
        const [expCount, expDocs] = await Promise.all([
          User.countDocuments(expiredQuery),
          User.aggregate([
            { $match: expiredQuery },
            { $sample: { size: Math.max(limit - sampledUnseen.length, 20) } },
            { $project: projectionFields },
          ]),
        ]);
        totalExpiredMatching = expCount;
        sampledExpired = expDocs;
      } else {
        totalExpiredMatching = await User.countDocuments(expiredQuery);
      }
    }

    // D. Score & rank helper
    const myInterestSet = new Set(
      (Array.isArray(loggedinuser.interest) ? loggedinuser.interest : [])
        .map((tag) => String(tag).toLowerCase().trim())
        .filter(Boolean)
    );
    const io = req.app.get("io");
    const onlineSet = new Set(io?.getOnlineUserIds ? io.getOnlineUserIds() : []);
    const newSignupCutoffMs = nowMs - 72 * 60 * 60 * 1000;

    const scoreCandidate = (u) => {
      const uid = u._id.toString();
      const candidateInterests = Array.isArray(u.interest) ? u.interest : [];
      const sharedInterests = candidateInterests.filter((tag) =>
        myInterestSet.has(String(tag).toLowerCase().trim())
      );

      const hasBio = Boolean(
        u.bio &&
          u.bio.trim().length > 0 &&
          !u.bio.startsWith("Hey there! I am")
      );
      const hasPhoto = Boolean(
        u.photoUrl && typeof u.photoUrl === "string" && u.photoUrl.trim().length > 0
      );
      const admirerType = admirerPriorityMap.get(uid);
      const isOnline = onlineSet.has(uid); // Internal rank boost only (not exposed on non-matched cards)
      const isNewSignup = u.createdAt && new Date(u.createdAt).getTime() >= newSignupCutoffMs;

      let score = Math.random() * 14;
      if (hasPhoto) score += 18;
      if (hasBio) score += 12;
      if (admirerType === "superlike") score += 28;
      else if (admirerType === "interested") score += 20;
      if (isOnline) score += 15;
      if (isNewSignup) score += 12;
      score += Math.min(24, sharedInterests.length * 8);

      const { createdAt: _createdAt, ...publicProfile } = u;
      return {
        profile: {
          ...publicProfile,
          sharedInterests,
        },
        score,
      };
    };

    const rankedUnseen = sampledUnseen.map(scoreCandidate).sort((a, b) => b.score - a.score);
    const rankedExpired = sampledExpired.map(scoreCandidate).sort((a, b) => b.score - a.score);

    const combined = [...rankedUnseen, ...rankedExpired].slice(0, limit).map((item) => item.profile);
    const totalRemainingPool = totalUnseen + totalExpiredMatching;
    const hasMore = totalRemainingPool > combined.length;

    const remainingSwipes = Math.max(0, DAILY_SWIPE_LIMIT - (loggedinuser.dailySwipesCount || 0));

    res.json({
      data: combined,
      hasMore,
      recoverablePassCount,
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

// 3b. Recycle passed ("ignored") profiles for a Second Look when deck runs dry
userRouter.post("/user/feed/recycle-passes", auth, async (req, res) => {
  try {
    const loggedinuser = req.user;
    const [lockedConns, blocks] = await Promise.all([
      connectionModel
        .find({
          status: { $in: ["accepted", "rejected", "interested", "superlike"] },
          $or: [{ fromuserid: loggedinuser._id }, { touserid: loggedinuser._id }],
        })
        .select("fromuserid touserid status")
        .lean(),
      Block.find({
        $or: [{ userId: loggedinuser._id }, { blockedUserId: loggedinuser._id }],
      })
        .select("userId blockedUserId")
        .lean(),
    ]);

    const myIdStr = loggedinuser._id.toString();
    const excludeFromRecycle = new Set();
    blocks.forEach((b) => {
      if (b.userId) excludeFromRecycle.add(b.userId.toString());
      if (b.blockedUserId) excludeFromRecycle.add(b.blockedUserId.toString());
    });
    lockedConns.forEach((c) => {
      const fromId = c.fromuserid?.toString();
      const toId = c.touserid?.toString();
      if (c.status === "accepted" || c.status === "rejected" || fromId === myIdStr) {
        if (fromId && fromId !== myIdStr) excludeFromRecycle.add(fromId);
        if (toId && toId !== myIdStr) excludeFromRecycle.add(toId);
      }
    });

    const excludedObjectIds = Array.from(excludeFromRecycle)
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const result = await connectionModel.deleteMany({
      fromuserid: loggedinuser._id,
      status: "ignored",
      ...(excludedObjectIds.length > 0 ? { touserid: { $nin: excludedObjectIds } } : {}),
    });

    res.status(200).json({
      success: true,
      recycledCount: result.deletedCount || 0,
      message:
        result.deletedCount > 0
          ? `Brought back ${result.deletedCount} passed profile${result.deletedCount === 1 ? "" : "s"} for a second look!`
          : "No passed profiles waiting to be restored.",
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to restore passed profiles" });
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
