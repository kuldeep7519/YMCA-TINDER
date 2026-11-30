import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import path from "path";
import fs from "fs";
import crypto from "crypto";

// Configure Multer to store incoming file in memory buffer
const storage = multer.memoryStorage();

const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
]);

const ALLOWED_IMAGE_EXTS = /\.(jpeg|jpg|png|webp|gif|heic|heif)$/i;

const ALLOWED_AUDIO_MIMES = new Set([
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
]);

const ALLOWED_AUDIO_EXTS = /\.(webm|mp4|m4a|ogg|mp3|wav)$/i;

/**
 * Verifies that a supplied photo URL points strictly to Cloudinary or YMCA Match's own /uploads path.
 * Blocks third-party IP logger / tracking pixel URLs submitted directly to signup or profile edit.
 */
export const isTrustedPhotoUrl = (rawUrl) => {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("blob:")) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "res.cloudinary.com") {
      if (process.env.CLOUDINARY_CLOUD_NAME) {
        return parsed.pathname.startsWith(`/${process.env.CLOUDINARY_CLOUD_NAME}/`);
      }
      return true;
    }
    const allowedLocalHosts = ["ymcamatch.in", "www.ymcamatch.in", "localhost", "127.0.0.1"];
    if (allowedLocalHosts.includes(host) && /^\/(?:api\/)?uploads\/[a-zA-Z0-9._-]+$/.test(parsed.pathname)) {
      return true;
    }
    if (process.env.BACKEND_URL) {
      const backendHost = new URL(process.env.BACKEND_URL).hostname.toLowerCase();
      if (host === backendHost && /^\/(?:api\/)?uploads\/[a-zA-Z0-9._-]+$/.test(parsed.pathname)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
};

/**
 * Best-effort cleanup of replaced or deleted profile/chat media in Cloudinary or local /uploads.
 */
export const deleteCloudOrLocalAsset = async (assetUrl) => {
  try {
    if (!assetUrl || typeof assetUrl !== "string") return;
    const parsed = new URL(assetUrl);

    if (
      parsed.hostname.toLowerCase() === "res.cloudinary.com" &&
      process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
    ) {
      const uploadIdx = parsed.pathname.indexOf("/upload/");
      if (uploadIdx > -1) {
        const afterUpload = parsed.pathname.slice(uploadIdx + "/upload/".length);
        const parts = afterUpload.split("/").filter(Boolean);
        // Strip optional version segment (v123456)
        const withoutVersion = /^v\d+$/.test(parts[0]) ? parts.slice(1) : parts;
        const publicIdWithExt = withoutVersion.join("/");
        const publicId = publicIdWithExt.replace(/\.[^/.]+$/, "");
        if (publicId) {
          cloudinary.config({
            cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
            api_key: process.env.CLOUDINARY_API_KEY,
            api_secret: process.env.CLOUDINARY_API_SECRET,
          });
          const isVideo = parsed.pathname.includes("/video/");
          await cloudinary.uploader.destroy(publicId, {
            resource_type: isVideo ? "video" : "image",
          });
        }
      }
      return;
    }

    const uploadsMatch = parsed.pathname.match(/\/uploads\/([a-zA-Z0-9._-]+)$/);
    if (uploadsMatch && uploadsMatch[1]) {
      const safeFilename = path.basename(uploadsMatch[1]);
      const localPath = path.join(path.resolve("public/uploads"), safeFilename);
      if (fs.existsSync(localPath)) {
        await fs.promises.unlink(localPath);
      }
    }
  } catch {
    // Non-fatal best-effort asset cleanup
  }
};

// Verify binary magic bytes to stop SVG/HTML/executable files disguised with image MIME types
export const hasValidImageMagicBytes = (buf) => {
  if (!buf || buf.length < 12) return false;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isGif = buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;
  const isWebp = buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  const isHeif = buf.subarray(4, 8).toString("ascii") === "ftyp";
  return isJpeg || isPng || isGif || isWebp || isHeif;
};

// Accept genuine raster image formats (JPEG, PNG, WEBP, GIF, HEIC) & max 5MB
export const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit prevents OOM buffer DoS
  fileFilter: (req, file, cb) => {
    const mime = (file.mimetype || "").toLowerCase();
    const extname = path.extname(file.originalname || "").toLowerCase();

    // Explicitly block SVG files (stored XSS vector)
    if (mime.includes("svg") || extname === ".svg") {
      return cb(new Error("SVG images are blocked for security reasons."));
    }

    if (ALLOWED_IMAGE_MIMES.has(mime) || (!mime && ALLOWED_IMAGE_EXTS.test(extname))) {
      return cb(null, true);
    }

    cb(new Error("Only raster image files (JPEG, JPG, PNG, WEBP, HEIC, GIF) are allowed!"));
  },
});

