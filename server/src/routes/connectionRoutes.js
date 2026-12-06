import express from "express";
import mongoose from "mongoose";
import connectionModel from "../models/connectionModel.js";
import User from "../models/userModel.js";
import Chat from "../models/chatModel.js";
import Block from "../models/blockModel.js";
import auth from "../middleware/auth.js";
import { sendUserNotification } from "../utils/notify.js";

const connectionRouter = express.Router();

export const DAILY_SWIPE_LIMIT = 15;

// Formats date in Indian Standard Time (IST - Asia/Kolkata) YYYY-MM-DD
const getISTDateString = (date) => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);
  } catch (e) {
    return date.toISOString().slice(0, 10);
  }
};

export const checkAndResetDailySwipes = async (user) => {
  if (!user) return user;
  const now = new Date();
  const todayIST = getISTDateString(now);
  const lastDate = user.lastSwipeDate ? new Date(user.lastSwipeDate) : null;

  if (!lastDate || todayIST !== getISTDateString(lastDate)) {
    const istMidnight = new Date(`${todayIST}T00:00:00+05:30`);
    const updated = await User.findOneAndUpdate(
      {
        _id: user._id,
        $or: [
          { lastSwipeDate: { $lt: istMidnight } },
          { lastSwipeDate: { $exists: false } },
          { lastSwipeDate: null },
        ],
      },
      { $set: { dailySwipesCount: 0, lastSwipeDate: now } },
      { new: true }
    );
    if (updated) {
      user.dailySwipesCount = updated.dailySwipesCount;
      user.lastSwipeDate = updated.lastSwipeDate;
    } else {
      const fresh = await User.findById(user._id).select("dailySwipesCount lastSwipeDate");
      if (fresh) {
        user.dailySwipesCount = fresh.dailySwipesCount;
        user.lastSwipeDate = fresh.lastSwipeDate;
      }
    }
  }
  return user;
};

const consumeSwipeAtomically = async (user) => {
  await checkAndResetDailySwipes(user);
  const updated = await User.findOneAndUpdate(
    { _id: user._id, dailySwipesCount: { $lt: DAILY_SWIPE_LIMIT } },
    { $inc: { dailySwipesCount: 1 }, $set: { lastSwipeDate: new Date() } },
    { new: true }
  );
  if (!updated) return null;
  user.dailySwipesCount = updated.dailySwipesCount;
  user.lastSwipeDate = updated.lastSwipeDate;
  return updated;
};

