import User from "../models/userModel.js";
import OTP from "../models/otpModel.js";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { sendVerificationEmail } from "../utils/mailer.js";
import { otpSendLimiter, authActionLimiter } from "../middleware/rateLimiters.js";
import { isTrustedPhotoUrl } from "../utils/uploader.js";

const authRouter = express.Router();

const MAX_OTP_ATTEMPTS = 5;

export const getCookieOptions = (req) => {
  const isHttps =
    process.env.NODE_ENV === "production" ||
    req?.secure ||
    req?.headers?.["x-forwarded-proto"] === "https";

  return {
    httpOnly: true,
    secure: Boolean(isHttps),
    sameSite: process.env.CROSS_SITE_COOKIES === "true" && isHttps ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
};

export const signAuthToken = (user) =>
  jwt.sign(
    { _id: user._id, tokenVersion: user.tokenVersion ?? 0 },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );

const sanitizeUserPayload = (user) => ({
  _id: user._id,
  firstName: user.firstName,
  lastName: user.lastName,
  email: user.email,
  branch: user.branch,
  year: user.year,
  age: user.age,
  gender: user.gender,
  photoUrl: user.photoUrl,
  bio: user.bio,
  interest: user.interest,
  role:
    user.role === "admin" ||
    user.email?.toLowerCase().trim() === (process.env.ADMIN_EMAIL || "kuldeeprao9812@gmail.com").toLowerCase().trim()
      ? "admin"
      : "user",
  isEmailVerified: user.isEmailVerified,
});

export const validateStrongPassword = (password) => {
  if (typeof password !== "string" || password.length < 8 || password.length > 72) {
    return "Password must be between 8 and 72 characters long.";
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must include at least one letter and one number.";
  }
  return null;
};

const verifyOtpRecord = async (normalizedEmail, rawEmail, otpInput, { deleteOnSuccess = false } = {}) => {
  if (typeof otpInput !== "string" && typeof otpInput !== "number") {
    const err = new Error("A 6-digit verification code is required.");
    err.status = 400;
    throw err;
  }

  const trimmedOtp = String(otpInput).trim();
  if (!/^\d{6}$/.test(trimmedOtp)) {
    const err = new Error("Please provide a valid 6-digit numeric verification code.");
    err.status = 400;
    throw err;
  }

  const emailQuery = {
    $or: [{ email: normalizedEmail }, { email: rawEmail.toLowerCase().trim() }],
  };

  const record = await OTP.findOne(emailQuery);
  if (!record) {
    const err = new Error("Invalid or expired verification code. Please request a new code.");
    err.status = 400;
    throw err;
  }

  if ((record.attempts || 0) >= MAX_OTP_ATTEMPTS) {
    await OTP.deleteMany(emailQuery);
    const err = new Error("Too many failed verification attempts. Please request a new code.");
    err.status = 429;
    throw err;
  }

  const storedOtp = String(record.otp || "").trim();
  const isMatch =
    storedOtp.length === 6 &&
    crypto.timingSafeEqual(Buffer.from(storedOtp, "utf8"), Buffer.from(trimmedOtp, "utf8"));

  if (!isMatch) {
    record.attempts = (record.attempts || 0) + 1;
    await record.save();
    const err = new Error("Invalid or expired verification code. Please check your inbox or request a new code.");
    err.status = 400;
    throw err;
  }

  if (deleteOnSuccess) {
    await OTP.deleteMany(emailQuery);
  }
};

// Canonical Email Normalization:
// 1. Blocks email aliases & plus-tags (e.g. user+tag@gmail.com)
// 2. Normalizes Gmail usernames by removing all dots (e.g. john.doe -> johndoe)
// Ensures 1 Gmail address = strictly 1 user account across YMCA Match
export const normalizeStudentEmail = (rawEmail) => {
  if (!rawEmail || typeof rawEmail !== "string" || !rawEmail.trim()) {
    throw new Error("Student email is required");
  }

  const trimmed = rawEmail.toLowerCase().trim();

  // Strictly block plus-tags / aliases (+tag)
  if (trimmed.includes("+")) {
    throw new Error("Email aliases and plus-tags (+tag) are strictly blocked on YMCA Match. Please use your standard email.");
  }

  // Validate allowed domain (@gmail.com or @jcboseust.ac.in)
  const isAllowedEmail = /^[a-zA-Z0-9._%-]+@(?:gmail\.com|jcboseust\.ac\.in)$/i.test(trimmed);
  if (!isAllowedEmail) {
    throw new Error("Only genuine @gmail.com email addresses are allowed. Temporary, disposable, and fake emails are strictly blocked!");
  }

  const [username, domain] = trimmed.split("@");
  const cleanUsername = username.replace(/\./g, "");

  // Blacklist known abusive/malicious usernames permanently
  const BLACKLISTED = ["marryjems", "arryjems"];
  if (BLACKLISTED.some((b) => cleanUsername.includes(b))) {
    throw new Error("This email address has been permanently blacklisted from YMCA Match due to abusive activity.");
  }

  // For Gmail, remove all dots from the username so 'first.last@gmail.com' and 'firstlast@gmail.com' are identical
  if (domain === "gmail.com" || domain === "googlemail.com") {
    return `${cleanUsername}@gmail.com`;
  }

  return `${username}@${domain}`;
};

// 1. Send 6-digit Verification OTP to Student Email
authRouter.post("/send-otp", otpSendLimiter, async (req, res) => {
  try {
    const { email, firstName } = req.body;
    if (!email || typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ message: "Student email is required" });
    }

    const normalizedEmail = normalizeStudentEmail(email);

    // Check if account already exists (matches canonical or pre-existing format)
    const existingUser = await User.findOne({
      $or: [{ email: normalizedEmail }, { email: email.toLowerCase().trim() }],
    });
    if (existingUser) {
      return res.status(400).json({
        message: "An account with this email already exists. Please log in.",
      });
    }

    // 60-second cooldown check to prevent spamming and SMTP exhaustion
    const existingOtp = await OTP.findOne({
      $or: [{ email: normalizedEmail }, { email: email.toLowerCase().trim() }],
    });
    if (existingOtp && existingOtp.createdAt) {
      const elapsedSeconds = Math.floor((Date.now() - new Date(existingOtp.createdAt).getTime()) / 1000);
      if (elapsedSeconds < 60) {
        return res.status(429).json({
          message: `Please wait ${60 - elapsedSeconds}s before requesting a new code.`,
        });
      }
    }

    // Generate cryptographically random 6-digit OTP
    const otp = crypto.randomInt(100000, 1000000).toString();

    // Upsert OTP with fresh timestamp and reset failed attempts counter
    await OTP.findOneAndUpdate(
      { email: normalizedEmail },
      { email: normalizedEmail, otp, attempts: 0, createdAt: new Date() },
      { upsert: true, new: true }
    );

    // Send email via Nodemailer strictly to canonical/validated student email
    const mailResult = await sendVerificationEmail({
      toEmail: normalizedEmail,
      studentName: typeof firstName === "string" ? firstName.trim() : "",
      otp,
    });

    if (!mailResult.sent && mailResult.mode !== "development") {
      return res.status(500).json({
        message:
          "Could not send email. Please check server email delivery configuration.",
      });
    }

    res.status(200).json({
      success: true,
      message: "6-digit verification code sent to your email!",
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// 2. Validate OTP code
authRouter.post("/verify-otp", authActionLimiter, async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || typeof email !== "string" || !otp) {
      return res.status(400).json({ message: "Email and verification code are required" });
    }

    const normalizedEmail = normalizeStudentEmail(email);
    await verifyOtpRecord(normalizedEmail, email, otp, { deleteOnSuccess: false });

    res.status(200).json({
      success: true,
      message: "Email verified successfully!",
    });
  } catch (err) {
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// 3. Complete Signup with MANDATORY verified email OTP
authRouter.post("/signup", authActionLimiter, async (req, res) => {
  try {
    const {
      firstName,
      lastName,
      email,
      password,
      year,
      bio,
      age,
      gender,
      branch,
      interest,
      photoUrl,
      otp,
    } = req.body;

    if (!isTrustedPhotoUrl(photoUrl)) {
      return res.status(400).json({
        message: "Profile photo is compulsory and must be uploaded directly through YMCA Match.",
      });
    }

    const parsedAge = Number(age);
    if (!Number.isInteger(parsedAge) || parsedAge < 18 || parsedAge > 60) {
      return res.status(400).json({
        message: "Age must be a whole number between 18 and 60.",
      });
    }

    const pwError = validateStrongPassword(password);
    if (pwError) {
      return res.status(400).json({ message: pwError });
    }

    const normalizedEmail = normalizeStudentEmail(email);

    // Prevent duplicate accounts: check both canonical and legacy email formats
    const existinguser = await User.findOne({
      $or: [{ email: normalizedEmail }, { email: email.toLowerCase().trim() }],
    });
    if (existinguser) {
      return res.status(400).json({
        message: "An account with this email already exists",
      });
    }

    // Strictly require and verify OTP (never optional!)
    await verifyOtpRecord(normalizedEmail, email, otp, { deleteOnSuccess: true });

    const hashpassword = await bcrypt.hash(password, 12);

    const user = new User({
      firstName,
      lastName,
      age: parsedAge,
      gender,
      branch,
      interest: Array.isArray(interest) ? interest.slice(0, 20) : [],
      email: normalizedEmail, // saved as canonical normalized email
      year,
      password: hashpassword,
      bio: typeof bio === "string" && bio.trim() ? bio.trim() : "Hey there! I am using YMCA Match.",
      photoUrl: photoUrl.trim(),
      isEmailVerified: true,
    });

    await user.save();

    const token = signAuthToken(user);
    res.cookie("token", token, getCookieOptions(req));

    res.status(201).json({
      message: "Signup successful!",
      user: sanitizeUserPayload(user),
    });
  } catch (err) {
    res.status(err.status || 400).json({ message: err.message });
  }
});

// 4. Login
authRouter.post("/login", authActionLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || typeof email !== "string" || !password || typeof password !== "string") {
      return res.status(400).json({ message: "Email and password are required" });
    }

    const normalizedEmail = normalizeStudentEmail(email);

    // Support both canonical and legacy email formats; explicitly select password hash
    const existinguser = await User.findOne({
      $or: [{ email: normalizedEmail }, { email: email.toLowerCase().trim() }],
    }).select("+password");

    if (!existinguser) {
      return res.status(400).json({
        message: "Invalid email or password. Please check your credentials.",
      });
    }

    const ispasswordCorrect = await bcrypt.compare(
      password,
      existinguser.password
    );

    if (!ispasswordCorrect) {
      return res.status(400).json({
        message: "Invalid email or password. Please check your credentials.",
      });
    }

    if (existinguser.isBanned) {
      return res.status(403).json({
        message:
          "Your account has been suspended by campus moderation. " +
          (existinguser.banReason ? `Reason: ${existinguser.banReason}` : "Contact campus safety."),
      });
    }

    const token = signAuthToken(existinguser);
    res.cookie("token", token, getCookieOptions(req));

    res.status(200).json({
      message: "Login successful!",
      user: sanitizeUserPayload(existinguser),
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// 5. Forgot Password - Send 6-digit OTP to registered email
authRouter.post("/forgot-password/send-otp", otpSendLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ message: "Student email is required" });
    }

    const normalizedEmail = normalizeStudentEmail(email);

    // Check if account exists — respond generically to prevent account enumeration
    const existingUser = await User.findOne({
      $or: [{ email: normalizedEmail }, { email: email.toLowerCase().trim() }],
    });
    if (!existingUser || existingUser.isBanned) {
      return res.status(200).json({
        success: true,
        message: "If an active account exists with this email, a password reset code has been sent.",
      });
    }

    // 60-second cooldown check
    const existingOtp = await OTP.findOne({
      $or: [{ email: normalizedEmail }, { email: email.toLowerCase().trim() }],
    });
    if (existingOtp && existingOtp.createdAt) {
      const elapsedSeconds = Math.floor((Date.now() - new Date(existingOtp.createdAt).getTime()) / 1000);
      if (elapsedSeconds < 60) {
        return res.status(429).json({
          message: `Please wait ${60 - elapsedSeconds}s before requesting a new reset code.`,
        });
      }
    }

    // Generate cryptographically random 6-digit OTP
    const otp = crypto.randomInt(100000, 1000000).toString();

    // Upsert OTP with fresh timestamp & reset attempts
    await OTP.findOneAndUpdate(
      { email: normalizedEmail },
      { email: normalizedEmail, otp, attempts: 0, createdAt: new Date() },
      { upsert: true, new: true }
    );

    // Send password reset email strictly to canonical registered email
    const mailResult = await sendVerificationEmail({
      toEmail: existingUser.email,
      studentName: existingUser.firstName,
      otp,
      type: "reset",
    });

    if (!mailResult.sent && mailResult.mode !== "development") {
      return res.status(500).json({
        message: "Failed to send reset code via email. Please check server SMTP configuration.",
      });
    }

    res.status(200).json({
      success: true,
      message: "Password reset code sent to your email!",
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// 6. Forgot Password - Verify OTP and Reset Password
authRouter.post("/forgot-password/reset", authActionLimiter, async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;

    if (!email || typeof email !== "string" || !otp || !newPassword) {
      return res.status(400).json({
        message: "Email, verification code, and new password are required.",
      });
    }

    const pwError = validateStrongPassword(newPassword);
    if (pwError) {
      return res.status(400).json({ message: pwError });
    }

    const normalizedEmail = normalizeStudentEmail(email);

    // Find user before consuming OTP or check ban status
    const user = await User.findOne({
      $or: [{ email: normalizedEmail }, { email: email.toLowerCase().trim() }],
    });
    if (!user) {
      return res.status(404).json({
        message: "No account found with this email.",
      });
    }

    if (user.isBanned) {
      await OTP.deleteMany({
        $or: [{ email: normalizedEmail }, { email: email.toLowerCase().trim() }],
      });
      return res.status(403).json({
        message: "This account has been suspended. Password reset is not permitted.",
      });
    }

    // Verify and consume OTP atomically
    await verifyOtpRecord(normalizedEmail, email, otp, { deleteOnSuccess: true });

    // Hash and update password + revoke all prior JWT sessions
    const hashedPassword = await bcrypt.hash(newPassword, 12);
    user.password = hashedPassword;
    user.email = normalizedEmail; // update to canonical format
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    // Generate fresh JWT for the new tokenVersion and log user in
    const token = signAuthToken(user);
    res.cookie("token", token, getCookieOptions(req));

    res.status(200).json({
      success: true,
      message: "Password reset successfully! Logged in.",
      user: sanitizeUserPayload(user),
    });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message || "Failed to reset password" });
  }
});

export default authRouter;