const isCloudinaryConfigured = () =>
  Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );

const uploadBufferToCloudOrLocal = async ({
  fileBuffer,
  originalname,
  req,
  cloudinaryOptions,
  localPrefix,
  validExtRegex,
  defaultExt,
}) => {
  if (isCloudinaryConfigured()) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
    });

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        cloudinaryOptions,
        (error, result) => {
          if (error) return reject(error);
          resolve(result.secure_url);
        }
      );
      stream.end(fileBuffer);
    });
  }

  const uploadsDir = path.resolve("public/uploads");
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  const rawExt = path.extname(originalname || "").toLowerCase();
  const cleanExt = validExtRegex.test(rawExt) ? rawExt : defaultExt;
  const filename = `${localPrefix}-${Date.now()}-${crypto.randomUUID()}${cleanExt}`;
  const filePath = path.join(uploadsDir, filename);

  await fs.promises.writeFile(filePath, fileBuffer);

  const safeBaseUrl = process.env.BACKEND_URL || `${req.protocol}://${req.get("host")}`;
  return `${safeBaseUrl}/uploads/${filename}`;
};

// Resilient uploader: Uses Cloudinary if configured; otherwise saves locally to /public/uploads
export const uploadToCloudOrLocal = async (fileBuffer, originalname, req) => {
  if (!hasValidImageMagicBytes(fileBuffer)) {
    throw new Error("Invalid or corrupted image file signature.");
  }

  return uploadBufferToCloudOrLocal({
    fileBuffer,
    originalname,
    req,
    cloudinaryOptions: {
      folder: "ymca-tinder-profiles",
      transformation: [{ width: 800, height: 1000, crop: "fill", gravity: "face" }],
    },
    localPrefix: "student",
    validExtRegex: ALLOWED_IMAGE_EXTS,
    defaultExt: ".jpg",
  });
};

// Dedicated chat image uploader (Preserves aspect ratio, no face cropping, handles memes/photos)
export const uploadChatImage = async (fileBuffer, originalname, req) => {
  if (!hasValidImageMagicBytes(fileBuffer)) {
    throw new Error("Invalid or corrupted image file signature.");
  }

  return uploadBufferToCloudOrLocal({
    fileBuffer,
    originalname,
    req,
    cloudinaryOptions: {
      folder: "ymca-chat-photos",
      transformation: [{ width: 1400, crop: "limit", quality: "auto" }],
    },
    localPrefix: "chat",
    validExtRegex: ALLOWED_IMAGE_EXTS,
    defaultExt: ".jpg",
  });
};

export const uploadAudio = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const baseMime = (file.mimetype || "").split(";")[0].trim().toLowerCase();
    const extname = path.extname(file.originalname || "").toLowerCase();

    if (ALLOWED_AUDIO_MIMES.has(baseMime) || (!baseMime && ALLOWED_AUDIO_EXTS.test(extname))) {
      return cb(null, true);
    }
    cb(new Error("Only audio recordings (WEBM, MP4, OGG, MP3, WAV) are allowed."));
  },
});

// Dedicated voice note uploader (prevents 16MB MongoDB BSON overflow)
export const uploadChatAudio = async (fileBuffer, originalname, req) => {
  if (!fileBuffer || fileBuffer.length < 16) {
    throw new Error("Invalid or empty audio recording.");
  }

  return uploadBufferToCloudOrLocal({
    fileBuffer,
    originalname,
    req,
    cloudinaryOptions: {
      folder: "ymca-chat-audio",
      resource_type: "video",
    },
    localPrefix: "voice",
    validExtRegex: ALLOWED_AUDIO_EXTS,
    defaultExt: ".webm",
  });
};
