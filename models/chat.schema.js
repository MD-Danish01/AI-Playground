import mongoose from "mongoose";

const WorkStepSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
    },
    label: {
      type: String,
      required: true,
    },
    detail: {
      type: String,
      default: "",
    },
    status: {
      type: String,
      enum: ["running", "done", "error"],
      default: "done",
    },
    durationMs: {
      type: Number,
      default: 0,
    },
  },
  { _id: false },
);

const AttachmentSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    size: {
      type: Number,
      default: 0,
    },
    type: {
      type: String,
      default: "application/pdf",
    },
  },
  { _id: false },
);

const CitationSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      default: "",
    },
    fileName: {
      type: String,
      required: true,
    },
    pageNumber: {
      type: Number,
      default: null,
    },
    totalPages: {
      type: Number,
      default: null,
    },
    linesFrom: {
      type: Number,
      default: null,
    },
    linesTo: {
      type: Number,
      default: null,
    },
    snippet: {
      type: String,
      default: "",
    },
  },
  { _id: false },
);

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
        workDurationMs: {
          type: Number,
          default: 0,
        },
        workSteps: {
          type: [WorkStepSchema],
          default: [],
        },
        attachments: {
          type: [AttachmentSchema],
          default: [],
        },
        citations: {
          type: [CitationSchema],
          default: [],
        },
        isIncomplete: {
          type: Boolean,
          default: false,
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

ChatSchema.index({ userId: 1, chatName: 1 });
ChatSchema.index({ userId: 1, createdAt: -1 });

const existingChatModel = mongoose.models.Chat;
const messagesSubSchema = existingChatModel?.schema?.path("messages")?.schema;
const hasUpdatedPaths = Boolean(
  messagesSubSchema?.path("attachments") &&
    messagesSubSchema?.path("citations"),
);

if (existingChatModel && !hasUpdatedPaths) {
  mongoose.deleteModel("Chat");
}

export const Chat = mongoose.models.Chat || mongoose.model("Chat", ChatSchema);
