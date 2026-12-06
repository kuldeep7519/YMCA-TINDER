import express from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import auth from "../middleware/auth.js";
import User from "../models/userModel.js";
import connectionModel from "../models/connectionModel.js";
import Chat from "../models/chatModel.js";
import Block from "../models/blockModel.js";
import OTP from "../models/otpModel.js";
import Report from "../models/reportModel.js";
import Notification from "../models/notificationModel.js";
import SupportThread from "../models/supportModel.js";
import { isTrustedPhotoUrl, deleteCloudOrLocalAsset } from "../utils/uploader.js";
import { getCookieOptions, signAuthToken, validateStrongPassword } from "./autherizationroutes.js";

const ProfileRoute = express.Router();

ProfileRoute.get("/profile/view", auth, async (req, res) => {
  try {
    res.status(200).json(req.user);
  } catch (err) {
    res.status(500).json({ message: "Failed to load profile" });
  }
});

ProfileRoute.patch("/profile/edit", auth, async (req, res) => {
  try {
    const user = req.user;
    const AllowedUpdates = [
      "firstName",
      "lastName",
      "bio",
      "gender",
      "age",
      "year",
      "photoUrl",
      "branch",
      "interest",
      "isPaused",
    ];
    const keys = Object.keys(req.body || {});
    const isUpdateAllowed = keys.length > 0 && keys.every((key) => AllowedUpdates.includes(key));

    if (!isUpdateAllowed) {
      return res.status(400).json({ message: "Update for one or more fields is not allowed" });
    }

    const previousPhotoUrl = user.photoUrl;
    if (req.body.photoUrl !== undefined && req.body.photoUrl !== previousPhotoUrl) {
      if (!isTrustedPhotoUrl(req.body.photoUrl)) {
        return res.status(400).json({
          message: "Invalid photo URL. Photos must be uploaded directly through YMCA Match.",
        });
      }
    }

    keys.forEach((key) => {
      user[key] = req.body[key];
    });

    await user.save();

    if (req.body.photoUrl && previousPhotoUrl && previousPhotoUrl !== user.photoUrl) {
      void deleteCloudOrLocalAsset(previousPhotoUrl);
    }

    res.json({
      message: `${user.firstName}, your profile was updated successfully!`,
      data: user,
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Change password while logged in (revokes other sessions, refreshes current browser cookie)
ProfileRoute.post("/profile/change-password", auth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== "string" || !currentPassword) {
      return res.status(400).json({ message: "Current password is required." });
    }

    const pwError = validateStrongPassword(newPassword);
    if (pwError) {
      return res.status(400).json({ message: pwError });
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({ message: "New password must be different from your current password." });
    }

    const freshUser = await User.findById(req.user._id).select("+password tokenVersion");
    if (!freshUser || !freshUser.password) {
      return res.status(404).json({ message: "Account not found." });
    }

    const isMatch = await bcrypt.compare(currentPassword, freshUser.password);
    if (!isMatch) {
      return res.status(401).json({ message: "Current password is incorrect." });
    }

    freshUser.password = await bcrypt.hash(newPassword, 12);
    freshUser.tokenVersion = (freshUser.tokenVersion ?? 0) + 1;
    await freshUser.save();

    // Refresh cookie for the active device so this session remains signed in
    const freshToken = signAuthToken(freshUser);
    res.cookie("token", freshToken, getCookieOptions(req));

    res.status(200).json({
      success: true,
      message: "Password changed successfully. Other sessions have been signed out.",
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to update password." });
  }
});

// Self-service permanent account deletion with password confirmation
ProfileRoute.delete("/profile/me", auth, async (req, res) => {
  try {
    const { password } = req.body || {};
    if (typeof password !== "string" || !password) {
      return res.status(400).json({ message: "Password confirmation is required to delete your account." });
    }

    const freshUser = await User.findById(req.user._id).select("+password");
    if (!freshUser || !freshUser.password) {
      return res.status(404).json({ message: "Account not found." });
    }

    const adminEmail = (process.env.ADMIN_EMAIL || "kuldeeprao9812@gmail.com").toLowerCase().trim();
    if (freshUser.role === "admin" || freshUser.email?.toLowerCase().trim() === adminEmail) {
      return res.status(403).json({ message: "Administrator accounts cannot be self-deleted." });
    }

    const isMatch = await bcrypt.compare(password, freshUser.password);
    if (!isMatch) {
      return res.status(401).json({ message: "Incorrect password. Account deletion cancelled." });
    }

    const userId = freshUser._id;
    const photoToDelete = freshUser.photoUrl;

    await Promise.all([
      User.findByIdAndDelete(userId),
      connectionModel.deleteMany({ $or: [{ fromuserid: userId }, { touserid: userId }] }),
      Chat.deleteMany({ participants: userId }),
      Block.deleteMany({ $or: [{ userId }, { blockedUserId: userId }] }),
      OTP.deleteMany({ email: freshUser.email }),
      Report.deleteMany({ $or: [{ reporterId: userId }, { reportedUserId: userId }] }),
      Notification.deleteMany({ userId }),
      SupportThread.deleteMany({ userId }),
    ]);

    if (photoToDelete) {
      void deleteCloudOrLocalAsset(photoToDelete);
    }

    const io = req.app.get("io");
    if (io) io.in(userId.toString()).disconnectSockets(true);

    const cookieOpts = getCookieOptions(req);
    res.cookie("token", "", {
      httpOnly: cookieOpts.httpOnly,
      secure: cookieOpts.secure,
      sameSite: cookieOpts.sameSite,
      expires: new Date(0),
    });

    res.status(200).json({
      success: true,
      message: "Your YMCA Match account and data have been permanently deleted.",
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete account: " + err.message });
  }
});

ProfileRoute.post("/logout", async (req, res) => {
  try {
    const { token } = req.cookies || {};
    if (token) {
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded?._id) {
          await User.findByIdAndUpdate(decoded._id, { $inc: { tokenVersion: 1 } });
          const io = req.app.get("io");
          if (io) io.in(decoded._id.toString()).disconnectSockets(true);
        }
      } catch (_ignored) {
        // Invalid or expired token still gets cleared below
      }
    }
  } catch (_e) {
    // Ignore errors during logout cleanup
  }

  const cookieOpts = getCookieOptions(req);
  res.cookie("token", "", {
    httpOnly: cookieOpts.httpOnly,
    secure: cookieOpts.secure,
    sameSite: cookieOpts.sameSite,
    expires: new Date(0),
  });
  res.status(200).json({ message: "Logout successful" });
});

export default ProfileRoute;
