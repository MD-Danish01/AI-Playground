import OpenAI from "openai";
import {
  Agent,
  retryPolicies,
  run,
  setDefaultOpenAIClient,
  setOpenAIAPI,
  setTracingDisabled,
} from "@openai/agents";
import { customWebSearch } from "./tools/customWebSearch";

setTracingDisabled(true);

export const groqClient = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

setDefaultOpenAIClient(groqClient);
setOpenAIAPI("chat_completions");

export const PRIMARY_MODEL = process.env.GROQ_MODEL || "qwen/qwen3.8-27b";
export const TITLE_MODEL = process.env.GROQ_TITLE_MODEL || PRIMARY_MODEL;

// Groq OTPM limit is 1,000 output tokens/min on qwen/qwen3.8-27b.
export const MAX_CHAT_OUTPUT_TOKENS =
  Number(process.env.GROQ_MAX_OUTPUT_TOKENS) || 880;
export const MAX_SUMMARY_OUTPUT_TOKENS = 160;
export const MAX_TITLE_OUTPUT_TOKENS = 96;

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

const buildChatInstructions = () => {
  const today = new Date().toISOString().slice(0, 10);
  return [
    `Be clear, accurate, and concise. Today: ${today}.`,
    "Use `custom_web_search` for current/recent events, news, latest versions/docs, prices, or uncertain facts.",
    "Skip search for greetings, timeless concepts, coding/math help, or answers in uploaded PDFs.",
    "Prefer 1 concise search query (max 2); cite URLs as markdown links; never fabricate if search fails.",
    "When PDF excerpts are provided, ground answers in them, cite filenames/pages, and note what is missing.",
    "Give a complete answer in one turn. Never use 'Part 1 of 2' labels or ask the user to reply 'continue'.",
    "When continuing, resume seamlessly with no repetition or headers.",
    "End complete answers with 1-2 brief follow-up points.",
  ].join(" ");
};

const chatModelSettings = {
  maxTokens: MAX_CHAT_OUTPUT_TOKENS,
  temperature: 0.4,
  retry: sharedRetrySettings,
  ...optionalReasoning,
};

export const chatAgent = new Agent({
  name: "AI Assistant",
  instructions: buildChatInstructions,
  model: PRIMARY_MODEL,
  modelSettings: {
    ...chatModelSettings,
    parallelToolCalls: false,
  },
  tools: [customWebSearch],
});

const noThinkChatModelSettings = {
  maxTokens: MAX_CHAT_OUTPUT_TOKENS,
  temperature: 0.4,
  retry: sharedRetrySettings,
};

export const synthesisAgent = new Agent({
  name: "AI Assistant",
  instructions: () => {
    const today = new Date().toISOString().slice(0, 10);
    return [
      `Be clear, accurate, and concise. Today: ${today}.`,
      "Write a complete answer using the provided web search results. Cite URLs as markdown links. Do not call tools.",
      "End with 1-2 brief follow-up points.",
      "/no_think",
    ].join(" ");
  },
  model: PRIMARY_MODEL,
  modelSettings: noThinkChatModelSettings,
  tools: [],
});

export function isMaxTurnsError(error) {
  return (
    error?.name === "MaxTurnsExceededError" ||
    String(error?.message || "").includes("Max turns")
  );
}

export const continuationAgent = new Agent({
  name: "AI Assistant",
  instructions: () =>
    [
      "Resume the previous unfinished answer seamlessly from the exact stopping point.",
      "Do not repeat earlier text, code, or headers. Do not call tools.",
      "End with 1-2 brief follow-up points.",
      "/no_think",
    ].join(" "),
  model: PRIMARY_MODEL,
  modelSettings: noThinkChatModelSettings,
  tools: [],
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
  instructions: [
    "Generate a concise, descriptive 2-5 word plain-text chat title summarizing the user's topic or intent.",
    "Do not simply copy the first words of the message; capture the core subject (e.g., 'React State Management', 'Python CSV Parser').",
    "Return only the title in Title Case with no quotes, punctuation, markdown, or explanation.",
    "If the message is just a greeting or too vague to summarize, return General Discussion.",
    "/no_think",
  ].join(" "),
  model: TITLE_MODEL,
  modelSettings: {
    maxTokens: MAX_TITLE_OUTPUT_TOKENS,
    temperature: 0.3,
    retry: sharedRetrySettings,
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
  { signal, context, maxTurns = 3, fallbackRunner } = {},
) {
  try {
    return await run(agent, input, {
      stream: true,
      signal,
      context,
      maxTurns,
    });
  } catch (error) {
    if (typeof fallbackRunner === "function") {
      return await fallbackRunner(error);
    }
    throw error;
  }
}

/**
 * Removes inline `<think>...</think>` reasoning blocks (including any unclosed
 * trailing `<think>` block) from non-streamed model output.
 */
export function stripThinkTags(text) {
  return String(text ?? "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .trim();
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

export function getLastTurnOutputTokens(result) {
  const responses = result?.rawResponses || [];
  const last = responses[responses.length - 1];
  return last?.usage?.outputTokens || 0;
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
