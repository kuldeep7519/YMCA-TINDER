import express from "express";
import multer from "multer";
import auth from "../middleware/auth.js";
import { uploadLimiter, signupUploadLimiter } from "../middleware/rateLimiters.js";
import {
  upload,
  uploadAudio,
  uploadToCloudOrLocal,
  uploadChatImage,
  uploadChatAudio,
  deleteCloudOrLocalAsset,
} from "../utils/uploader.js";

const uploadRouter = express.Router();

// Safe wrapper around multer to intercept MulterErrors and invalid formats gracefully
const safeUploadSingle = (fieldName, multerInstance = upload) => (req, res, next) => {
  const uploadMiddleware = multerInstance.single(fieldName);
  uploadMiddleware(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.status(400).json({ message: "File exceeds maximum size limit (5MB)." });
        }
        return res.status(400).json({ message: `Upload error: ${err.message}` });
      }
      return res.status(400).json({ message: err.message || "Failed to process uploaded file" });
    }
    next();
  });
};

// 1. Generic photo upload (Used during student signup/registration, strictly rate-limited)
uploadRouter.post("/upload", signupUploadLimiter, safeUploadSingle("photo"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "No photo file provided" });
    }

    const photoUrl = await uploadToCloudOrLocal(
      req.file.buffer,
      req.file.originalname,
      req
    );

    res.status(200).json({
      message: "Photo uploaded successfully!",
      photoUrl,
    });
  } catch (err) {
    res.status(500).json({ message: "Upload failed: " + err.message });
  }
});

// 2. Direct Profile Photo upload (Used by logged-in student)
uploadRouter.post(
  "/upload/profile-photo",
  auth,
  uploadLimiter,
  safeUploadSingle("photo"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: "No photo file provided" });
      }

      const photoUrl = await uploadToCloudOrLocal(
        req.file.buffer,
        req.file.originalname,
        req
      );

      // Save directly to logged-in user profile and clean up old asset
      const user = req.user;
      const previousPhotoUrl = user.photoUrl;
      user.photoUrl = photoUrl;
      await user.save();

      if (previousPhotoUrl && previousPhotoUrl !== photoUrl) {
        void deleteCloudOrLocalAsset(previousPhotoUrl);
      }

      res.status(200).json({
        message: "Profile photo updated successfully!",
        photoUrl,
        user,
      });
    } catch (err) {
      res.status(500).json({ message: "Upload failed: " + err.message });
    }
  }
);

// 3. Chat photo upload (Preserves aspect ratio, returns secure URL)
uploadRouter.post(
  "/upload/chat-image",
  auth,
  uploadLimiter,
  safeUploadSingle("image"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: "No image file provided" });
      }

      const imageUrl = await uploadChatImage(
        req.file.buffer,
        req.file.originalname,
        req
      );

      res.status(200).json({
        success: true,
        message: "Chat image uploaded successfully!",
        imageUrl,
      });
    } catch (err) {
      console.error("Chat image processing error:", err);
      res.status(500).json({ message: "Image upload failed: " + err.message });
    }
  }
);

// 4. Chat voice note upload (Prevents 16MB MongoDB BSON bloat from base64 audio)
uploadRouter.post(
  "/upload/chat-audio",
  auth,
  uploadLimiter,
  safeUploadSingle("audio", uploadAudio),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: "No audio recording provided" });
      }

      const audioUrl = await uploadChatAudio(
        req.file.buffer,
        req.file.originalname,
        req
      );

      res.status(200).json({
        success: true,
        message: "Voice note uploaded successfully!",
        audioUrl,
      });
    } catch (err) {
      console.error("Chat audio upload error:", err);
      res.status(500).json({ message: "Voice note upload failed: " + err.message });
    }
  }
);

export default uploadRouter;
