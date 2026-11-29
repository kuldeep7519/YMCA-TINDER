import express from "express";
import jwt from "jsonwebtoken";
import auth from "../middleware/auth.js";
import User from "../models/userModel.js";
import { getCookieOptions } from "./autherizationroutes.js";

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

    if (
      req.body.photoUrl &&
      (typeof req.body.photoUrl !== "string" ||
        req.body.photoUrl.startsWith("blob:") ||
        !/^https?:\/\//i.test(req.body.photoUrl))
    ) {
      return res.status(400).json({ message: "Invalid photo URL. Please upload a valid image." });
    }

    keys.forEach((key) => {
      user[key] = req.body[key];
    });

    await user.save();
    res.json({
      message: `${user.firstName}, your profile was updated successfully!`,
      data: user,
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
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
