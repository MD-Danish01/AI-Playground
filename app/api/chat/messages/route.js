import { Chat } from "@/models/chat.schema";
import connectDB from "@/lib/connectdb";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    await connectDB();
    const { searchParams } = new URL(request.url);
    const chatId = searchParams.get("chatId");

    if (!chatId) {
      return NextResponse.json(
        { error: "chatId is required" },
        { status: 400 },
      );
    }

    const chat = await Chat.findById(chatId).lean();
    const chatName = chat?.chatName || "New Chat";

    if (!chat) {
      return NextResponse.json({ error: "Chat not found" }, { status: 404 });
    }


    //format messages
    const formatedMessages = chat.messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
      workDurationMs: msg.workDurationMs || 0,
      workSteps: Array.isArray(msg.workSteps) ? msg.workSteps : [],
      attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
      citations: Array.isArray(msg.citations) ? msg.citations : [],
      isIncomplete: Boolean(msg.isIncomplete),
    }));

    return NextResponse.json(
      { messages: formatedMessages, chatName },
      { status: 200 },
    );
  } catch (error) {
    console.error("❌ Error in chatData:", error.message);
    return NextResponse.json(
      {
        error:
          error.message || "An error occurred while processing the request",
      },
      { status: 500 },
    );
  }
}
