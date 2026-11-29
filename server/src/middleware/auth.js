import User from "../models/userModel.js";
import jwt from "jsonwebtoken";

// Middleware to authenticate requests via HttpOnly JWT cookie and enforce ban & session revocation
const auth = async (req, res, next) => {
  try {
    const { token } = req.cookies;
    if (!token) {
      return res.status(401).json({ message: "Please log in to continue." });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { _id, tokenVersion } = decoded;

    const user = await User.findById(_id).select("-password");
    if (!user) {
      return res.status(401).json({ message: "Session invalid. Please log in again." });
    }

    // Revoke stale sessions after password reset, logout, or suspension
    if ((tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      res.clearCookie("token");
      return res.status(401).json({ message: "Session expired. Please log in again." });
    }

    if (user.isBanned) {
      return res.status(403).json({
        message:
          "Your account has been suspended by campus moderation. " +
          (user.banReason ? `Reason: ${user.banReason}` : "Contact campus safety."),
      });
    }

    const adminEmail = (process.env.ADMIN_EMAIL || "kuldeeprao9812@gmail.com").toLowerCase().trim();
    if (user.email?.toLowerCase().trim() === adminEmail && user.role !== "admin") {
      user.role = "admin";
    }

    req.user = user;
    next();
  } catch (_err) {
    res.status(401).json({ message: "Authentication failed. Please log in again." });
  }
};

export default auth;