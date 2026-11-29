import { NextResponse } from "next/server";
import { z } from "zod";
import { Chat } from "@/models/chat.schema";
import connectDB from "@/lib/connectdb";
import { runAgentWithFallback, titleAgent } from "@/lib/aiClient";

const titleRequestSchema = z.object({
  chatId: z.string().trim().min(1, "chatId is required"),
  messages: z
    .array(
      z.object({
        role: z.string(),
        content: z.string(),
      }),
    )
    .min(1, "messages are required"),
});

function buildFallbackTitle(text) {
  const words = String(text || "")
    .replace(/[^\w\s-]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);

  if (words.length === 0) return "General Discussion";
  return words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function sanitizeTitle(rawTitle, fallbackInput) {
  const cleaned = String(rawTitle || "")
    .replace(/["'`*_#]/g, "")
    .replace(/^(title|the title|here is)\s*:\s*/i, "")
    .trim();

  if (!cleaned) return buildFallbackTitle(fallbackInput);
  return cleaned.split(/\s+/).slice(0, 4).join(" ");
}

export async function POST(request) {
  try {
    const rawBody = await request.json();
    const parsed = titleRequestSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "messages and chatId are required",
        },
        { status: 400 },
      );
    }

    const { messages, chatId } = parsed.data;

    await connectDB();

    const DBchat = await Chat.findById(chatId);
    if (!DBchat) {
      return NextResponse.json(
        { error: "chat is not found." },
        { status: 404 },
      );
    }

    // Avoid spending tokens if this chat already has a custom title.
    if (
      DBchat.chatName &&
      DBchat.chatName !== "New Chat" &&
      DBchat.chatName !== "General Discussion"
    ) {
      return NextResponse.json(
        { generatedTitle: DBchat.chatName },
        { status: 200 },
      );
    }

    const firstUserMessage = messages.find((msg) => msg.role === "user");
    const promptSnippet = String(firstUserMessage?.content || "")
      .trim()
      .slice(0, 240);

    if (!promptSnippet) {
      return NextResponse.json(
        { generatedTitle: DBchat.chatName || "General Discussion" },
        { status: 200 },
      );
    }

    let title;
    try {
      const result = await runAgentWithFallback(titleAgent, promptSnippet);
      title = sanitizeTitle(result.finalOutput, promptSnippet);
    } catch (error) {
      // Never fail or consume retries on tight 1,000 output TPM limits for titles.
      console.warn("Title generation fallback used:", error?.message);
      title = buildFallbackTitle(promptSnippet);
    }

    if (title) {
      DBchat.chatName = title;
      await DBchat.save();
    }

    return NextResponse.json({ generatedTitle: title }, { status: 200 });
  } catch (error) {
    console.error("Error in generatedTitle:", error?.message || error);
    return NextResponse.json(
      {
        error:
          error?.message || "An error occurred while processing the request",
      },
      { status: 500 },
    );
  }
}
