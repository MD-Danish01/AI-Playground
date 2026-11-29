import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { Chat } from "@/models/chat.schema";
import connectDB from "@/lib/connectdb";
import mongoose from "mongoose";

export async function GET(request) {
  try {
    const [, session] = await Promise.all([connectDB(), auth()]);

    if (!session) {
      return NextResponse.redirect(
        new URL("/login", request.url),
      );
    }

    const userId = new mongoose.Types.ObjectId(session.user.id);

    const existingNewChat = await Chat.findOne({
      userId: userId,
      chatName: "New Chat",
    })
      .select("_id")
      .lean();

    if (existingNewChat) {
      return NextResponse.json({ chatId: existingNewChat._id });
    }

    const newChat = await Chat.create({
      userId: userId,
      chatName: "New Chat",
      messages: [],
    });

    return NextResponse.json({ chatId: newChat._id });
  } catch (error) {
    console.error("Error creating new chat:", error);
    return NextResponse.json(
      { error: "Failed to create new chat" },
      { status: 500 },
    );
  }
}
