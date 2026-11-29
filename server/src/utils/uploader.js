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

// Resilient uploader: Uses Cloudinary if configured; otherwise saves locally to /public/uploads
export const uploadToCloudOrLocal = async (fileBuffer, originalname, req) => {
  if (!hasValidImageMagicBytes(fileBuffer)) {
    throw new Error("Invalid or corrupted image file signature.");
  }

  const isCloudinaryConfigured =
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET;

  if (isCloudinaryConfigured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
    });

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: "ymca-tinder-profiles",
          transformation: [
            { width: 800, height: 1000, crop: "fill", gravity: "face" },
          ],
        },
        (error, result) => {
          if (error) return reject(error);
          resolve(result.secure_url);
        }
      );
      stream.end(fileBuffer);
    });
  } else {
    // Local storage fallback
    const uploadsDir = path.resolve("public/uploads");
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const rawExt = path.extname(originalname || "").toLowerCase();
    const cleanExt = ALLOWED_IMAGE_EXTS.test(rawExt) ? rawExt : ".jpg";
    const filename = `student-${Date.now()}-${crypto.randomUUID()}${cleanExt}`;
    const filePath = path.join(uploadsDir, filename);

    await fs.promises.writeFile(filePath, fileBuffer);

    const safeBaseUrl = process.env.BACKEND_URL || `${req.protocol}://${req.get("host")}`;
    return `${safeBaseUrl}/uploads/${filename}`;
  }
};

// Dedicated chat image uploader (Preserves aspect ratio, no face cropping, handles memes/photos)
export const uploadChatImage = async (fileBuffer, originalname, req) => {
  if (!hasValidImageMagicBytes(fileBuffer)) {
    throw new Error("Invalid or corrupted image file signature.");
  }

  const isCloudinaryConfigured =
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET;

  if (isCloudinaryConfigured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
    });

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: "ymca-chat-photos",
          transformation: [
            { width: 1400, crop: "limit", quality: "auto" },
          ],
        },
        (error, result) => {
          if (error) return reject(error);
          resolve(result.secure_url);
        }
      );
      stream.end(fileBuffer);
    });
  } else {
    // Local storage fallback
    const uploadsDir = path.resolve("public/uploads");
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const rawExt = path.extname(originalname || "").toLowerCase();
    const cleanExt = ALLOWED_IMAGE_EXTS.test(rawExt) ? rawExt : ".jpg";
    const filename = `chat-${Date.now()}-${crypto.randomUUID()}${cleanExt}`;
    const filePath = path.join(uploadsDir, filename);

    await fs.promises.writeFile(filePath, fileBuffer);

    const safeBaseUrl = process.env.BACKEND_URL || `${req.protocol}://${req.get("host")}`;
    return `${safeBaseUrl}/uploads/${filename}`;
  }
};
