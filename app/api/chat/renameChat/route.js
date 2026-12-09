import { auth } from "@/auth";
import connectDB from "@/lib/connectdb";
import { Chat } from "@/models/chat.schema";
import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { z } from "zod";

const MAX_CHAT_NAME_LENGTH = 100;

const renameChatSchema = z.object({
  chatId: z
    .string()
    .trim()
    .min(1, "chatId is required")
    .refine((val) => mongoose.Types.ObjectId.isValid(val), "Invalid chatId"),
  chatName: z
    .string()
    .transform((val) => val.replace(/\s+/g, " ").trim())
    .refine((val) => val.length > 0, "Chat name cannot be empty")
    .refine(
      (val) => val.length <= MAX_CHAT_NAME_LENGTH,
      `Chat name must be ${MAX_CHAT_NAME_LENGTH} characters or less`,
    )
    .refine(
      (val) => val.toLowerCase() !== "new chat",
      'Chat name cannot be "New Chat"',
    ),
});

export async function PATCH(request) {
  try {
    const [, session] = await Promise.all([connectDB(), auth()]);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody = await request.json();
    const parsed = renameChatSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid request payload",
        },
        { status: 400 },
      );
    }

    const { chatId, chatName } = parsed.data;
    const userId = new mongoose.Types.ObjectId(session.user.id);

    const updatedChat = await Chat.findOneAndUpdate(
      { _id: chatId, userId },
      { $set: { chatName } },
      { new: true },
    )
      .select("_id chatName")
      .lean();

    if (!updatedChat) {
      return NextResponse.json({ error: "Chat not found" }, { status: 404 });
    }

    return NextResponse.json(
      {
        chat: {
          _id: String(updatedChat._id),
          chatName: updatedChat.chatName,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error renaming chat:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to rename chat" },
      { status: 500 },
    );
  }
}
