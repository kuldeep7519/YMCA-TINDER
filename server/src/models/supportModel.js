import mongoose from "mongoose";

const supportMessageSchema = new mongoose.Schema({
  senderRole: {
    type: String,
    enum: ["student", "admin"],
    required: true,
  },
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  text: {
    type: String,
    required: true,
    trim: true,
    maxLength: 2000,
  },
  isReadByStudent: {
    type: Boolean,
    default: false,
  },
  isReadByAdmin: {
    type: Boolean,
    default: false,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

const supportThreadSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
      index: true,
    },
    messages: {
      type: [supportMessageSchema],
      default: [],
    },
    status: {
      type: String,
      enum: ["open", "resolved"],
      default: "open",
    },
    unreadForAdmin: {
      type: Number,
      default: 0,
    },
    unreadForStudent: {
      type: Number,
      default: 0,
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    lastMessagePreview: {
      type: String,
      trim: true,
      maxLength: 200,
      default: "",
    },
  },
  { timestamps: true }
);

const SupportThread = mongoose.model("SupportThread", supportThreadSchema);
export default SupportThread;
