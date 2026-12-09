import { assistant, system, user } from "@openai/agents";

export const RECENT_WINDOW = 4;
export const SUMMARY_BATCH_SIZE = 4;
export const OVERFLOW_CHAR_THRESHOLD = 3000;
export const MAX_HISTORICAL_MSG_CHARS = 1800;
export const MAX_OVERFLOW_MSG_CHARS = 500;

export function truncateMiddle(text, maxChars) {
  const value = String(text ?? "");
  if (value.length <= maxChars) return value;
  const head = Math.floor(maxChars * 0.65);
  const tail = Math.max(0, maxChars - head - 24);
  return `${value.slice(0, head)}\n...[truncated]...\n${value.slice(-tail)}`;
}

function toAgentMessage(msg, maxChars) {
  const text = truncateMiddle(msg.content, maxChars);
  return msg.role === "assistant" ? assistant(text) : user(text);
}

/**
 * Builds a token-bounded input thread from existing summary, compact overflow,
 * recent turns, and the current user message without spending output tokens upfront.
 */
export function buildTokenEfficientThread(
  DbChat,
  currentUserContent,
  retrievedContext = "",
) {
  const messages = DbChat.messages || [];
  const total = messages.length;
  const splitIndex = Math.max(0, total - RECENT_WINDOW);
  const summarizedUpTo = Math.min(DbChat.summarizedUpTo || 0, splitIndex);
  const contextSummary = DbChat.contextSummary || "";

  const inputItems = [];

  if (contextSummary) {
    inputItems.push(
      system(`Earlier conversation summary:\n${contextSummary}`),
    );
  }

  // Include any unsummarized messages before the recent window in compact form
  const remainingOverflow = messages.slice(summarizedUpTo, splitIndex);
  for (const msg of remainingOverflow) {
    inputItems.push(toAgentMessage(msg, MAX_OVERFLOW_MSG_CHARS));
  }

  // Include recent turns with generous limit to preserve immediate context
  const recentMessages = messages.slice(splitIndex);
  for (const msg of recentMessages) {
    inputItems.push(toAgentMessage(msg, MAX_HISTORICAL_MSG_CHARS));
  }

  if (retrievedContext) {
    inputItems.push(
      system(
        [
          "Retrieved excerpts from PDF documents uploaded in this chat:",
          retrievedContext,
          "Use these excerpts if they are relevant to the user's request, and mention the source file or page number when helpful. If the user's question is unrelated to the documents, answer normally without forcing these excerpts into the reply.",
        ].join("\n\n"),
      ),
    );
  }

  inputItems.push(user(currentUserContent));

  return inputItems;
}

/**
 * Compacts older turns into DbChat.contextSummary after the main response
 * so background summarization never steals output tokens from the user's reply.
 */
export async function compactOverflowIfNeeded(DbChat, summarizeOverflow) {
  if (typeof summarizeOverflow !== "function") return;

  const messages = DbChat.messages || [];
  const splitIndex = Math.max(0, messages.length - RECENT_WINDOW);
  const summarizedUpTo = Math.min(DbChat.summarizedUpTo || 0, splitIndex);
  const overflow = messages.slice(summarizedUpTo, splitIndex);

  if (overflow.length === 0) return;

  const overflowChars = overflow.reduce(
    (sum, m) => sum + String(m.content || "").length,
    0,
  );

  const shouldCompact =
    overflow.length >= SUMMARY_BATCH_SIZE ||
    overflowChars >= OVERFLOW_CHAR_THRESHOLD;

  if (!shouldCompact) return;

  try {
    const nextSummary = await summarizeOverflow(
      DbChat.contextSummary || "",
      overflow,
    );
    if (nextSummary && nextSummary.trim()) {
      DbChat.contextSummary = nextSummary.trim();
      DbChat.summarizedUpTo = splitIndex;
    }
  } catch (error) {
    console.warn("Skipping context compaction this turn:", error?.message);
  }
}
