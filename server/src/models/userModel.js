import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    firstName: {
      type: String,
      required: true,
      trim: true,
      minLength: 2,
      maxLength: 20,
    },
    lastName: {
      type: String,
      trim: true,
      maxLength: 20,
    },
    email: {
      type: String,
      unique: true,
      trim: true,
      required: true,
      lowercase: true,
      maxLength: 100,
      validate(value) {
        if (value.includes("+")) {
          throw new Error("Email aliases and plus-tags (+tag) are strictly blocked on YMCA Match. Please use your standard email.");
        }
        if (!/^[a-zA-Z0-9._%-]+@(?:gmail\.com|jcboseust\.ac\.in)$/i.test(value)) {
          throw new Error("Only genuine @gmail.com email addresses are allowed! Disposable or temp-mails are blocked.");
        }
      },
    },
    password: {
      type: String,
      trim: true,
      required: true,
      select: false,
    },
    age: {
      type: Number,
      min: 18,
      max: 60,
    },
    gender: {
      type: String,
      enum: {
        values: ["male", "female", "others"],
        message: "{VALUE} is not a valid gender",
      },
      required: true,
    },
    branch: {
      type: String,
      required: true,
      trim: true,
      maxLength: 100,
    },
    year: {
      type: String,
      required: true,
      trim: true,
      maxLength: 50,
    },
    photoUrl: {
      type: String,
      required: [true, "Profile photo is compulsory"],
      validate(value) {
        if (!value || value.startsWith("blob:") || !/^https?:\/\//i.test(value)) {
          throw new Error("Invalid profile photo URL. Please upload a real photo.");
        }
      },
    },
    bio: {
      type: String,
      maxLength: 250,
      default: "Hey there! I am a student at JC Bose UST (YMCA).",
    },
    interest: {
      type: [String],
      default: [],
      validate(arr) {
        if (!Array.isArray(arr) || arr.length > 20 || arr.some((item) => typeof item !== "string" || item.length > 50)) {
          throw new Error("Interests must be an array of at most 20 short tags.");
        }
      },
    },
    isPaused: {
      type: Boolean,
      default: false,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    isBanned: {
      type: Boolean,
      default: false,
    },
    banReason: {
      type: String,
      default: "",
      trim: true,
      maxLength: 300,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    dailySwipesCount: {
      type: Number,
      default: 0,
    },
    lastSwipeDate: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

userSchema.index({ isBanned: 1, isPaused: 1, gender: 1 });
userSchema.index({ createdAt: -1 });

userSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.password;
    delete ret.__v;
    return ret;
  },
});

const User = mongoose.model("User", userSchema);
export default User;
