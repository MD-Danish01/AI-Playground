const DEFAULT_TOP_K = 5;
const DEFAULT_MAX_CONTEXT_CHARS = 4500;
const REQUEST_TIMEOUT_MS = 10000;

export function getRagServerUrl() {
  return process.env.RAG_SERVER_URL?.trim().replace(/\/+$/, "") || "";
}

function getSourceFileName(metadata) {
  const rawSource =
    metadata?.source || metadata?.sourse || metadata?.fileName || "";
  if (!rawSource) return "Uploaded PDF";

  const parts = String(rawSource).split(/[\\/]/).filter(Boolean);
  const baseName = parts[parts.length - 1] || "Uploaded PDF";
  return baseName.replace(/^\d{10,}-\d+-(?=.+)/, "");
}

export function extractCitationsFromChunks(chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0) return [];

  const seen = new Set();
  const citations = [];

  for (const chunk of chunks) {
    const metadata = chunk?.metadata || {};
    const fileName = getSourceFileName(metadata);
    const pageNumber =
      typeof metadata.pageNumber === "number" ? metadata.pageNumber : null;
    const totalPages =
      typeof metadata.totalPages === "number" ? metadata.totalPages : null;
    const linesFrom =
      typeof metadata?.loc?.lines?.from === "number"
        ? metadata.loc.lines.from
        : null;
    const linesTo =
      typeof metadata?.loc?.lines?.to === "number"
        ? metadata.loc.lines.to
        : null;

    const dedupeKey = `${fileName}::${pageNumber ?? "na"}::${linesFrom ?? "na"}-${linesTo ?? "na"}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const rawText = String(chunk?.pageContent ?? chunk?.text ?? "")
      .replace(/\s+/g, " ")
      .trim();
    const snippet =
      rawText.length > 260 ? `${rawText.slice(0, 257)}...` : rawText;

    citations.push({
      id: String(chunk?.id || dedupeKey),
      fileName,
      pageNumber,
      totalPages,
      linesFrom,
      linesTo,
      snippet,
    });
  }

  return citations;
}

function formatChunkHeader(chunk, index) {
  const metadata = chunk?.metadata || {};
  const parts = [`Excerpt ${index + 1}`, `File: ${getSourceFileName(metadata)}`];

  if (metadata.pageNumber != null) {
    parts.push(
      metadata.totalPages != null
        ? `Page: ${metadata.pageNumber}/${metadata.totalPages}`
        : `Page: ${metadata.pageNumber}`,
    );
  }

  const fromLine = metadata?.loc?.lines?.from;
  const toLine = metadata?.loc?.lines?.to;
  if (fromLine != null && toLine != null) {
    parts.push(`Lines: ${fromLine}-${toLine}`);
  }

  return `[${parts.join(" | ")}]`;
}

export function formatRetrievedChunks(
  chunks,
  maxChars = DEFAULT_MAX_CONTEXT_CHARS,
) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return "";
  }

  const sections = [];
  let currentLength = 0;

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const text = String(chunk?.pageContent ?? chunk?.text ?? "").trim();
    if (!text) continue;

    const section = `${formatChunkHeader(chunk, i)}\n${text}`;
    const separatorLength = sections.length > 0 ? 2 : 0;

    if (currentLength + separatorLength + section.length > maxChars) {
      const remaining = maxChars - currentLength - separatorLength;
      if (remaining > 120) {
        sections.push(`${section.slice(0, remaining - 3)}...`);
      }
      break;
    }

    sections.push(section);
    currentLength += separatorLength + section.length;
  }

  return sections.join("\n\n");
}

export async function retrieveDocumentContext({
  query,
  chatId,
  topK = DEFAULT_TOP_K,
  signal,
}) {
  const ragServerUrl = getRagServerUrl();
  if (!ragServerUrl) {
    return {
      hasContext: false,
      chunks: [],
      error: "RAG_SERVER_URL is not configured.",
    };
  }

  const trimmedQuery = String(query || "").trim();
  const trimmedChatId = String(chatId || "").trim();
  if (!trimmedQuery || !trimmedChatId) {
    return {
      hasContext: false,
      chunks: [],
      error: "Both query and chatId are required for document retrieval.",
    };
  }

  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const requestSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  try {
    const response = await fetch(`${ragServerUrl}/retrieve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: trimmedQuery,
        chatId: trimmedChatId,
        topK,
      }),
      signal: requestSignal,
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return {
        hasContext: false,
        chunks: [],
        error:
          data?.error ||
          data?.message ||
          `RAG server returned status ${response.status}`,
      };
    }

    const chunks = Array.isArray(data?.chunks) ? data.chunks : [];
    const hasContext = Boolean(data?.hasContext && chunks.length > 0);

    return {
      hasContext,
      chunks,
      error: null,
    };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw error;
    }
    return {
      hasContext: false,
      chunks: [],
      error: error?.message || "Failed to reach RAG retrieval server.",
    };
  }
}
