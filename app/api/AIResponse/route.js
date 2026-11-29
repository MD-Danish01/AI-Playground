import { NextResponse } from "next/server";
import { z } from "zod";
import { Chat } from "@/models/chat.schema";
import connectDB from "@/lib/connectdb";
import {
  chatAgent,
  extractTokenUsage,
  finalizeAssistantOutput,
  isRateLimitOrQuotaError,
  runAgentWithFallback,
  summarizerAgent,
  wasTruncatedByLength,
} from "@/lib/aiClient";
import {
  buildTokenEfficientThread,
  compactOverflowIfNeeded,
  truncateMiddle,
} from "@/lib/chatContext";

const aiRequestSchema = z.object({
  chatId: z.string().trim().min(1, "chatId is required"),
  userMessage: z.object({
    content: z.string().trim().min(1, "User message content is required"),
  }),
});

async function summarizeOverflow(existingSummary, overflowMessages) {
  const transcript = overflowMessages
    .map((msg) => `${msg.role}: ${truncateMiddle(msg.content, 400)}`)
    .join("\n");

  const prompt = existingSummary
    ? `Previous summary:\n${existingSummary}\n\nNew messages:\n${transcript}`
    : `Messages:\n${transcript}`;

  const result = await runAgentWithFallback(summarizerAgent, prompt);
  return result.finalOutput;
}

export async function POST(request) {
  try {
    const rawBody = await request.json();
    const parsed = aiRequestSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "User message and chatId are required",
        },
        { status: 400 },
      );
    }

    const { chatId, userMessage } = parsed.data;
    const userContent = userMessage.content;

    await connectDB();

    const DbChat = await Chat.findById(chatId);
    if (!DbChat) {
      return NextResponse.json(
        { error: "Chat session not found" },
        { status: 404 },
      );
    }

    const inputThread = buildTokenEfficientThread(DbChat, userContent);

    const result = await runAgentWithFallback(chatAgent, inputThread);

    if (!result.finalOutput) {
      throw new Error("No response content received from agent");
    }

    const truncated = wasTruncatedByLength(result);
    const assistantMessage = finalizeAssistantOutput(
      result.finalOutput,
      truncated,
    );
    const usage = extractTokenUsage(result);

    DbChat.messages.push({
      role: "user",
      content: userContent,
    });

    DbChat.messages.push({
      role: "assistant",
      content: assistantMessage,
    });

    // Only run background summarization if enough OTPM headroom remains this minute.
    if (usage.outputTokens <= 750) {
      await compactOverflowIfNeeded(DbChat, summarizeOverflow);
    }

    await DbChat.save();

    return NextResponse.json(
      {
        role: "assistant",
        content: assistantMessage,
        chatId,
        truncated,
        usage,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error in AIResponse:", error?.message || error);

    if (isRateLimitOrQuotaError(error)) {
      return NextResponse.json(
        {
          error:
            "Rate limit reached on Groq free tier. Please wait a moment and try again.",
        },
        { status: 429 },
      );
    }

    return NextResponse.json(
      {
        error:
          error?.message || "An error occurred while processing the request",
      },
      { status: 500 },
    );
  }
}
