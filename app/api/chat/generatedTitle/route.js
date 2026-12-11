import { NextResponse } from "next/server";
import { z } from "zod";
import { Chat } from "@/models/chat.schema";
import connectDB from "@/lib/connectdb";
import {
  runAgentWithFallback,
  stripThinkTags,
  titleAgent,
} from "@/lib/aiClient";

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

const FALLBACK_STOP_WORDS = new Set([
  "a",
  "about",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "build",
  "by",
  "can",
  "could",
  "create",
  "do",
  "does",
  "explain",
  "for",
  "from",
  "give",
  "hello",
  "help",
  "hey",
  "hi",
  "how",
  "i",
  "in",
  "is",
  "it",
  "make",
  "me",
  "my",
  "need",
  "of",
  "on",
  "or",
  "please",
  "show",
  "tell",
  "that",
  "the",
  "there",
  "this",
  "to",
  "want",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "would",
  "write",
  "you",
  "your",
]);

function buildFallbackTitle(text) {
  const words = String(text || "")
    .replace(/[^\w\s-]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const keywords = words.filter(
    (w) => !FALLBACK_STOP_WORDS.has(w.toLowerCase()),
  );
  const selected = keywords.slice(0, 4);

  if (selected.length === 0) return "General Discussion";
  return selected
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function sanitizeTitle(rawTitle, fallbackInput) {
  const withoutThink = stripThinkTags(rawTitle);
  const cleaned = withoutThink
    .replace(/\/no_think/gi, "")
    .replace(/["'`*_#]/g, "")
    .replace(/^(title|the title|chat title|here is)\s*:\s*/i, "")
    .replace(/^[\s.,:;!?-]+|[\s.,:;!?-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return buildFallbackTitle(fallbackInput);
  return cleaned.split(/\s+/).slice(0, 5).join(" ");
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

    const titlePrompt = [
      "Summarize the topic of this conversation into a 2-5 word title.",
      `User message: ${promptSnippet}`,
    ].join("\n\n");

    let title;
    try {
      const result = await runAgentWithFallback(titleAgent, titlePrompt);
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
