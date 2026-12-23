import { NextResponse } from "next/server";
import { z } from "zod";
import { Chat } from "@/models/chat.schema";
import connectDB from "@/lib/connectdb";
import {
  MAX_CHAT_OUTPUT_TOKENS,
  chatAgent,
  continuationAgent,
  createThinkTagFilter,
  detectNeedsContinue,
  extractTokenUsage,
  finalizeAssistantOutput,
  getLastTurnOutputTokens,
  isMaxTurnsError,
  isRateLimitOrQuotaError,
  joinContinuationText,
  runAgentStreamWithFallback,
  runAgentWithFallback,
  stripContinuePrompt,
  summarizerAgent,
  synthesisAgent,
  wasTruncatedByLength,
} from "@/lib/aiClient";
import {
  buildTokenEfficientThread,
  compactOverflowIfNeeded,
  truncateMiddle,
} from "@/lib/chatContext";
import {
  extractCitationsFromChunks,
  formatRetrievedChunks,
  getRagServerUrl,
  retrieveDocumentContext,
} from "@/lib/ragClient";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const attachmentSchema = z.object({
  name: z.string().trim().min(1),
  size: z.number().nonnegative().optional(),
  type: z.string().optional(),
});

const aiRequestSchema = z.object({
  chatId: z.string().trim().min(1, "chatId is required"),
  continueMessage: z.boolean().optional(),
  userMessage: z.object({
    content: z.string().trim().min(1, "User message content is required"),
    attachments: z.array(attachmentSchema).optional(),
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

function stripThinkTags(text) {
  return String(text ?? "")
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .trim();
}

function formatToolStepLabel(toolName) {
  const normalized = String(toolName || "").toLowerCase();
  if (
    normalized.includes("document") ||
    normalized.includes("retrieve") ||
    normalized.includes("rag")
  ) {
    return "Searching documents";
  }
  if (normalized.includes("search") || normalized.includes("web")) {
    return "Web search";
  }
  if (!toolName) return "Running tool";
  return `Using ${toolName}`;
}

function parseToolArguments(rawArgs) {
  if (!rawArgs) return null;
  if (typeof rawArgs === "object") return rawArgs;
  try {
    return JSON.parse(rawArgs);
  } catch {
    return null;
  }
}

function formatToolStepDetail(toolName, rawArgs) {
  const normalized = String(toolName || "").toLowerCase();
  if (
    normalized.includes("document") ||
    normalized.includes("retrieve") ||
    normalized.includes("rag")
  ) {
    return "Retrieving relevant context from uploaded PDFs";
  }
  if (normalized.includes("search") || normalized.includes("web")) {
    const parsedArgs = parseToolArguments(rawArgs);
    if (parsedArgs?.query) {
      return `Searching: "${parsedArgs.query}"`;
    }
    return "Searching the web";
  }
  return toolName ? `Running ${toolName}` : "Fetching information";
}

function hasFormattingMarkers(text) {
  return (
    text.includes("```") ||
    /(^|\n)#{1,6}\s/.test(text) ||
    /(^|\n)[-*]\s/.test(text) ||
    /(^|\n)\d+\.\s/.test(text) ||
    /(^|\n)\|.*\|/.test(text)
  );
}

function isAbortError(error) {
  return (
    error?.name === "AbortError" ||
    String(error?.message || "")
      .toLowerCase()
      .includes("aborted")
  );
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

    const { chatId, userMessage, continueMessage } = parsed.data;
    const userContent = userMessage.content;
    const userAttachments = Array.isArray(userMessage.attachments)
      ? userMessage.attachments
      : [];

    await connectDB();

    const DbChat = await Chat.findById(chatId);
    if (!DbChat) {
      return NextResponse.json(
        { error: "Chat session not found" },
        { status: 404 },
      );
    }

    const lastSavedMessage = DbChat.messages[DbChat.messages.length - 1];
    const isContinuation = Boolean(
      (continueMessage || userContent.trim().toLowerCase() === "continue") &&
        lastSavedMessage?.role === "assistant" &&
        lastSavedMessage?.isIncomplete,
    );

    const encoder = new TextEncoder();
    const abortController = new AbortController();

    const handleRequestAbort = () => {
      abortController.abort();
    };
    request.signal?.addEventListener("abort", handleRequestAbort);

    const stream = new ReadableStream({
      async start(controller) {
        let streamClosed = false;
        const runStartedAt = Date.now();
        const steps = [];

        const sendEvent = (event, payload) => {
          if (streamClosed || abortController.signal.aborted) return;
          try {
            const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
            controller.enqueue(encoder.encode(chunk));
          } catch {
            streamClosed = true;
          }
        };

        const closeStream = () => {
          if (streamClosed) return;
          streamClosed = true;
          try {
            controller.close();
          } catch {
            // Stream already closed by consumer
          }
        };

        const findStep = (id) => steps.find((step) => step.id === id);

        const startStep = (id, label, detail = "") => {
          const existing = findStep(id);
          if (existing) {
            if (existing.status !== "running") {
              existing.status = "running";
              existing.startedAt = Date.now();
            }
            if (detail && detail !== existing.detail) {
              existing.detail = detail;
              sendEvent("step:update", { id, detail });
            }
            return existing;
          }

          const step = {
            id,
            label,
            detail,
            status: "running",
            startedAt: Date.now(),
            durationMs: 0,
          };
          steps.push(step);
          sendEvent("step:start", { id, label, detail });
          return step;
        };

        const updateStep = (id, detail) => {
          const step = findStep(id);
          if (!step || step.detail === detail) return;
          step.detail = detail;
          sendEvent("step:update", { id, detail });
        };

        const completeStep = (id, detail) => {
          const step = findStep(id);
          if (!step || step.status === "done") return;
          step.status = "done";
          step.durationMs = Math.max(50, Date.now() - step.startedAt);
          if (typeof detail === "string") {
            step.detail = detail;
          }
          sendEvent("step:done", {
            id,
            durationMs: step.durationMs,
            detail: step.detail,
          });
        };

        const completeActiveSteps = () => {
          for (const step of steps) {
            if (step.status === "running") {
              completeStep(step.id);
            }
          }
        };

        const serializeSteps = () =>
          steps.map(({ id, label, detail, status, durationMs }) => ({
            id,
            label,
            detail,
            status,
            durationMs,
          }));

        let rawVisibleText = "";
        const thinkFilter = createThinkTagFilter();

        try {
          // 1. Retrieve relevant document context only when this chat has uploaded documents
          const hasDocInChat =
            userAttachments.length > 0 ||
            (DbChat.messages || []).some(
              (m) =>
                (Array.isArray(m.attachments) && m.attachments.length > 0) ||
                (Array.isArray(m.citations) && m.citations.length > 0),
            );
          const retrievalQuery = isContinuation
            ? [...(DbChat.messages || [])]
                .reverse()
                .find((m) => m.role === "user")?.content || ""
            : userContent;

          let retrievedContext = "";
          let collectedCitations = [];

          if (hasDocInChat && getRagServerUrl() && retrievalQuery) {
            startStep(
              "retrieval",
              "Searching documents",
              "Retrieving relevant PDF excerpts",
            );

            const ragResult = await retrieveDocumentContext({
              query: retrievalQuery,
              chatId,
              topK: 5,
              signal: abortController.signal,
            });

            if (ragResult.hasContext && ragResult.chunks.length > 0) {
              retrievedContext = formatRetrievedChunks(ragResult.chunks);
              collectedCitations = extractCitationsFromChunks(ragResult.chunks);

              completeStep(
                "retrieval",
                `Found ${collectedCitations.length} document reference${
                  collectedCitations.length === 1 ? "" : "s"
                }`,
              );
              sendEvent("citations", { citations: collectedCitations });
            } else {
              completeStep(
                "retrieval",
                ragResult.error
                  ? "Document lookup unavailable"
                  : "No matching document excerpts",
              );
            }
          }

          if (abortController.signal.aborted) {
            closeStream();
            return;
          }

          // 2. Context preparation
          startStep(
            "context",
            "Reading context",
            DbChat.contextSummary
              ? "Loading summary and recent messages"
              : "Loading recent messages",
          );
          const attachmentNote =
            !isContinuation && userAttachments.length > 0
              ? `[User attached PDF${userAttachments.length > 1 ? "s" : ""}: ${userAttachments.map((a) => a.name).join(", ")}]\n\n`
              : "";
          const promptForThread = isContinuation
            ? "Continue seamlessly from the exact point where your previous response stopped. Do not repeat earlier text, code, or headings. Output only the remaining continuation."
            : `${attachmentNote}${userContent}`;
          const inputThread = buildTokenEfficientThread(
            DbChat,
            promptForThread,
            retrievedContext,
          );
          completeStep(
            "context",
            DbChat.contextSummary
              ? "Loaded conversation summary and recent turns"
              : "Loaded recent conversation turns",
          );

          if (abortController.signal.aborted) {
            closeStream();
            return;
          }

          // 3. Start streaming model response
          startStep("thinking", "Thinking", "Analyzing your request");
          const activeAgent = isContinuation ? continuationAgent : chatAgent;
          const streamedResult = await runAgentStreamWithFallback(
            activeAgent,
            inputThread,
            {
              signal: abortController.signal,
              context: { searchCache: new Map(), searchCount: 0 },
              maxTurns: isContinuation ? 1 : 3,
            },
          );

          let startedVisibleOutput = false;
          let startedFormatting = false;
          let toolCounter = 0;
          const activeToolSteps = new Map();
          const toolStepQueue = [];
          const collectedToolOutputs = [];
          let streamFinishReason = null;

          const handleVisibleDelta = (visibleText) => {
            if (!visibleText) return;

            if (!startedVisibleOutput) {
              startedVisibleOutput = true;
              completeStep("thinking");
              startStep(
                "structuring",
                "Structuring response",
                "Organizing the answer",
              );
            }

            rawVisibleText += visibleText;
            sendEvent("token:delta", { text: visibleText });

            if (
              !startedFormatting &&
              rawVisibleText.length >= 90 &&
              hasFormattingMarkers(rawVisibleText)
            ) {
              startedFormatting = true;
              completeStep("structuring");
              startStep(
                "formatting",
                "Formatting response",
                "Polishing layout and code blocks",
              );
            }
          };

          let finalStreamResult = streamedResult;

          const consumeStream = async (resultToConsume) => {
            for await (const event of resultToConsume) {
              if (abortController.signal.aborted) break;

              if (event.type === "run_item_stream_event") {
                if (event.name === "tool_called") {
                  completeStep("thinking");
                  toolCounter += 1;
                  const rawItem = event.item?.rawItem;
                  const toolName = rawItem?.name || event.item?.name || "";
                  const toolArgs =
                    rawItem?.arguments ?? event.item?.arguments ?? null;
                  const callId = rawItem?.callId || rawItem?.id || null;
                  const stepId = `tool-${toolCounter}`;
                  if (callId) {
                    activeToolSteps.set(callId, stepId);
                  } else {
                    toolStepQueue.push(stepId);
                  }
                  startStep(
                    stepId,
                    formatToolStepLabel(toolName),
                    formatToolStepDetail(toolName, toolArgs),
                  );
                } else if (event.name === "tool_output") {
                  const rawItem = event.item?.rawItem;
                  const callId = rawItem?.callId || rawItem?.id || null;
                  const toolOutputText =
                    typeof event.item?.output === "string"
                      ? event.item.output
                      : typeof rawItem?.output === "string"
                        ? rawItem.output
                        : "";
                  if (
                    toolOutputText &&
                    !toolOutputText.startsWith("Search limit reached")
                  ) {
                    collectedToolOutputs.push(toolOutputText);
                  }
                  let stepId = null;
                  if (callId && activeToolSteps.has(callId)) {
                    stepId = activeToolSteps.get(callId);
                    activeToolSteps.delete(callId);
                  } else if (toolStepQueue.length > 0) {
                    stepId = toolStepQueue.shift();
                  } else if (activeToolSteps.size > 0) {
                    const firstKey = activeToolSteps.keys().next().value;
                    stepId = activeToolSteps.get(firstKey);
                    activeToolSteps.delete(firstKey);
                  }
                  if (stepId) {
                    completeStep(stepId);
                  }
                  if (
                    !startedVisibleOutput &&
                    activeToolSteps.size === 0 &&
                    toolStepQueue.length === 0
                  ) {
                    startStep(
                      "thinking",
                      "Thinking",
                      "Synthesizing retrieved results",
                    );
                  }
                } else if (
                  event.name === "reasoning_item_created" &&
                  !startedVisibleOutput
                ) {
                  startStep("thinking", "Thinking", "Reasoning step by step");
                }
                continue;
              }

              if (event.type !== "raw_model_stream_event") continue;

              const rawData = event.data;

              if (rawData?.type === "model") {
                const choice = rawData.event?.choices?.[0];
                if (choice?.finish_reason) {
                  streamFinishReason = choice.finish_reason;
                }
                const delta = choice?.delta;
                const reasoningDelta =
                  delta?.reasoning || delta?.reasoning_content || "";
                if (reasoningDelta && !startedVisibleOutput) {
                  startStep("thinking", "Thinking", "Reasoning through details");
                  updateStep("thinking", "Reasoning through details");
                }
                continue;
              }

              if (
                rawData?.type === "output_text_delta" &&
                typeof rawData.delta === "string"
              ) {
                const { visible, reasoning } = thinkFilter.push(rawData.delta);
                if (reasoning && !startedVisibleOutput) {
                  startStep("thinking", "Thinking", "Reasoning through details");
                  updateStep("thinking", "Reasoning through details");
                }
                if (visible) {
                  handleVisibleDelta(visible);
                }
              }
            }
          };

          try {
            await consumeStream(streamedResult);
          } catch (streamErr) {
            if (
              !isContinuation &&
              !startedVisibleOutput &&
              isMaxTurnsError(streamErr) &&
              collectedToolOutputs.length > 0 &&
              !abortController.signal.aborted
            ) {
              completeActiveSteps();
              startStep(
                "synthesis",
                "Summarizing results",
                "Writing answer from retrieved search results",
              );
              const synthesisPrompt = [
                `User question: ${userContent}`,
                "Retrieved web search results:",
                collectedToolOutputs.join("\n\n===\n\n").slice(0, 2200),
              ].join("\n\n");
              finalStreamResult = await runAgentStreamWithFallback(
                synthesisAgent,
                synthesisPrompt,
                {
                  signal: abortController.signal,
                  maxTurns: 1,
                },
              );
              await consumeStream(finalStreamResult);
            } else {
              throw streamErr;
            }
          }

          const flushed = thinkFilter.flush();
          if (flushed.visible && !abortController.signal.aborted) {
            handleVisibleDelta(flushed.visible);
          }

          if (abortController.signal.aborted) {
            completeActiveSteps();
            const partialText = rawVisibleText.trim();
            if (partialText) {
              const totalDurationMs = Math.max(100, Date.now() - runStartedAt);
              const workSteps = serializeSteps();
              if (isContinuation && lastSavedMessage) {
                lastSavedMessage.content = joinContinuationText(
                  stripContinuePrompt(lastSavedMessage.content),
                  partialText,
                );
                lastSavedMessage.workDurationMs =
                  (lastSavedMessage.workDurationMs || 0) + totalDurationMs;
                lastSavedMessage.workSteps = [
                  ...(lastSavedMessage.workSteps || []),
                  ...workSteps,
                ];
              } else {
                DbChat.messages.push({
                  role: "user",
                  content: userContent,
                  attachments: userAttachments,
                });
                DbChat.messages.push({
                  role: "assistant",
                  content: partialText,
                  workDurationMs: totalDurationMs,
                  workSteps,
                  citations: collectedCitations,
                  isIncomplete: false,
                });
              }
              await DbChat.save();
            }
            closeStream();
            return;
          }

          await finalStreamResult.completed;

          const baseOutput = rawVisibleText.trim()
            ? rawVisibleText
            : stripThinkTags(finalStreamResult.finalOutput);

          if (!baseOutput.trim()) {
            throw new Error("No response content received from agent");
          }

          const usage = extractTokenUsage(finalStreamResult);
          const lastTurnOutputTokens =
            getLastTurnOutputTokens(finalStreamResult);
          const truncated =
            streamFinishReason === "length" ||
            wasTruncatedByLength(finalStreamResult) ||
            lastTurnOutputTokens >= MAX_CHAT_OUTPUT_TOKENS - 10;
          const needsContinue = detectNeedsContinue(baseOutput, truncated);
          const cleanedOutput = needsContinue
            ? stripContinuePrompt(baseOutput)
            : baseOutput;

          completeActiveSteps();

          const totalDurationMs = Math.max(100, Date.now() - runStartedAt);
          const workSteps = serializeSteps();

          let finalTotalDurationMs = totalDurationMs;
          let finalWorkSteps = workSteps;
          let finalCitations = collectedCitations;

          if (isContinuation && lastSavedMessage) {
            const strippedPrev = stripContinuePrompt(lastSavedMessage.content);
            const rawJoined = joinContinuationText(
              strippedPrev,
              cleanedOutput,
            );
            const merged = needsContinue
              ? rawJoined.trimStart()
              : finalizeAssistantOutput(rawJoined, true);

            const expectedClientJoined = joinContinuationText(
              strippedPrev,
              rawVisibleText,
            );
            if (merged !== expectedClientJoined) {
              sendEvent("token:replace", { text: merged, fullReplace: true });
            }

            lastSavedMessage.content = merged;
            lastSavedMessage.workDurationMs =
              (lastSavedMessage.workDurationMs || 0) + totalDurationMs;
            lastSavedMessage.workSteps = [
              ...(lastSavedMessage.workSteps || []),
              ...workSteps,
            ];
            if (collectedCitations.length > 0) {
              const existing = Array.isArray(lastSavedMessage.citations)
                ? lastSavedMessage.citations
                : [];
              const mergedMap = new Map();
              for (const item of [...existing, ...collectedCitations]) {
                const key = `${item.fileName}::${item.pageNumber ?? "na"}::${item.linesFrom ?? "na"}-${item.linesTo ?? "na"}`;
                if (!mergedMap.has(key)) mergedMap.set(key, item);
              }
              lastSavedMessage.citations = Array.from(mergedMap.values());
            }
            lastSavedMessage.isIncomplete = needsContinue;

            finalTotalDurationMs = lastSavedMessage.workDurationMs;
            finalWorkSteps = lastSavedMessage.workSteps;
            finalCitations = Array.isArray(lastSavedMessage.citations)
              ? lastSavedMessage.citations
              : [];
          } else {
            if (lastSavedMessage?.isIncomplete) {
              lastSavedMessage.isIncomplete = false;
            }

            const assistantMessage = needsContinue
              ? cleanedOutput.trimStart()
              : finalizeAssistantOutput(cleanedOutput, true);

            if (assistantMessage !== rawVisibleText) {
              sendEvent("token:replace", {
                text: assistantMessage,
                fullReplace: true,
              });
            }

            DbChat.messages.push({
              role: "user",
              content: userContent,
              attachments: userAttachments,
            });

            DbChat.messages.push({
              role: "assistant",
              content: assistantMessage,
              workDurationMs: totalDurationMs,
              workSteps,
              citations: collectedCitations,
              isIncomplete: needsContinue,
            });
          }

          // Only run background summarization if enough OTPM headroom remains this minute.
          if (usage.outputTokens <= 750) {
            await compactOverflowIfNeeded(DbChat, summarizeOverflow);
          }

          await DbChat.save();

          sendEvent("stream:done", {
            chatId,
            totalDurationMs: finalTotalDurationMs,
            workSteps: finalWorkSteps,
            citations: finalCitations,
            truncated,
            needsContinue,
            continued: isContinuation,
            usage,
          });
          closeStream();
        } catch (error) {
          if (abortController.signal.aborted || isAbortError(error)) {
            closeStream();
            return;
          }

          console.error("Error in AIResponse stream:", error?.message || error);

          for (const step of steps) {
            if (step.status === "running") {
              step.status = "error";
              step.durationMs = Math.max(50, Date.now() - step.startedAt);
            }
          }

          const rateLimited = isRateLimitOrQuotaError(error);
          sendEvent("stream:error", {
            status: rateLimited ? 429 : 500,
            message: rateLimited
              ? "Rate limit reached. Please wait a moment and try again."
              : error?.message ||
                "An error occurred while processing the request",
          });
          closeStream();
        } finally {
          request.signal?.removeEventListener("abort", handleRequestAbort);
        }
      },
      cancel() {
        abortController.abort();
        request.signal?.removeEventListener("abort", handleRequestAbort);
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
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
