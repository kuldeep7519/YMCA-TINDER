import mongoose from "mongoose";

const ConnectionSchema = new mongoose.Schema(
  {
    fromuserid: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    touserid: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    status: {
      type: String,
      enum: ["interested", "accepted", "rejected", "ignored", "superlike"],
      required: true,
    },
  },
  { timestamps: true }
);

// Compound indexes for fast forward/reverse connection & request queries
ConnectionSchema.index({ fromuserid: 1, touserid: 1 });
ConnectionSchema.index({ touserid: 1, status: 1 });
ConnectionSchema.index({ fromuserid: 1, status: 1 });

const connectionModel = mongoose.model("connectionModel", ConnectionSchema);
export default connectionModel;
