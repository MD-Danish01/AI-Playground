import mongoose from "mongoose";

const ChatSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    chatName: {
      type: String,
      default: "New Chat",
    },
    contextSummary: {
      type: String,
      default: "",
    },
    summarizedUpTo: {
      type: Number,
      default: 0,
    },
    messages: [
      {
        role: {
          type: String,
          enum: ["user", "assistant"],
          required: true,
        },
        content: {
          type: String,
          required: true,
        },
        createdAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
  },
  { timestamps: true },
);

export const Chat = mongoose.models.Chat || mongoose.model("Chat", ChatSchema);
