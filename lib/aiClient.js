import OpenAI from "openai";
import {
  Agent,
  retryPolicies,
  run,
  setDefaultOpenAIClient,
  setOpenAIAPI,
  setTracingDisabled,
  tool,
} from "@openai/agents";
import {
  extractCitationsFromChunks,
  formatRetrievedChunks,
  retrieveDocumentContext,
} from "@/lib/ragClient";

setTracingDisabled(true);

export const groqClient = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

setDefaultOpenAIClient(groqClient);
setOpenAIAPI("chat_completions");

export const PRIMARY_MODEL = process.env.GROQ_MODEL || "qwen/qwen3.8-27b";

// Groq OTPM limit is 1,000 output tokens/min on qwen/qwen3.8-27b.
export const MAX_CHAT_OUTPUT_TOKENS =
  Number(process.env.GROQ_MAX_OUTPUT_TOKENS) || 880;
export const MAX_SUMMARY_OUTPUT_TOKENS = 160;
export const MAX_TITLE_OUTPUT_TOKENS = 48;

const sharedRetrySettings = {
  maxRetries: 1,
  policy: retryPolicies.any(
    retryPolicies.networkError(),
    retryPolicies.httpStatus([500, 502, 503]),
  ),
  backoff: {
    initialDelayMs: 800,
    maxDelayMs: 2500,
    multiplier: 2,
    jitter: true,
  },
};

const optionalReasoning = process.env.GROQ_REASONING_EFFORT
  ? { reasoning: { effort: process.env.GROQ_REASONING_EFFORT } }
  : {};

export const retrieveDocumentContextTool = tool({
  name: "retrieve_document_context",
  description:
    "Search and retrieve relevant excerpts from PDF documents uploaded in the current chat. Use this whenever the user asks about an uploaded PDF/document or asks a question that may be answered by uploaded material.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Concise search query describing the information to retrieve from the uploaded PDF documents.",
      },
    },
    required: ["query"],
    additionalProperties: false,
  },
  strict: false,
  execute: async ({ query }, runContext, details) => {
    const chatId = runContext?.context?.chatId;
    if (!chatId) {
      return "Document retrieval is unavailable because chatId is missing.";
    }

    const result = await retrieveDocumentContext({
      query,
      chatId,
      topK: 5,
      signal: details?.signal,
    });

    if (result.error) {
      return `Document retrieval error: ${result.error}`;
    }

    if (!result.hasContext || result.chunks.length === 0) {
      return "No relevant context was found in the uploaded documents for this chat.";
    }

    if (typeof runContext?.context?.onCitations === "function") {
      runContext.context.onCitations(extractCitationsFromChunks(result.chunks));
    }

    const formatted = formatRetrievedChunks(result.chunks);
    return (
      formatted ||
      "No relevant context was found in the uploaded documents for this chat."
    );
  },
});

export const chatAgent = new Agent({
  name: "AI Assistant",
  instructions: [
    "You are a helpful, accurate assistant. Be clear, direct, and concise.",
    "You have access to the retrieve_document_context tool for PDFs uploaded to the current chat.",
    "When the user asks about an uploaded document/PDF or a topic that may be in their uploaded files, call retrieve_document_context first and ground your response in the retrieved excerpts, citing page numbers when available.",
    "For general questions unrelated to uploaded documents, answer directly without calling retrieve_document_context.",
    "If retrieve_document_context returns no relevant context, state clearly that the uploaded document does not contain relevant information rather than inventing details.",
    "Give a complete, self-contained answer in a single response whenever possible.",
    "Never label sections as 'Part 1 of 2', 'Part 2 of 2', etc., and do not ask the user to reply 'continue'.",
    "When continuing an unfinished response, resume seamlessly from the exact point where the previous text stopped without repeating earlier content or adding part headers.",
    "At the end of every complete answer, include 1-2 brief, engaging follow-up points or questions that spark interest in what to explore next.",
  ].join(" "),
  model: PRIMARY_MODEL,
  tools: [retrieveDocumentContextTool],
  modelSettings: {
    maxTokens: MAX_CHAT_OUTPUT_TOKENS,
    temperature: 0.4,
    retry: sharedRetrySettings,
    ...optionalReasoning,
  },
});

export const summarizerAgent = new Agent({
  name: "Context Summarizer",
  instructions:
    "Merge the previous summary and new messages into <=5 compact bullet points preserving user goals, constraints, facts, decisions, and code identifiers. No preamble.",
  model: PRIMARY_MODEL,
  modelSettings: {
    maxTokens: MAX_SUMMARY_OUTPUT_TOKENS,
    temperature: 0.2,
    retry: sharedRetrySettings,
    ...optionalReasoning,
  },
});

export const titleAgent = new Agent({
  name: "Title Generator",
  instructions:
    "Return only a 2-4 word plain-text chat title summarizing the topic. No quotes, punctuation, or explanation. If unclear, return General Discussion.",
  model: PRIMARY_MODEL,
  modelSettings: {
    maxTokens: MAX_TITLE_OUTPUT_TOKENS,
    temperature: 0.2,
    retry: sharedRetrySettings,
    ...optionalReasoning,
  },
});

export function isRateLimitOrQuotaError(error) {
  const status = error?.status ?? error?.statusCode;
  if (status === 429) return true;
  const msg = String(error?.message || "").toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("rate limit") ||
    msg.includes("tokens per minute") ||
    msg.includes("quota")
  );
}