// Check current user's daily swipe quota
connectionRouter.get("/user/swipe-quota", auth, async (req, res) => {
  try {
    const user = req.user;
    await checkAndResetDailySwipes(user);

    const remaining = Math.max(0, DAILY_SWIPE_LIMIT - (user.dailySwipesCount || 0));
    res.status(200).json({
      success: true,
      dailyLimit: DAILY_SWIPE_LIMIT,
      swipesUsed: user.dailySwipesCount || 0,
      remainingSwipes: remaining,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to check swipe quota" });
  }
});

// Send swipe request (interested / ignored / superlike)
connectionRouter.post("/request/send/:status/:to_id", auth, async (req, res) => {
  try {
    const status = req.params.status;
    const to_id = req.params.to_id;
    const loggedinuser = req.user;
    const AllowedStatus = ["interested", "ignored", "superlike"];

    if (!status || !AllowedStatus.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed values are: ${AllowedStatus.join(", ")}`,
      });
    }

    if (!mongoose.Types.ObjectId.isValid(to_id)) {
      return res.status(400).json({ success: false, message: "Invalid target user ID" });
    }

    if (to_id.toString() === loggedinuser._id.toString()) {
      return res.status(400).json({ success: false, message: "You cannot swipe on yourself" });
    }

    // Reject if either user blocked the other
    const hasBlock = await Block.findOne({
      $or: [
        { userId: loggedinuser._id, blockedUserId: to_id },
        { userId: to_id, blockedUserId: loggedinuser._id },
      ],
    });
    if (hasBlock) {
      return res.status(403).json({ success: false, message: "Action unavailable for blocked users" });
    }

    const IsuserExist = await User.findOne({ _id: to_id, isBanned: { $ne: true } }).select(
      "firstName lastName photoUrl branch year bio interest"
    );
    if (!IsuserExist) {
      return res.status(404).json({ success: false, message: "User does not exist" });
    }

    const myIdStr = loggedinuser._id.toString();
    const toIdStr = to_id.toString();

    const existingDocs = await connectionModel.find({
      $or: [
        { fromuserid: loggedinuser._id, touserid: to_id },
        { fromuserid: to_id, touserid: loggedinuser._id },
      ],
    });

    // Hard mutual locks: active match or explicit rejection/unmatch cannot be re-requested
    if (existingDocs.some((d) => d.status === "accepted")) {
      return res.status(400).json({ success: false, message: "You are already matched with this student." });
    }
    if (existingDocs.some((d) => d.status === "rejected")) {
      return res.status(400).json({ success: false, message: "Connection request unavailable." });
    }

    const myRecord = existingDocs.find((d) => d.fromuserid?.toString() === myIdStr) || null;
    const theirRecord = existingDocs.find((d) => d.fromuserid?.toString() === toIdStr) || null;

    if (myRecord && (myRecord.status === "interested" || myRecord.status === "superlike")) {
      return res.status(400).json({ success: false, message: "Connection request already exists" });
    }

    // Reverse-like handling when target already sent interested/superlike to me
    const isReverseLike =
      theirRecord && (theirRecord.status === "interested" || theirRecord.status === "superlike");

    if (isReverseLike && (status === "interested" || status === "superlike")) {
      const updatedQuotaUser = await consumeSwipeAtomically(loggedinuser);
      if (!updatedQuotaUser) {
        return res.status(429).json({
          success: false,
          limitReached: true,
          dailyLimit: DAILY_SWIPE_LIMIT,
          remainingSwipes: 0,
          message: `Daily campus swipe limit reached (${DAILY_SWIPE_LIMIT}/${DAILY_SWIPE_LIMIT}). Swipes recharge at midnight! 🌙`,
        });
      }

      theirRecord.status = "accepted";
      await theirRecord.save();
      if (myRecord) {
        await connectionModel.deleteOne({ _id: myRecord._id });
      }

      // Real-time socket notification + persistent bell alert to the other user
      const io = req.app.get("io");
      if (io) {
        io.to(toIdStr).emit("newRequestNotification", {
          from: loggedinuser.firstName,
          status: "accepted",
        });
      }
      await sendUserNotification({
        io,
        userId: to_id,
        title: "🎉 It's a Match!",
        message: `You and ${loggedinuser.firstName} liked each other! Say hi now.`,
        type: "match",
        link: `/chat/${loggedinuser._id}`,
        senderLabel: "Campus Match",
      });

      const remainingSwipes = Math.max(0, DAILY_SWIPE_LIMIT - (updatedQuotaUser.dailySwipesCount || 0));

      return res.status(200).json({
        success: true,
        isMatch: true,
        message: "It's a Match! 🎉",
        matchedUser: {
          _id: IsuserExist._id,
          firstName: IsuserExist.firstName,
          lastName: IsuserExist.lastName,
          photoUrl: IsuserExist.photoUrl,
          branch: IsuserExist.branch,
          year: IsuserExist.year,
          bio: IsuserExist.bio,
          interest: IsuserExist.interest,
        },
        remainingSwipes,
        dailyLimit: DAILY_SWIPE_LIMIT,
      });
    }
    // Note: if isReverseLike && status === "ignored", fall through and record my directional "ignored" pass
    // instead of silently destroying the other student's pending /requests entry as "rejected".

    // Consume 1 swipe atomically BEFORE writing when positive swipe
    let updatedQuotaUser = loggedinuser;
    if (status === "interested" || status === "superlike") {
      updatedQuotaUser = await consumeSwipeAtomically(loggedinuser);
      if (!updatedQuotaUser) {
        return res.status(429).json({
          success: false,
          limitReached: true,
          dailyLimit: DAILY_SWIPE_LIMIT,
          remainingSwipes: 0,
          message: `Daily campus swipe limit reached (${DAILY_SWIPE_LIMIT}/${DAILY_SWIPE_LIMIT}). Swipes recharge at midnight! 🌙`,
        });
      }
    } else {
      await checkAndResetDailySwipes(loggedinuser);
    }

    // Update own prior "ignored" record (e.g. after 3-day cooldown / recycle) or create a directional record
    // Note: if theirRecord is "ignored", it stays untouched — user2 can still discover & like user1 cleanly
    let connection;
    if (myRecord && myRecord.status === "ignored") {
      connection = await connectionModel.findByIdAndUpdate(
        myRecord._id,
        { $set: { status } },
        { returnDocument: "after" }
      );
    } else {
      connection = new connectionModel({
        fromuserid: loggedinuser._id,
        touserid: to_id,
        status: status,
      });
      await connection.save();
    }

    // Push real-time notification + persistent alert for positive swipes
    const io = req.app.get("io");
    if (io) {
      io.to(to_id.toString()).emit("newRequestNotification", {
        from: loggedinuser.firstName,
        status: status,
      });
    }
    if (status === "interested" || status === "superlike") {
      await sendUserNotification({
        io,
        userId: to_id,
        title: status === "superlike" ? "⚡ New Super Like!" : "💖 Someone Liked You!",
        message:
          status === "superlike"
            ? `${loggedinuser.firstName} sent you a Super Like! Tap to view.`
            : `${loggedinuser.firstName} wants to connect with you on YMCA Match.`,
        type: status === "superlike" ? "superlike" : "like",
        link: "/requests",
        senderLabel: "YMCA Match",
      });
    }

    const remainingSwipes = Math.max(0, DAILY_SWIPE_LIMIT - (updatedQuotaUser.dailySwipesCount || 0));

    res.status(200).json({
      message: "Request sent successfully",
      remainingSwipes,
      dailyLimit: DAILY_SWIPE_LIMIT,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to process swipe request" });
  }
});

// Accept or reject incoming match request
connectionRouter.patch("/request/review/:status/:from_id", auth, async (req, res) => {
  try {
    const loggedinuser = req.user;
    const status = req.params.status;
    const from_id = req.params.from_id;
    const AllowedStatus = ["accepted", "rejected"];

    if (!status || !AllowedStatus.includes(status)) {
      return res.status(400).json({ message: "Status is not valid" });
    }

    if (!mongoose.Types.ObjectId.isValid(from_id)) {
      return res.status(400).json({ message: "Invalid sender user ID" });
    }

    const hasBlock = await Block.findOne({
      $or: [
        { userId: loggedinuser._id, blockedUserId: from_id },
        { userId: from_id, blockedUserId: loggedinuser._id },
      ],
    });
    if (hasBlock) {
      return res.status(403).json({ message: "Action unavailable for blocked users" });
    }

    const connection = await connectionModel.findOne({
      fromuserid: from_id,
      touserid: loggedinuser._id,
      status: { $in: ["interested", "superlike"] },
    });

    if (!connection) {
      return res.status(404).json({ message: "Connection request does not exist" });
    }

    connection.status = status;
    await connection.save();

    // Remove any opposite stale "ignored" row so pair holds one clean state
    await connectionModel.deleteMany({
      _id: { $ne: connection._id },
      status: "ignored",
      $or: [
        { fromuserid: from_id, touserid: loggedinuser._id },
        { fromuserid: loggedinuser._id, touserid: from_id },
      ],
    });

    // Push real-time notification + persistent alert to the sender if request was accepted
    if (status === "accepted") {
      const io = req.app.get("io");
      if (io) {
        io.to(from_id.toString()).emit("newRequestNotification", {
          from: loggedinuser.firstName,
          status: "accepted",
        });
      }
      await sendUserNotification({
        io,
        userId: from_id,
        title: "🎉 Request Accepted!",
        message: `${loggedinuser.firstName} accepted your connection request. Start chatting!`,
        type: "match",
        link: `/chat/${loggedinuser._id}`,
        senderLabel: "Campus Match",
      });
    }

    res.status(200).send(`${status} successfully`);
  } catch (err) {
    res.status(500).json({ message: "Failed to review request" });
  }
});

// Unmatch two connected students
connectionRouter.post(
  ["/request/unmatch/:targetUserId", "/user/unmatch/:targetUserId", "/user/unmatch"],
  auth,
  async (req, res) => {
    try {
      const loggedinuser = req.user;
      const targetUserId = req.params.targetUserId || req.body.targetUserId;

      if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
        return res.status(400).json({ success: false, message: "Valid targetUserId is required" });
      }

      // Mark connection as rejected so they do NOT reappear in each other's swipe feed
      await connectionModel.updateMany(
        {
          $or: [
            { fromuserid: loggedinuser._id, touserid: targetUserId },
            { fromuserid: targetUserId, touserid: loggedinuser._id },
          ],
        },
        { $set: { status: "rejected" } }
      );

      // Clean up chat conversation so it cannot be queried
      await Chat.deleteMany({
        participants: { $all: [loggedinuser._id, targetUserId] },
      });

      // Real-time socket event: notify the other user to close chat & remove connection instantly
      const io = req.app.get("io");
      if (io) {
        const roomId = [loggedinuser._id.toString(), targetUserId.toString()].sort().join("_");
        io.to(roomId).emit("userUnmatched", {
          unmatcherId: loggedinuser._id.toString(),
          targetUserId: targetUserId.toString(),
        });
        io.to(targetUserId.toString()).emit("userUnmatched", {
          unmatcherId: loggedinuser._id.toString(),
          targetUserId: targetUserId.toString(),
        });
        io.in(roomId).socketsLeave(roomId);
      }

      res.status(200).json({
        success: true,
        message: "Unmatched successfully. Removed from your connections.",
        targetUserId,
      });
    } catch (err) {
      res.status(500).json({ success: false, message: "Error unmatching: " + err.message });
    }
  }
);

export default connectionRouter;
