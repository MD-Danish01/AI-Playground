import { tool } from "@openai/agents";

const MAX_RESULTS = 3;
const MAX_SNIPPET_CHARS = 220;
const MAX_TOTAL_OUTPUT_CHARS = 1000;
const MAX_SEARCHES_PER_REQUEST = 2;
const SEARCH_TIMEOUT_MS = 8000;
const VALID_TIME_RANGES = new Set(["day", "week", "month", "year"]);

function truncateText(text, maxChars) {
  const cleaned = String(text ?? "").replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 3).trimEnd()}...`;
}

export const customWebSearch = tool({
  name: "custom_web_search",
  description:
    "Search live web for current events, news, latest versions, prices, or uncertain facts. Only accepts a keyword `query` string (plus optional `topic` and `timeRange`). Cannot open URLs or paginate results; never pass `id` or `cursor`.",
  strict: false,
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "Short keyword search query.",
      },
      topic: {
        type: "string",
        enum: ["general", "news"],
        description: "Optional topic filter: 'general' or 'news'.",
      },
      timeRange: {
        type: "string",
        enum: ["day", "week", "month", "year"],
        description: "Optional recency filter.",
      },
    },
    required: [],
    additionalProperties: true,
  },
  execute: async (args, runContext) => {
    const apiKey = process.env.TAVILY_API_KEY;
    if (!apiKey) {
      return "Search unavailable: TAVILY_API_KEY missing.";
    }

    const normalizedQuery = String(args?.query ?? "").trim();
    if (normalizedQuery.length < 2) {
      return "Invalid call: custom_web_search only accepts a keyword `query` string (not `id` or `cursor`) and cannot open or paginate pages. Answer using results already retrieved or call again with {\"query\": \"...\"}.";
    }

    const topic = args?.topic === "news" ? "news" : "general";
    const timeRange = VALID_TIME_RANGES.has(args?.timeRange)
      ? args.timeRange
      : undefined;
    const cacheKey = `${normalizedQuery.toLowerCase()}::${topic}::${timeRange || ""}`;
    const ctx = runContext?.context;
    const searchCache = ctx?.searchCache;

    if (searchCache instanceof Map && searchCache.has(cacheKey)) {
      return searchCache.get(cacheKey);
    }

    if (ctx) {
      const count = ctx.searchCount || 0;
      if (count >= MAX_SEARCHES_PER_REQUEST) {
        return "Search limit reached for this turn. Answer concisely using the results already retrieved.";
      }
      ctx.searchCount = count + 1;
    }

    const payload = {
      api_key: apiKey,
      query: normalizedQuery,
      search_depth: "basic",
      max_results: MAX_RESULTS,
      topic: topic || "general",
    };

    if (timeRange) {
      payload.time_range = timeRange;
    }

    try {
      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        return `Search failed (HTTP ${response.status}). Do not fabricate live facts.`;
      }

      const data = await response.json();
      const results = Array.isArray(data?.results) ? data.results : [];

      if (results.length === 0) {
        return `No results for "${normalizedQuery}".`;
      }

      const lines = [];
      let totalChars = 0;

      for (let i = 0; i < results.length; i += 1) {
        const r = results[i];
        const title = truncateText(r?.title || "Untitled", 80);
        const url = String(r?.url || "").trim();
        const snippet = truncateText(r?.content, MAX_SNIPPET_CHARS);
        const entry = `${i + 1}. ${title} (${url})\n${snippet}`;

        if (totalChars > 0 && totalChars + entry.length > MAX_TOTAL_OUTPUT_CHARS) {
          break;
        }
        lines.push(entry);
        totalChars += entry.length;
      }

      const baseOutput = lines.join("\n\n");
      const isFinalSearch =
        ctx && ctx.searchCount >= MAX_SEARCHES_PER_REQUEST;
      const output = isFinalSearch
        ? `${baseOutput}\n\n[Search budget reached. Do NOT call custom_web_search again. Write your complete answer now using the results above.]`
        : baseOutput;

      if (searchCache instanceof Map) {
        searchCache.set(cacheKey, output);
      }

      return output;
    } catch (err) {
      const isTimeout =
        err?.name === "TimeoutError" || err?.name === "AbortError";
      console.error("custom_web_search error:", err?.message || err);
      return isTimeout
        ? `Search timed out for "${normalizedQuery}".`
        : `Search error for "${normalizedQuery}".`;
    }
  },
});