/**
 * Runs an agent with a clean extension point for a secondary provider fallback
 * (e.g., Gemini) when the primary Groq provider hits 429/quota or 5xx errors.
 */
export async function runAgentWithFallback(
  agent,
  input,
  { context, fallbackRunner } = {},
) {
  try {
    return await run(agent, input, { context });
  } catch (error) {
    if (typeof fallbackRunner === "function") {
      return await fallbackRunner(error);
    }
    throw error;
  }
}

/**
 * Streams an agent run with optional AbortSignal, run context, and provider fallback hook.
 */
export async function runAgentStreamWithFallback(
  agent,
  input,
  { signal, context, fallbackRunner } = {},
) {
  try {
    return await run(agent, input, { stream: true, signal, context });
  } catch (error) {
    if (typeof fallbackRunner === "function") {
      return await fallbackRunner(error);
    }
    throw error;
  }
}

/**
 * Separates inline `<think>...</think>` reasoning chunks from visible answer text
 * across arbitrary streaming chunk boundaries.
 */
export function createThinkTagFilter() {
  const OPEN_TAG = "<think>";
  const CLOSE_TAG = "</think>";
  let buffer = "";
  let inThink = false;

  const trailingPartialMatchLength = (text, tag) => {
    const maxLen = Math.min(text.length, tag.length - 1);
    for (let len = maxLen; len > 0; len -= 1) {
      if (tag.startsWith(text.slice(-len))) {
        return len;
      }
    }
    return 0;
  };

  return {
    push(chunk) {
      if (!chunk) return { visible: "", reasoning: "" };
      buffer += chunk;

      let visible = "";
      let reasoning = "";

      while (buffer.length > 0) {
        if (inThink) {
          const closeIndex = buffer.indexOf(CLOSE_TAG);
          if (closeIndex !== -1) {
            reasoning += buffer.slice(0, closeIndex);
            buffer = buffer.slice(closeIndex + CLOSE_TAG.length);
            inThink = false;
            continue;
          }

          const keep = trailingPartialMatchLength(buffer, CLOSE_TAG);
          const safeLen = buffer.length - keep;
          if (safeLen > 0) {
            reasoning += buffer.slice(0, safeLen);
            buffer = buffer.slice(safeLen);
          }
          break;
        }

        const openIndex = buffer.indexOf(OPEN_TAG);
        if (openIndex !== -1) {
          visible += buffer.slice(0, openIndex);
          buffer = buffer.slice(openIndex + OPEN_TAG.length);
          inThink = true;
          continue;
        }

        const keep = trailingPartialMatchLength(buffer, OPEN_TAG);
        const safeLen = buffer.length - keep;
        if (safeLen > 0) {
          visible += buffer.slice(0, safeLen);
          buffer = buffer.slice(safeLen);
        }
        break;
      }

      return { visible, reasoning };
    },

    flush() {
      if (!buffer) return { visible: "", reasoning: "" };
      const tail = buffer;
      buffer = "";
      return inThink
        ? { visible: "", reasoning: tail }
        : { visible: tail, reasoning: "" };
    },
  };
}

export function extractTokenUsage(result) {
  const responses = result?.rawResponses || [];
  return responses.reduce(
    (acc, res) => {
      acc.inputTokens += res?.usage?.inputTokens || 0;
      acc.outputTokens += res?.usage?.outputTokens || 0;
      acc.totalTokens += res?.usage?.totalTokens || 0;
      return acc;
    },
    { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  );
}

export function wasTruncatedByLength(result) {
  const responses = result?.rawResponses || [];
  const last = responses[responses.length - 1];
  const finishReason = last?.providerData?.choices?.[0]?.finish_reason;
  return finishReason === "length";
}

export function detectNeedsContinue(text, isTruncated) {
  if (isTruncated) return true;
  const str = String(text ?? "");
  const fences = str.match(/```/g);
  if (fences && fences.length % 2 === 1) return true;
  const tail = str.slice(-300);
  return /(?:please\s+)?(?:reply|type|say|send|enter)\s+(?:with\s+)?["']?continue["']?/i.test(
    tail,
  );
}

export function stripContinuePrompt(text) {
  return String(text ?? "")
    .replace(
      /(?:\r?\n)+\s*[*_(]*\s*(?:please\s+)?(?:reply|type|say|send|enter)\b[^\n]*\bcontinue\b[^\n]*$/i,
      "",
    )
    .replace(
      /\s*[*_(]+\s*(?:please\s+)?(?:reply|type|say|send|enter)\b[^\n]*\bcontinue\b[^\n]*$/i,
      "",
    )
    .trimEnd();
}

export function joinContinuationText(previousText, continuationText) {
  const prev = String(previousText ?? "");
  const next = String(continuationText ?? "");
  if (!prev) return next;
  if (!next) return prev;

  if (prev.endsWith("\n") || next.startsWith("\n")) {
    return `${prev}${next}`;
  }

  if (/^(?:#{1,6}\s|```|[-*]\s|\d+\.\s)/.test(next)) {
    return `${prev}\n\n${next}`;
  }

  return `${prev}${next}`;
}

export function finalizeAssistantOutput(text, shouldCloseFence) {
  let output = String(text ?? "").trimStart();
  if (!shouldCloseFence) return output.trimEnd();

  output = output.trimEnd();
  // Close any unclosed markdown code fence when the final response is complete.
  const fenceMatches = output.match(/```/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    output += "\n```";
  }

  return output;
}
