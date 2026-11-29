import mongoose from "mongoose";

const messageSchema = new mongoose.Schema(
  {
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    text: {
      type: String,
      required: false,
      trim: true,
      maxLength: 2000,
      default: "",
    },
    messageType: {
      type: String,
      enum: ["text", "audio", "image"],
      default: "text",
    },
    imageUrl: {
      type: String,
      default: null,
      validate(value) {
        if (value && !/^https?:\/\//i.test(value)) {
          throw new Error("Invalid image URL scheme.");
        }
      },
    },
    audioUrl: {
      type: String,
      default: null,
      validate(value) {
        if (
          value &&
          !/^https?:\/\//i.test(value) &&
          !/^data:audio\/(webm|mp4|ogg|mpeg|wav)(;\s*codecs=[a-z0-9.,-]+)?;base64,/i.test(value)
        ) {
          throw new Error("Invalid audio format.");
        }
      },
    },
    audioDuration: {
      type: Number,
      default: 0,
    },
    isRead: {
      type: Boolean,
      default: false,
    },
    replyTo: {
      messageId: {
        type: mongoose.Schema.Types.ObjectId,
      },
      text: {
        type: String,
        trim: true,
      },
      senderName: {
        type: String,
        trim: true,
      },
    },
    reactions: [
      {
        userId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        emoji: {
          type: String,
          trim: true,
        },
      },
    ],
  },
  {
    timestamps: true,
  }
);

const chatSchema = new mongoose.Schema(
  {
    participants: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
      },
    ],
    messages: [messageSchema],
    theme: {
      type: String,
      enum: ["classic", "ocean", "sunset", "emerald", "cyberpunk", "rose", "stealth"],
      default: "classic",
      trim: true,
    },
    streak: {
      type: Number,
      default: 0,
    },
    lastMessageDate: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Fast lookup for chat between two users
chatSchema.index({ participants: 1 });

const Chat = mongoose.model("Chat", chatSchema);
export default Chat;
