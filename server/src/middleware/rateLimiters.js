import rateLimit from "express-rate-limit";

const createLimiter = (windowMs, max, message) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { success: false, message },
  });

// General API traffic protection against floods/scraping
export const apiLimiter = createLimiter(
  60 * 1000, // 1 minute
  300,
  "Too many requests. Please slow down and try again shortly."
);

// Sending OTP emails (signup & forgot-password)
export const otpSendLimiter = createLimiter(
  15 * 60 * 1000, // 15 minutes
  15,
  "Too many verification code requests from this network. Please try again in 15 minutes."
);

// Credential verification & OTP submission
export const authActionLimiter = createLimiter(
  15 * 60 * 1000, // 15 minutes
  30,
  "Too many authentication attempts. Please wait 15 minutes before trying again."
);

// File upload throttling
export const uploadLimiter = createLimiter(
  15 * 60 * 1000, // 15 minutes
  20,
  "Too many uploads. Please wait a few minutes before uploading again."
);

// Strict unauthenticated signup photo upload throttling
export const signupUploadLimiter = createLimiter(
  15 * 60 * 1000, // 15 minutes
  5,
  "Too many signup photo uploads from this network. Please wait 15 minutes before trying again."
);

// Support ticket message anti-spam throttling
export const supportMessageLimiter = createLimiter(
  60 * 1000, // 1 minute
  15,
  "You are sending support messages too quickly. Please wait a minute before trying again."
);

// Admin passcode lockout protection
export const adminVerifyLimiter = createLimiter(
  15 * 60 * 1000, // 15 minutes
  5,
  "Too many failed admin verification attempts. Temporarily locked for 15 minutes."
);

// Abuse report submission throttling
export const reportLimiter = createLimiter(
  15 * 60 * 1000,
  10,
  "Too many reports submitted recently. Please wait before submitting another report."
);
