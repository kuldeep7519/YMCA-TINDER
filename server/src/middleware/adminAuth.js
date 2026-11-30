import User from "../models/userModel.js";
import jwt from "jsonwebtoken";

const adminAuth = async (req, res, next) => {
  try {
    // 1. Must have an authenticated session cookie
    const { token } = req.cookies;
    if (!token) {
      return res.status(401).json({
        message: "Admin authentication required. Please log in with an authorized admin account.",
      });
    }

    // 2. Verify JWT signature
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded._id).select("-password");

    if (!user) {
      return res.status(401).json({ message: "Admin user not found" });
    }

    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0) || user.isBanned) {
      return res.status(401).json({ message: "Admin session expired or unauthorized." });
    }

    // 3. Strict unified admin identity check
    const adminEmail = (process.env.ADMIN_EMAIL || "kuldeeprao9812@gmail.com").toLowerCase().trim();
    const isAuthorized =
      user.role === "admin" ||
      user.email?.toLowerCase().trim() === adminEmail;

    if (!isAuthorized) {
      return res.status(403).json({
        message: "Access denied. Only authorized YMCA Match administrators can perform this action.",
      });
    }

    // 4. Verification passed: caller is verified founder/admin
    req.user = user;
    req.isAdmin = true;
    next();
  } catch (_err) {
    res.status(401).json({ message: "Admin authorization failed." });
  }
};

export default adminAuth;
