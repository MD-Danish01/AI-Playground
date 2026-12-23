"use client";
import * as React from "react";
import Sidebar from "@/components/Sidebar";
import MarkdownMessage from "@/components/MarkdownMessage";
import WorkStepsTimeline from "@/components/WorkStepsTimeline";
import DocumentAttachmentCard from "@/components/DocumentAttachmentCard";
import DocumentCitations from "@/components/DocumentCitations";
import { useState, useEffect, useRef, useCallback } from "react";
import {
  FiChevronDown,
  FiCheck,
  FiMic,
  FiPlus,
  FiCopy,
  FiArrowUp,
  FiArrowDown,
  FiSquare,
} from "react-icons/fi";
import { useRouter } from "next/navigation";

const AUTO_CONTINUE_DELAY_MS = 3000;
const MAX_AUTO_CONTINUES = 5;

const ChatPage = ({ params }) => {
  const Id = React.use(params);
  const chatId = Id.chatId;
  const router = useRouter();

  const usePersistentState = (key, defaultValue) => {
    const [state, setState] = useState(defaultValue);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
      try {
        const saved = window.localStorage.getItem(key);
        if (saved !== null) setState(JSON.parse(saved));
      } catch {
        // Keep the default value if storage is unavailable or invalid.
      } finally {
        setLoaded(true);
      }
    }, [key]);

    useEffect(() => {
      if (!loaded) return;
      window.localStorage.setItem(key, JSON.stringify(state));

    }, [key, state, loaded]);
    return [state, setState];
  };

  const [isSidebarCollapsed, setIsSidebarCollapsed] = usePersistentState("isSidebarCollapsed", true)
  const [messages, setmessages] = useState([]);
  const [input, setinput] = useState("");
  const [loading, setLoading] = useState(true);
  const [titleChanged, settitleChanged] = useState(0);
  const [chatName, setchatName] = useState("");
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [copiedMessageKey, setCopiedMessageKey] = useState(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isWaitingToContinue, setIsWaitingToContinue] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState(null);
  const copiedTimerRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const textareaRef = useRef(null);
  const pdfInputRef = useRef(null);
  const activeUploadRef = useRef(null);
  const titleRequestedForChatRef = useRef(null);
  const abortControllerRef = useRef(null);
  const streamStartTimeRef = useRef(0);
  const autoContinueTimerRef = useRef(null);
  const autoContinueCountRef = useRef(0);
  const handelSendRef = useRef(null);

  const cancelAutoContinue = useCallback(() => {
    if (autoContinueTimerRef.current) {
      window.clearTimeout(autoContinueTimerRef.current);
      autoContinueTimerRef.current = null;
    }
    setIsWaitingToContinue(false);
  }, []);

  const handelGenerateTitle = useCallback(
    async (firstUserMessage) => {
      if (!firstUserMessage) return;

      titleRequestedForChatRef.current = chatId;
      try {
        const response = await fetch("/api/chat/generatedTitle", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messages: [firstUserMessage],
            chatId: chatId,
          }),
        });

        if (!response.ok) {
          throw new Error(`API error: ${response.status}`);
        }

        const result = await response.json();
        if (result.generatedTitle) {
          setchatName(result.generatedTitle);
          settitleChanged((prev) => prev + 1);
        }
      } catch (error) {
        titleRequestedForChatRef.current = null;
        console.error("Error:", error);
      }
    },
    [chatId],
  );

  const handleNewChat = useCallback(async () => {
    try {
      const response = await fetch(`/api/chat/createNewChat`);
      const data = await response.json();
      if (data.chatId) {
        sessionStorage.setItem("pendingNewChatId", String(data.chatId));
        router.push(`/chat/${data.chatId}`);
      }
    } catch (error) {
      console.error("Error creating new chat:", error);
    }
  }, [router]);

  useEffect(() => {
    if (
      !loading &&
      !isStreaming &&
      !isWaitingToContinue &&
      titleRequestedForChatRef.current !== chatId &&
      (chatName === "New Chat" ||
        chatName === "General Discussion" ||
        chatName === "") &&
      messages.length > 0
    ) {
      const firstUserMessage = messages.find((msg) => msg.role === "user");
      if (firstUserMessage) {
        handelGenerateTitle(firstUserMessage);
      }
    }
  }, [
    chatId,
    chatName,
    handelGenerateTitle,
    isStreaming,
    isWaitingToContinue,
    loading,
    messages,
  ]);

  useEffect(() => {
    const loadChatData = async () => {
      if (sessionStorage.getItem("pendingNewChatId") === chatId) {
        sessionStorage.removeItem("pendingNewChatId");
        setmessages([]);
        setchatName("New Chat");
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        const response = await fetch(`/api/chat/messages?chatId=${chatId}`, {
          cache: "no-store",
        });

        //if chat not found, create new chat and redirect to this chat
        if (response.status === 404) {
          handleNewChat();
          return;
        }

        if (!response.ok) {
          throw new Error(`API error: ${response.status}`);
        }

        const data = await response.json();

        if (data.messages) {
          const loaded = data.messages.map((msg, idx) => ({
            ...msg,
            id: `loaded-${idx}`,
          }));
          setmessages(loaded);
          setchatName(data.chatName);

          const lastLoaded = loaded[loaded.length - 1];
          if (lastLoaded?.role === "assistant" && lastLoaded?.isIncomplete) {
            setinput((prev) => prev || "continue");
          }

          window.requestAnimationFrame(() => {
            const container = messagesContainerRef.current;
            if (container) {
              container.scrollTop = container.scrollHeight;
            }
          });
        }
      } catch (error) {
        console.error("Error loading chat:", error);
      } finally {
        setLoading(false);
      }
    };

    if (chatId) {
      loadChatData();
    }
  }, [chatId, handleNewChat]);

  useEffect(() => {
    const updateKeyboardOffset = () => {
      if (!window.visualViewport) {
        setKeyboardOffset(0);
        return;
      }

      const viewport = window.visualViewport;
      const offset = Math.max(
        0,
        window.innerHeight - viewport.height - viewport.offsetTop,
      );
      setKeyboardOffset(offset);
    };

    updateKeyboardOffset();
    window.visualViewport?.addEventListener("resize", updateKeyboardOffset);
    window.visualViewport?.addEventListener("scroll", updateKeyboardOffset);
    window.addEventListener("resize", updateKeyboardOffset);

    return () => {
      window.visualViewport?.removeEventListener(
        "resize",
        updateKeyboardOffset,
      );
      window.visualViewport?.removeEventListener(
        "scroll",
        updateKeyboardOffset,
      );
      window.removeEventListener("resize", updateKeyboardOffset);
    };
  }, []);

  const updateIsNearBottom = useCallback(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    const next = distanceFromBottom < 140;
    setIsNearBottom((prev) => (prev === next ? prev : next));
  }, []);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;

    updateIsNearBottom();
    container.addEventListener("scroll", updateIsNearBottom);

    return () => {
      container.removeEventListener("scroll", updateIsNearBottom);
    };
  }, [updateIsNearBottom]);

  const scrollToBottom = useCallback((behavior = "smooth") => {
    const container = messagesContainerRef.current;
    if (!container) return;
    container.scrollTo({
      top: container.scrollHeight,
      behavior,
    });
  }, []);

  const scrollMessageToStart = useCallback((targetId) => {
    const container = messagesContainerRef.current;
    if (!container || !targetId) return;
    const el = container.querySelector(`[data-message-id="${targetId}"]`);
    if (!el) return;
    const headerOffset = 68;
    container.scrollTo({
      top: Math.max(0, el.offsetTop - headerOffset),
      behavior: "smooth",
    });
  }, []);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    setPendingAttachment(null);
    autoContinueCountRef.current = 0;
    return () => {
      cancelAutoContinue();
      abortControllerRef.current?.abort();
      activeUploadRef.current?.controller?.abort();
      activeUploadRef.current = null;
    };
  }, [chatId, cancelAutoContinue]);

  const consumeSseStream = async (reader, onEvent) => {
    const decoder = new TextDecoder();
    let buffer = "";

    const dispatchBlock = (block) => {
      const lines = block.split(/\r?\n/);
      let eventName = "message";
      const dataLines = [];

      for (const line of lines) {
        if (!line || line.startsWith(":")) continue;
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
      }

      if (dataLines.length === 0) return;
      try {
        const parsed = JSON.parse(dataLines.join("\n"));
        onEvent(eventName, parsed);
      } catch (err) {
        console.warn("Malformed SSE payload ignored:", err);
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";

      for (const block of blocks) {
        if (block.trim()) {
          dispatchBlock(block);
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      dispatchBlock(buffer);
    }
  };

  const handleStopStreaming = () => {
    cancelAutoContinue();
    abortControllerRef.current?.abort();
  };

  const stripClientContinuePrompt = (text) =>
    String(text ?? "")
      .replace(
        /(?:\r?\n)+\s*[*_(]*\s*(?:please\s+)?(?:reply|type|say|send|enter)\b[^\n]*\bcontinue\b[^\n]*$/i,
        "",
      )
      .replace(
        /\s*[*_(]+\s*(?:please\s+)?(?:reply|type|say|send|enter)\b[^\n]*\bcontinue\b[^\n]*$/i,
        "",
      )
      .trimEnd();

  const joinClientContinuation = (prevText, nextText) => {
    const prev = String(prevText ?? "");
    const next = String(nextText ?? "");
    if (!prev) return next;
    if (!next) return prev;
    if (prev.endsWith("\n") || next.startsWith("\n")) {
      return `${prev}${next}`;
    }
    if (/^(?:#{1,6}\s|```|[-*]\s|\d+\.\s)/.test(next)) {
      return `${prev}\n\n${next}`;
    }
    return `${prev}${next}`;
  };

  const handelSend = async () => {
    cancelAutoContinue();

    const trimmedInput = input.trim();
    if (!trimmedInput || isStreaming) return;
    if (pendingAttachment?.status === "error") return;

    const lastMessage = messages[messages.length - 1];
    const isContinueTurn =
      trimmedInput.toLowerCase() === "continue" &&
      Boolean(lastMessage?.role === "assistant" && lastMessage?.isIncomplete);

    if (!isContinueTurn) {
      autoContinueCountRef.current = 0;
    }

    const attachedForTurn =
      !isContinueTurn && pendingAttachment?.attachment
        ? [pendingAttachment.attachment]
        : [];
    const inflightUpload =
      !isContinueTurn && pendingAttachment?.status === "uploading"
        ? activeUploadRef.current
        : null;

    if (!isContinueTurn && pendingAttachment) {
      setPendingAttachment(null);
      if (pendingAttachment.status !== "uploading") {
        activeUploadRef.current = null;
      }
    }

    const userMessage = {
      role: "user",
      content: trimmedInput,
      ...(attachedForTurn.length > 0 ? { attachments: attachedForTurn } : {}),
    };

    const targetAssistantId = isContinueTurn
      ? lastMessage.id || `assistant-${Date.now()}`
      : `assistant-${Date.now()}`;

    const baseContentBeforeContinue = isContinueTurn
      ? stripClientContinuePrompt(lastMessage.content || "")
      : "";
    const baseStepCount = isContinueTurn
      ? (lastMessage.workSteps || []).length
      : 0;
    const baseDurationBeforeContinue = isContinueTurn
      ? lastMessage.workDurationMs || 0
      : 0;
    let continuationBuffer = "";

    if (isContinueTurn) {
      setmessages((prev) =>
        prev.map((msg, idx) =>
          idx === prev.length - 1
            ? {
              ...msg,
              id: targetAssistantId,
              isStreaming: true,
              isContinuing: true,
              workSteps: [
                ...(msg.workSteps || []),
                {
                  id: "preparing",
                  label: "Thinking",
                  detail: "Continuing response",
                  status: "running",
                  durationMs: 0,
                },
              ],
            }
            : msg,
        ),
      );
      setinput("");

      // Only scroll down on continue if the user is already near the bottom
      if (isNearBottom) {
        window.requestAnimationFrame(() => {
          scrollToBottom("smooth");
        });
      }
    } else {
      const streamingPlaceholder = {
        id: targetAssistantId,
        role: "assistant",
        content: "",
        citations: [],
        workSteps: [
          inflightUpload
            ? {
                id: "uploading-pdf",
                label: "Processing document",
                detail: `Indexing ${attachedForTurn[0]?.name || "PDF"}`,
                status: "running",
                durationMs: 0,
              }
            : {
                id: "preparing",
                label: "Thinking",
                detail: "Connecting to assistant",
                status: "running",
                durationMs: 0,
              },
        ],
        workDurationMs: 0,
        isIncomplete: false,
        isContinuing: false,
        isStreaming: true,
      };

      setmessages((prev) => [
        ...prev.map((msg) =>
          msg.isIncomplete ? { ...msg, isIncomplete: false } : msg,
        ),
        userMessage,
        streamingPlaceholder,
      ]);
      setinput("");

      // Anchor viewport to the start of the new response message and keep it there
      window.requestAnimationFrame(() => {
        scrollMessageToStart(targetAssistantId);
      });
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    streamStartTimeRef.current = Date.now();
    setIsStreaming(true);

    const updateAssistantMessage = (updater) => {
      setmessages((prev) =>
        prev.map((msg) =>
          msg.id === targetAssistantId ? updater(msg) : msg,
        ),
      );
    };

    try {
      if (inflightUpload?.promise) {
        const uploadResult = await inflightUpload.promise;
        if (controller.signal.aborted) {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          throw abortErr;
        }
        if (activeUploadRef.current?.id === inflightUpload.id) {
          activeUploadRef.current = null;
        }
        if (!uploadResult?.ok) {
          throw new Error(
            uploadResult?.error || "Failed to process attached PDF.",
          );
        }
        updateAssistantMessage((msg) => ({
          ...msg,
          workSteps: (msg.workSteps || []).map((s) =>
            s.id === "uploading-pdf" ? { ...s, status: "done" } : s,
          ),
        }));
      }

      const response = await fetch("/api/AIResponse", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          userMessage,
          chatId,
          continueMessage: isContinueTurn,
        }),
      });

      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || `API error: ${response.status}`);
      }

      if (!response.body) {
        throw new Error("Streaming is not supported in this browser");
      }

      const reader = response.body.getReader();
      let streamErrorMessage = null;
      let pendingDelta = "";
      let rafId = null;
      let hasFlushedFirstChunk = false;

      const flushPendingTokens = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (!pendingDelta) return;

        const chunkToFlush = pendingDelta;
        pendingDelta = "";
        hasFlushedFirstChunk = true;

        if (isContinueTurn) {
          continuationBuffer += chunkToFlush;
          const merged = joinClientContinuation(
            baseContentBeforeContinue,
            continuationBuffer,
          );
          updateAssistantMessage((msg) => ({
            ...msg,
            content: merged,
          }));
        } else {
          updateAssistantMessage((msg) => ({
            ...msg,
            content: `${msg.content || ""}${chunkToFlush}`,
          }));
        }

        window.requestAnimationFrame(updateIsNearBottom);
      };

      const scheduleTokenFlush = () => {
        if (!hasFlushedFirstChunk) {
          flushPendingTokens();
          return;
        }
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          flushPendingTokens();
        });
      };

      try {
        await consumeSseStream(reader, (eventName, data) => {
          const scopedStepId = data?.id
            ? isContinueTurn
              ? `c${baseStepCount}-${data.id}`
              : data.id
            : "";

          if (eventName === "step:start") {
            updateAssistantMessage((msg) => {
              const filtered = (msg.workSteps || []).filter(
                (s) => s.id !== "preparing",
              );
              const exists = filtered.some((s) => s.id === scopedStepId);
              const nextSteps = exists
                ? filtered.map((s) =>
                  s.id === scopedStepId
                    ? { ...s, status: "running", detail: data.detail || s.detail }
                    : s,
                )
                : [
                  ...filtered,
                  {
                    id: scopedStepId,
                    label: data.label,
                    detail: data.detail || "",
                    status: "running",
                    durationMs: 0,
                  },
                ];
              return { ...msg, workSteps: nextSteps };
            });
            return;
          }

          if (eventName === "step:update") {
            updateAssistantMessage((msg) => ({
              ...msg,
              workSteps: (msg.workSteps || []).map((s) =>
                s.id === scopedStepId
                  ? { ...s, detail: data.detail || s.detail }
                  : s,
              ),
            }));
            return;
          }

          if (eventName === "step:done") {
            updateAssistantMessage((msg) => ({
              ...msg,
              workSteps: (msg.workSteps || []).map((s) =>
                s.id === scopedStepId
                  ? {
                    ...s,
                    status: "done",
                    durationMs: data.durationMs ?? s.durationMs,
                    detail: data.detail ?? s.detail,
                  }
                  : s,
              ),
            }));
            return;
          }

          if (eventName === "token:delta") {
            pendingDelta += data.text || "";
            scheduleTokenFlush();
            return;
          }

          if (eventName === "token:replace") {
            flushPendingTokens();
            updateAssistantMessage((msg) => ({
              ...msg,
              content: String(data.text ?? ""),
            }));
            window.requestAnimationFrame(updateIsNearBottom);
            return;
          }

          if (eventName === "citations") {
            updateAssistantMessage((msg) => ({
              ...msg,
              citations: Array.isArray(data?.citations)
                ? data.citations
                : msg.citations,
            }));
            return;
          }

          if (eventName === "stream:done") {
            flushPendingTokens();
            const needsContinue = Boolean(data.needsContinue);
            updateAssistantMessage((msg) => ({
              ...msg,
              isStreaming: false,
              isContinuing: false,
              isIncomplete: needsContinue,
              workDurationMs:
                data.totalDurationMs ||
                baseDurationBeforeContinue +
                (Date.now() - streamStartTimeRef.current),
              workSteps: Array.isArray(data.workSteps)
                ? data.workSteps
                : msg.workSteps,
              citations: Array.isArray(data.citations)
                ? data.citations
                : msg.citations,
            }));

            if (needsContinue) {
              setinput("continue");
              if (
                !controller.signal.aborted &&
                autoContinueCountRef.current < MAX_AUTO_CONTINUES
              ) {
                setIsWaitingToContinue(true);
              }
            } else {
              autoContinueCountRef.current = 0;
            }
            window.requestAnimationFrame(updateIsNearBottom);
            return;
          }

          if (eventName === "stream:error") {
            flushPendingTokens();
            streamErrorMessage =
              data?.message || "An error occurred while streaming response";
          }
        });
      } finally {
        flushPendingTokens();
      }

      if (streamErrorMessage) {
        throw new Error(streamErrorMessage);
      }

      // Ensure streaming flag clears even if stream closed without explicit stream:done
      updateAssistantMessage((msg) =>
        msg.isStreaming
          ? {
            ...msg,
            isStreaming: false,
            isContinuing: false,
            workDurationMs:
              msg.workDurationMs ||
              baseDurationBeforeContinue +
              (Date.now() - streamStartTimeRef.current),
          }
          : msg,
      );
    } catch (error) {
      if (error?.name === "AbortError") {
        const elapsedMs = Math.max(
          100,
          Date.now() - streamStartTimeRef.current,
        );
        updateAssistantMessage((msg) => ({
          ...msg,
          isStreaming: false,
          isContinuing: false,
          isIncomplete: false,
          workDurationMs: baseDurationBeforeContinue + elapsedMs,
          workSteps: (msg.workSteps || []).map((s) =>
            s.status === "running" ? { ...s, status: "done" } : s,
          ),
          content: msg.content?.trim() ? msg.content : "*Generation stopped.*",
        }));
        return;
      }

      console.error("Error:", error);
      const elapsedMs = Math.max(100, Date.now() - streamStartTimeRef.current);
      updateAssistantMessage((msg) => ({
        ...msg,
        isStreaming: false,
        isContinuing: false,
        isIncomplete: isContinueTurn,
        workDurationMs: baseDurationBeforeContinue + elapsedMs,
        workSteps: (msg.workSteps || []).map((s) =>
          s.status === "running" ? { ...s, status: "error" } : s,
        ),
        content: msg.content?.trim()
          ? `${msg.content}\n\n*Error: ${error.message}*`
          : `Error: ${error.message}`,
      }));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsStreaming(false);
    }
  };

  useEffect(() => {
    handelSendRef.current = handelSend;
  });

  useEffect(() => {
    if (!isWaitingToContinue || isStreaming) return;

    autoContinueTimerRef.current = window.setTimeout(() => {
      autoContinueTimerRef.current = null;
      setIsWaitingToContinue(false);
      autoContinueCountRef.current += 1;
      handelSendRef.current?.();
    }, AUTO_CONTINUE_DELAY_MS);

    return () => {
      if (autoContinueTimerRef.current) {
        window.clearTimeout(autoContinueTimerRef.current);
        autoContinueTimerRef.current = null;
      }
    };
  }, [isWaitingToContinue, isStreaming, chatId]);

  const handelCommingSoon = () => {
    alert("This feature is coming soon!");
  };

  const handleTriggerPdfUpload = () => {
    if (isStreaming) return;
    pdfInputRef.current?.click();
  };

  const handleRemovePendingAttachment = () => {
    activeUploadRef.current?.controller?.abort();
    activeUploadRef.current = null;
    setPendingAttachment(null);
  };

  const handlePdfUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      setPendingAttachment({
        id: `invalid-${Date.now()}`,
        attachment: {
          name: file.name,
          size: file.size,
          type: file.type || "",
        },
        status: "error",
        errorMessage: "Only PDF files are supported",
      });
      return;
    }

    activeUploadRef.current?.controller?.abort();

    const uploadId = `upload-${Date.now()}`;
    const uploadController = new AbortController();
    const attachmentMeta = {
      name: file.name,
      size: file.size,
      type: file.type || "application/pdf",
    };

    setPendingAttachment({
      id: uploadId,
      attachment: attachmentMeta,
      status: "uploading",
      errorMessage: "",
    });

    const formData = new FormData();
    formData.append("file", file);
    formData.append("chatId", chatId);

    const uploadPromise = (async () => {
      try {
        const response = await fetch("/api/upload/pdf", {
          method: "POST",
          body: formData,
          signal: uploadController.signal,
        });

        const result = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(
            result?.error || `Upload failed (${response.status})`,
          );
        }

        setPendingAttachment((prev) =>
          prev?.id === uploadId
            ? { ...prev, status: "ready", errorMessage: "" }
            : prev,
        );
        return { ok: true, result };
      } catch (error) {
        if (error?.name === "AbortError") {
          return { ok: false, aborted: true };
        }
        const message = error?.message || "Failed to upload PDF";
        setPendingAttachment((prev) =>
          prev?.id === uploadId
            ? { ...prev, status: "error", errorMessage: message }
            : prev,
        );
        return { ok: false, error: message };
      }
    })();

    activeUploadRef.current = {
      id: uploadId,
      promise: uploadPromise,
      controller: uploadController,
    };

    await uploadPromise;
  };

  const handleCopyMessage = async (message, messageKey) => {
    try {
      await navigator.clipboard.writeText(String(message.content ?? ""));
      setCopiedMessageKey(messageKey);
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedMessageKey((currentKey) =>
          currentKey === messageKey ? null : currentKey,
        );
      }, 1500);
    } catch (error) {
      console.error("Error copying message:", error);
    }
  };

  if (loading) {
    return (
      <main className="min-h-screen bg-white text-neutral-900 dark:bg-[#1F2020] dark:text-white flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-2 border-neutral-200 border-t-neutral-900 dark:border-white/20 dark:border-t-white mx-auto mb-3"></div>
          <p className="text-sm text-neutral-600 dark:text-white/70">Loading chat...</p>
        </div>
      </main>
    );
  }

  return (
    <main className="h-screen bg-white text-neutral-900 dark:bg-[#1F2020] dark:text-white flex flex-col">
      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          collapsed={isSidebarCollapsed}
          onToggle={() => setIsSidebarCollapsed((prev) => !prev)}
          chatId={chatId}
          titleChanged={titleChanged}
          onChatRenamed={(renamedChatId, nextName) => {
            if (renamedChatId === chatId) {
              setchatName(nextName);
            }
          }}
        />

        <section className="relative flex-1 flex flex-col overflow-hidden">
          {/* Header - Faded transparent from bottom */}
          <header className="pointer-events-none absolute top-0 left-0 right-0 z-10 bg-gradient-to-b from-white via-white/85 to-transparent dark:from-[#1F2020] dark:via-[#1F2020]/85 dark:to-transparent pl-16 pr-4 md:px-10 pt-3.5 pb-7 flex items-center justify-start">
            <button className="pointer-events-auto flex items-center gap-2 text-xl font-semibold text-neutral-900 dark:text-white/95 hover:opacity-80 transition-opacity">
              AI Playground <FiChevronDown className="text-lg text-neutral-500 dark:text-white/70" />
            </button>
          </header>

          {/* Messages Container - Scrollable */}
          <div
            ref={messagesContainerRef}
            className="flex-1 overflow-y-auto pb-40 md:pb-28 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-neutral-300 dark:[&::-webkit-scrollbar-thumb]:bg-neutral-700"
          >
            {messages.length === 0 ? (
              /* Empty State - Centered */
              <div className="h-full flex flex-col items-center justify-center px-4 pt-14">
                <h1 className="text-3xl md:text-5xl font-semibold tracking-tight text-neutral-900 dark:text-white/95 text-center mb-12">
                  Where should we begin?
                </h1>
              </div>
            ) : (
              /* Messages List */
              <div className="w-full max-w-3xl mx-auto px-4 md:px-6 pt-16 pb-4 space-y-3">
                {messages.map((message, index) => {
                  const messageKey = `${message.role}-${index}`;

                  return message.role === "user" ? (
                    <div
                      key={index}
                      className="flex w-full flex-col items-end gap-1.5"
                    >
                      {Array.isArray(message.attachments) &&
                      message.attachments.length > 0 ? (
                        <div className="flex max-w-[85%] flex-wrap justify-end gap-2 sm:max-w-[75%]">
                          {message.attachments.map((att, attIdx) => (
                            <DocumentAttachmentCard
                              key={`${att.name}-${attIdx}`}
                              attachment={att}
                              variant="message"
                            />
                          ))}
                        </div>
                      ) : null}
                      <div className="group relative max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-tr-sm border border-neutral-200 bg-neutral-100 dark:border-white/10 dark:bg-white/8 px-4 py-2.5 shadow-xs transition-colors">
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(message, messageKey)}
                          className="absolute right-2.5 top-2.5 rounded-full border border-neutral-200 bg-white/90 p-1.5 text-neutral-500 opacity-100 shadow-sm transition-all hover:bg-neutral-100 hover:text-neutral-900 dark:border-white/10 dark:bg-[#1b1c20]/90 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white md:opacity-0 md:group-hover:opacity-100"
                          aria-label="Copy user message"
                        >
                          {copiedMessageKey === messageKey ? (
                            <FiCheck className="text-xs text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <FiCopy className="text-xs" />
                          )}
                        </button>
                        <p className="whitespace-pre-wrap pr-8 text-[14.5px] leading-6 text-neutral-900 dark:text-white/92">
                          {message.content}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div
                      key={message.id || index}
                      data-message-id={message.id || `msg-${index}`}
                      className="flex w-full justify-start"
                    >
                      <div className="group relative w-full rounded-2xl px-2 sm:px-3 py-2">
                        {!message.isStreaming && message.content ? (
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(message, messageKey)}
                            className="absolute right-2 top-2 rounded-full border border-neutral-200 bg-white/90 p-1.5 text-neutral-500 opacity-100 shadow-sm transition-all hover:bg-neutral-100 hover:text-neutral-900 dark:border-white/10 dark:bg-[#1b1c20]/90 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white md:opacity-0 md:group-hover:opacity-100"
                            aria-label="Copy assistant message"
                          >
                            {copiedMessageKey === messageKey ? (
                              <FiCheck className="text-xs text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <FiCopy className="text-xs" />
                            )}
                          </button>
                        ) : null}
                        <WorkStepsTimeline
                          steps={message.workSteps}
                          durationMs={message.workDurationMs}
                          isStreaming={Boolean(message.isStreaming)}
                        />
                        {message.content ? (
                          <div className="pr-8 text-[14.5px] leading-6 text-neutral-800 dark:text-white/92">
                            <MarkdownMessage
                              content={message.content}
                              isStreaming={Boolean(message.isStreaming)}
                            />
                          </div>
                        ) : null}
                        {!message.isStreaming &&
                        Array.isArray(message.citations) &&
                        message.citations.length > 0 ? (
                          <DocumentCitations citations={message.citations} />
                        ) : null}
                        {message.isStreaming && message.isContinuing ? (
                          <div className="mt-2 inline-flex items-center gap-2 text-xs text-neutral-500 dark:text-white/55">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-ping" />
                            <span>Continuing response...</span>
                          </div>
                        ) : isWaitingToContinue &&
                          index === messages.length - 1 &&
                          message.isIncomplete ? (
                          <div className="mt-2 inline-flex items-center gap-2 text-xs text-neutral-500 dark:text-white/55">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                            <span>Continuing shortly...</span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Input Bar - Only input sticks to bottom */}
          <div
            className="fixed md:static left-0 right-0 z-20 px-3 md:px-6 pt-3 bg-gradient-to-t from-white via-white/95 to-transparent dark:from-[#1F2020] dark:via-[#1F2020]/95 dark:to-transparent"
            style={{ bottom: isInputFocused ? `${keyboardOffset}px` : "0px" }}
          >
            <div className="relative w-full max-w-3xl mx-auto">
              {!isNearBottom && messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => scrollToBottom("smooth")}
                  aria-label="Move to bottom"
                  className="absolute -top-11 left-1/2 -translate-x-1/2 z-30 flex h-8 w-8 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-700 shadow-md hover:bg-neutral-100 hover:text-neutral-900 dark:border-white/15 dark:bg-[#2a2b2f] dark:text-white/85 dark:hover:bg-[#35363b] transition-all"
                >
                  <FiArrowDown className="text-base" />
                </button>
              )}
              <div className="w-full rounded-[26px] border border-neutral-200/90 bg-white dark:border-white/10 dark:bg-[#2a2b2f] px-3.5 pt-3 pb-2.5 mb-3 md:mb-0 shadow-[0_2px_12px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_16px_rgba(0,0,0,0.28)] focus-within:border-neutral-300 dark:focus-within:border-white/20 transition-colors">
                {pendingAttachment ? (
                  <div className="mb-2.5 flex justify-end">
                    <DocumentAttachmentCard
                      attachment={pendingAttachment.attachment}
                      status={pendingAttachment.status}
                      errorMessage={pendingAttachment.errorMessage}
                      variant="composer"
                      onRemove={handleRemovePendingAttachment}
                    />
                  </div>
                ) : null}
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={handlePdfUpload}
                  className="hidden"
                />
                <textarea
                  ref={textareaRef}
                  rows={1}
                  className="w-full bg-transparent border-none outline-none resize-none max-h-40 overflow-y-auto px-1.5 pt-0.5 pb-2 text-[15px] leading-6 text-neutral-900 placeholder:text-neutral-500 dark:text-white/95 dark:placeholder:text-white/50 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-neutral-300 dark:[&::-webkit-scrollbar-thumb]:bg-neutral-600"
                  placeholder={
                    pendingAttachment?.attachment?.name
                      ? `Ask about ${pendingAttachment.attachment.name}...`
                      : "Ask anything"
                  }
                  value={input}
                  onChange={(e) => {
                    if (isWaitingToContinue) cancelAutoContinue();
                    setinput(e.target.value);
                  }}
                  onFocus={() => setIsInputFocused(true)}
                  onBlur={() => setIsInputFocused(false)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      if (
                        input.trim() &&
                        !isStreaming &&
                        pendingAttachment?.status !== "error"
                      ) {
                        handelSend();
                      }
                    }
                  }}
                />
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={handleTriggerPdfUpload}
                    disabled={isStreaming || isWaitingToContinue}
                    aria-label="Upload PDF"
                    className="w-9 h-9 rounded-full flex items-center justify-center bg-neutral-100 text-neutral-800 hover:bg-neutral-200/80 disabled:opacity-50 dark:bg-white/10 dark:text-white/90 dark:hover:bg-white/15 transition-colors shrink-0"
                  >
                    <FiPlus className="text-lg" />
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handelCommingSoon}
                      aria-label="Voice input"
                      className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-800 hover:bg-neutral-100 dark:text-white/90 dark:hover:bg-white/10 transition-colors shrink-0"
                    >
                      <FiMic className="text-[19px]" />
                    </button>
                    {isStreaming || isWaitingToContinue ? (
                      <button
                        type="button"
                        onClick={handleStopStreaming}
                        aria-label={
                          isWaitingToContinue
                            ? "Cancel auto-continue"
                            : "Stop generating"
                        }
                        className="w-9 h-9 rounded-full flex items-center justify-center bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-white/90 transition-colors shrink-0"
                      >
                        <FiSquare className="text-xs fill-current" />
                      </button>
                    ) : (
                      input.trim() && (
                        <button
                          type="button"
                          onClick={handelSend}
                          disabled={pendingAttachment?.status === "error"}
                          aria-label="Send message"
                          className="w-9 h-9 rounded-full flex items-center justify-center bg-neutral-900 text-white hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed dark:bg-white dark:text-neutral-900 dark:hover:bg-white/90 transition-colors shrink-0"
                        >
                          <FiArrowUp className="text-lg" />
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Footer text */}
          <div className="hidden md:block px-4 text-center text-xs text-neutral-500 dark:text-white/50 py-2 shrink-0">
            <p>AI Assistance can make mistakes. Check important info.</p>
          </div>
        </section>
      </div>
    </main>
  );
};

export default ChatPage;
