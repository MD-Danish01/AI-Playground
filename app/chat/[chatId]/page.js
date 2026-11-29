"use client";
import * as React from "react";
import Sidebar from "@/components/Sidebar";
import MarkdownMessage from "@/components/MarkdownMessage";
import WorkStepsTimeline from "@/components/WorkStepsTimeline";
import { useState, useEffect, useRef, useCallback } from "react";
import {
  FiChevronDown,
  FiCheck,
  FiMic,
  FiPlus,
  FiCopy,
  FiArrowUp,
  FiSquare,
} from "react-icons/fi";
import { redirectToNewChat } from "@/actions/redirect";

const ChatPage = ({ params }) => {
  const Id = React.use(params);
  const chatId = Id.chatId;

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(true);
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
  const copiedTimerRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const textareaRef = useRef(null);
  const titleRequestedForChatRef = useRef(null);
  const abortControllerRef = useRef(null);
  const streamStartTimeRef = useRef(0);

  const handelGenerateTitle = useCallback(async () => {
    const firstUserMessage = messages.find((msg) => msg.role === "user");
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
  }, [chatId, messages]);

  const handleNewChat = async () => {
    try {
      const response = await fetch(`/api/chat/createNewChat`);
      const data = await response.json();
      await redirectToNewChat(data.chatId);
    } catch (error) {
      console.error("Error creating new chat:", error);
    }
  };

  useEffect(() => {
    if (
      !loading &&
      !isStreaming &&
      titleRequestedForChatRef.current !== chatId &&
      (chatName === "New Chat" ||
        chatName === "General Discussion" ||
        chatName === "") &&
      messages.length > 0
    ) {
      handelGenerateTitle();
    }
  }, [
    chatId,
    chatName,
    handelGenerateTitle,
    isStreaming,
    loading,
    messages.length,
  ]);

  useEffect(() => {
    const loadChatData = async () => {
      try {
        setLoading(true);
        const response = await fetch(`/api/chat/messages?chatId=${chatId}`);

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
          setmessages(data.messages);
          setchatName(data.chatName);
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
  }, [chatId]);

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

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;

    const handleScroll = () => {
      const distanceFromBottom =
        container.scrollHeight - container.scrollTop - container.clientHeight;
      setIsNearBottom(distanceFromBottom < 140);
    };

    handleScroll();
    container.addEventListener("scroll", handleScroll);

    return () => {
      container.removeEventListener("scroll", handleScroll);
    };
  }, []);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container || !isNearBottom) return;

    container.scrollTo({
      top: container.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, isNearBottom]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [chatId]);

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
    abortControllerRef.current?.abort();
  };

  const handelSend = async () => {
    const trimmedInput = input.trim();
    if (!trimmedInput || isStreaming) return;

    const userMessage = {
      role: "user",
      content: trimmedInput,
    };

    const assistantClientId = `assistant-${Date.now()}`;
    const streamingPlaceholder = {
      id: assistantClientId,
      role: "assistant",
      content: "",
      workSteps: [
        {
          id: "preparing",
          label: "Thinking",
          detail: "Connecting to assistant",
          status: "running",
          durationMs: 0,
        },
      ],
      workDurationMs: 0,
      isStreaming: true,
    };

    setmessages((prev) => [...prev, userMessage, streamingPlaceholder]);
    setinput("");

    const controller = new AbortController();
    abortControllerRef.current = controller;
    streamStartTimeRef.current = Date.now();
    setIsStreaming(true);

    const updateAssistantMessage = (updater) => {
      setmessages((prev) =>
        prev.map((msg) =>
          msg.id === assistantClientId ? updater(msg) : msg,
        ),
      );
    };

    try {
      const response = await fetch("/api/AIResponse", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          userMessage,
          chatId,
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

      await consumeSseStream(reader, (eventName, data) => {
        if (eventName === "step:start") {
          updateAssistantMessage((msg) => {
            // Replace initial client placeholder step once real server steps begin
            const filtered = (msg.workSteps || []).filter(
              (s) => s.id !== "preparing",
            );
            const exists = filtered.some((s) => s.id === data.id);
            const nextSteps = exists
              ? filtered.map((s) =>
                  s.id === data.id
                    ? { ...s, status: "running", detail: data.detail || s.detail }
                    : s,
                )
              : [
                  ...filtered,
                  {
                    id: data.id,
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
              s.id === data.id ? { ...s, detail: data.detail || s.detail } : s,
            ),
          }));
          return;
        }

        if (eventName === "step:done") {
          updateAssistantMessage((msg) => ({
            ...msg,
            workSteps: (msg.workSteps || []).map((s) =>
              s.id === data.id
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
          updateAssistantMessage((msg) => ({
            ...msg,
            content: `${msg.content || ""}${data.text || ""}`,
          }));
          return;
        }

        if (eventName === "token:replace") {
          updateAssistantMessage((msg) => ({
            ...msg,
            content: String(data.text ?? ""),
          }));
          return;
        }

        if (eventName === "stream:done") {
          updateAssistantMessage((msg) => ({
            ...msg,
            isStreaming: false,
            workDurationMs:
              data.totalDurationMs ||
              Date.now() - streamStartTimeRef.current,
            workSteps: Array.isArray(data.workSteps)
              ? data.workSteps
              : msg.workSteps,
          }));
          return;
        }

        if (eventName === "stream:error") {
          streamErrorMessage =
            data?.message || "An error occurred while streaming response";
        }
      });

      if (streamErrorMessage) {
        throw new Error(streamErrorMessage);
      }

      // Ensure streaming flag clears even if stream closed without explicit stream:done
      updateAssistantMessage((msg) =>
        msg.isStreaming
          ? {
              ...msg,
              isStreaming: false,
              workDurationMs:
                msg.workDurationMs ||
                Date.now() - streamStartTimeRef.current,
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
          workDurationMs: elapsedMs,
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
        workDurationMs: elapsedMs,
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

  const handelCommingSoon = () => {
    alert("This feature is coming soon!");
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
                    <div key={index} className="flex w-full justify-end">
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
                    <div key={message.id || index} className="flex w-full justify-start">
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
                            <MarkdownMessage content={message.content} />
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
            <div className="w-full max-w-3xl mx-auto rounded-[26px] border border-neutral-200/90 bg-white dark:border-white/10 dark:bg-[#2a2b2f] px-3.5 pt-3 pb-2.5 mb-3 md:mb-0 shadow-[0_2px_12px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_16px_rgba(0,0,0,0.28)] focus-within:border-neutral-300 dark:focus-within:border-white/20 transition-colors">
              <textarea
                ref={textareaRef}
                rows={1}
                className="w-full bg-transparent border-none outline-none resize-none max-h-40 overflow-y-auto px-1.5 pt-0.5 pb-2 text-[15px] leading-6 text-neutral-900 placeholder:text-neutral-500 dark:text-white/95 dark:placeholder:text-white/50 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-neutral-300 dark:[&::-webkit-scrollbar-thumb]:bg-neutral-600"
                placeholder="Ask anything"
                value={input}
                onChange={(e) => setinput(e.target.value)}
                onFocus={() => setIsInputFocused(true)}
                onBlur={() => setIsInputFocused(false)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    if (input.trim() && !isStreaming) {
                      handelSend();
                    }
                  }
                }}
              />
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={handelCommingSoon}
                  aria-label="Add attachment"
                  className="w-9 h-9 rounded-full flex items-center justify-center bg-neutral-100 text-neutral-800 hover:bg-neutral-200/80 dark:bg-white/10 dark:text-white/90 dark:hover:bg-white/15 transition-colors shrink-0"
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
                  {isStreaming ? (
                    <button
                      type="button"
                      onClick={handleStopStreaming}
                      aria-label="Stop generating"
                      className="w-9 h-9 rounded-full flex items-center justify-center bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-white/90 transition-colors shrink-0"
                    >
                      <FiSquare className="text-xs fill-current" />
                    </button>
                  ) : (
                    input.trim() && (
                      <button
                        type="button"
                        onClick={handelSend}
                        aria-label="Send message"
                        className="w-9 h-9 rounded-full flex items-center justify-center bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-white/90 transition-colors shrink-0"
                      >
                        <FiArrowUp className="text-lg" />
                      </button>
                    )
                  )}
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
