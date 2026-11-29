import http from "http";
import path from "path";
import connectDB from "./config/database.js";
import dotenv from "dotenv";
import cors from "cors";
import express from "express";
import cookieparser from "cookie-parser";
import helmet from "helmet";
import authRouter from "./routes/autherizationroutes.js";
import ProfileRoute from "./routes/profileRoutes.js";
import connectionRouter from "./routes/connectionRoutes.js";
import userRouter from "./routes/userRoutes.js";
import chatRouter from "./routes/chatRoutes.js";
import uploadRouter from "./routes/uploadRoutes.js";
import adminRouter from "./routes/adminRoutes.js";
import initializeSocket from "./utils/socket.js";
import { apiLimiter } from "./middleware/rateLimiters.js";

dotenv.config();

const app = express();
app.disable("x-powered-by");

// Enable trust proxy for Nginx / Cloudflare reverse proxy deployment
app.set("trust proxy", 1);

// Enforce strict security headers across API responses
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: false, // SPA HTML CSP should be configured in Nginx
  })
);

// Disable ETags globally to prevent stale 304 Not Modified caching on dynamic dating APIs
app.set("etag", false);

// Prevent browser and proxy caching on dynamic campus API endpoints
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  next();
});

const server = http.createServer(app);

// Initialize Socket.io real-time engine
const io = initializeSocket(server);
app.set("io", io);

app.use(cookieparser());

const allowedOrigins = [
  "https://ymcamatch.in",
  "https://www.ymcamatch.in",
  ...(process.env.NODE_ENV !== "production"
    ? ["http://localhost:5173", "http://localhost:5174", "http://127.0.0.1:5173"]
    : []),
];

if (process.env.CLIENT_URL) {
  allowedOrigins.push(process.env.CLIENT_URL);
}

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow same-origin / server-to-server requests with no Origin header, or strictly allowlisted domains
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("CORS policy: Origin not allowed"), false);
    },
    credentials: true,
  })
);

// Bounded JSON/urlencoded payload limits (images use multipart upload capped at 5MB)
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ limit: "2mb", extended: true }));

// Global rate limiter across API traffic
app.use(apiLimiter);

// Serve locally uploaded files safely when local fallback is active
app.use(
  "/uploads",
  express.static(path.resolve("public/uploads"), {
    setHeaders: (res) => {
      res.set("X-Content-Type-Options", "nosniff");
      res.set("Content-Security-Policy", "default-src 'none'; img-src 'self'");
    },
  })
);

// Routes - Support both root `/` and `/api` prefix for seamless production reverse proxying (Nginx/Render/Vercel)
const mountRoutes = (basePath = "") => {
  app.use(basePath, authRouter);
  app.use(basePath, ProfileRoute);
  app.use(basePath, connectionRouter);
  app.use(basePath, userRouter);
  app.use(basePath, chatRouter);
  app.use(basePath, uploadRouter);
  app.use(basePath, adminRouter);
};

mountRoutes("");
mountRoutes("/api");

// Bulletproof Crash Guards - prevents the server process from crashing on unhandled errors
process.on("unhandledRejection", (reason, promise) => {
  console.error("⚠️ Unhandled Rejection at:", promise, "reason:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("⚠️ Uncaught Exception caught by guard:", err);
});

// Connect DB first, then start HTTP + Socket.io server
const PORT = process.env.PORT || 7777;
connectDB()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`🚀 Server listening on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("❌ Database connection failed:", err.message);
  });
