"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  FiAlertTriangle,
  FiCheck,
  FiCode,
  FiCopy,
  FiDownload,
  FiEye,
  FiMaximize2,
  FiX,
  FiZoomIn,
  FiZoomOut,
} from "react-icons/fi";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";
import { useTheme } from "@/components/ThemeProvider";

let mermaidLoaderPromise = null;
let renderQueue = Promise.resolve();

function loadMermaid() {
  if (!mermaidLoaderPromise) {
    mermaidLoaderPromise = import("mermaid").then((mod) => mod.default || mod);
  }
  return mermaidLoaderPromise;
}

function enqueueMermaidTask(task) {
  const next = renderQueue.then(task, task);
  renderQueue = next.catch(() => {});
  return next;
}

const MERMAID_HEADER_REGEX =
  /^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|gitGraph|mindmap|timeline|quadrantChart|xychart-beta|sankey-beta|block-beta|packet-beta|kanban|architecture-beta|requirementDiagram|zenuml|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment)\b/;

export function looksLikeMermaid(code) {
  const lines = String(code ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%")) continue;
    return MERMAID_HEADER_REGEX.test(line);
  }
  return false;
}

function detectDiagramLabel(code) {
  const lines = String(code ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%")) continue;
    const match = line.match(/^([A-Za-z0-9_-]+)/);
    return match ? match[1] : "diagram";
  }
  return "diagram";
}

function sanitizeMermaidCode(raw) {
  let code = String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .trim();

  // LLMs occasionally repeat "mermaid" as the first line inside a ```mermaid block.
  code = code.replace(/^mermaid\s*\n/i, "");

  // Replace smart quotes with standard ASCII quotes.
  code = code.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

  // Replace HTML <br> variants with self-closing <br/> for SVG compatibility.
  code = code.replace(/<br\s*\/?>/gi, "<br/>");

  // In flowcharts/graphs, quote unquoted [...] labels that contain special chars like () / : & < >
  if (/^(?:graph|flowchart)\b/m.test(code)) {
    code = code
      .split("\n")
      .map((line) => {
        if (line.trim().startsWith("%%")) return line;
        return line.replace(
          /([A-Za-z0-9_.-]+)\[([^[\]\n"]+)\]/g,
          (full, nodeId, inner) => {
            const trimmedInner = inner.trim();
            // Skip special Mermaid node shapes like [(db)], ([stadium]), [/trap/], [\trap\]
            if (
              trimmedInner.startsWith("(") ||
              trimmedInner.startsWith("/") ||
              trimmedInner.startsWith("\\") ||
              trimmedInner.endsWith(")") ||
              trimmedInner.endsWith("/") ||
              trimmedInner.endsWith("\\")
            ) {
              return full;
            }
            if (!/[():/&<>]/.test(trimmedInner)) {
              return full;
            }
            const escaped = trimmedInner.replace(/"/g, "'");
            return `${nodeId}["${escaped}"]`;
          },
        );
      })
      .join("\n");
  }

  return code;
}

function buildMermaidConfig(isDark) {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: isDark ? "dark" : "default",
    fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif",
    flowchart: {
      useMaxWidth: true,
      htmlLabels: true,
      curve: "basis",
    },
    themeVariables: isDark
      ? {
          background: "transparent",
          primaryColor: "#263238",
          primaryTextColor: "#f3f4f6",
          primaryBorderColor: "#4b5563",
          lineColor: "#9ca3af",
          secondaryColor: "#1f2937",
          tertiaryColor: "#111827",
        }
      : {
          background: "transparent",
          primaryColor: "#f0f9ff",
          primaryTextColor: "#111827",
          primaryBorderColor: "#7dd3fc",
          lineColor: "#475569",
          secondaryColor: "#f8fafc",
          tertiaryColor: "#f1f5f9",
        },
  };
}

export default function MermaidDiagram({ code, isStreaming = false }) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const reactId = useId().replace(/[:]/g, "");

  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState("diagram");
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const copyTimerRef = useRef(null);
  const renderCounterRef = useRef(0);

  const diagramLabel = useMemo(() => detectDiagramLabel(code), [code]);

  useEffect(() => {
    return () => {
      window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        setIsFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen]);

  const trimmedCode = useMemo(() => String(code ?? "").trim(), [code]);

  useEffect(() => {
    if (!trimmedCode) {
      return;
    }

    let cancelled = false;
    const delayMs = isStreaming ? 280 : 0;

    const timer = window.setTimeout(() => {
      const renderId = `mermaid-${reactId}-${++renderCounterRef.current}`;

      enqueueMermaidTask(async () => {
        if (cancelled) return;
        const mermaid = await loadMermaid();
        if (cancelled) return;

        mermaid.initialize(buildMermaidConfig(isDark));

        let validCode = trimmedCode;
        try {
          await mermaid.parse(validCode);
        } catch {
          const sanitized = sanitizeMermaidCode(trimmedCode);
          try {
            await mermaid.parse(sanitized);
            validCode = sanitized;
          } catch (parseErr) {
            if (!cancelled && !isStreaming) {
              setError(
                parseErr?.message || "Invalid Mermaid diagram syntax.",
              );
            }
            return;
          }
        }

        try {
          const result = await mermaid.render(renderId, validCode);
          if (!cancelled && result?.svg) {
            setSvg(result.svg);
            setError("");
          }
        } catch (renderErr) {
          if (!cancelled && !isStreaming) {
            setError(renderErr?.message || "Failed to render diagram.");
          }
        } finally {
          document.getElementById(`d${renderId}`)?.remove();
        }
      });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedCode, isDark, isStreaming, reactId]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(String(code ?? ""));
      setCopied(true);
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch (err) {
      console.error("Failed to copy diagram source:", err);
    }
  };

  const handleDownloadSvg = () => {
    if (!svg) return;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${diagramLabel || "diagram"}.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleZoomOut = () => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
  const handleZoomIn = () => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)));
  const handleZoomReset = () => setZoom(1);

  const activeSvg = trimmedCode ? svg : "";
  const activeError = trimmedCode ? error : "";
  const showDiagram = viewMode === "diagram" && Boolean(activeSvg) && !activeError;
  const showStreamingPending = isStreaming && !activeSvg;

  const renderSvgCanvas = (inModal = false) => (
    <div
      className={`overflow-auto ${
        inModal
          ? "flex-1 p-6 flex items-center justify-center"
          : "p-4 min-h-[120px] max-h-[540px]"
      }`}
    >
      <div
        className="mx-auto flex justify-center transition-all duration-150"
        style={
          zoom !== 1
            ? { width: `${Math.round(zoom * 100)}%`, minWidth: "100%" }
            : undefined
        }
      >
        <div
          className={`w-full flex justify-center [&_svg]:h-auto ${
            zoom === 1
              ? "[&_svg]:max-w-full"
              : "[&_svg]:w-full [&_svg]:!max-w-none"
          }`}
          dangerouslySetInnerHTML={{ __html: activeSvg }}
        />
      </div>
    </div>
  );

  const renderCodeView = () => (
    <SyntaxHighlighter
      language="mermaid"
      style={vscDarkPlus}
      customStyle={{
        margin: 0,
        padding: "0.875rem 1rem",
        background: "#1e1e1e",
        fontSize: "13px",
        lineHeight: "1.55",
      }}
      codeTagProps={{
        style: {
          fontFamily:
            "var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        },
      }}
    >
      {code}
    </SyntaxHighlighter>
  );

  return (
    <>
      <div className="my-2.5 overflow-hidden rounded-xl border border-neutral-200 dark:border-white/10 bg-neutral-50/70 dark:bg-[#191a1c] shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 dark:border-white/10 bg-neutral-100/90 dark:bg-[#252526] px-3 py-1.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-neutral-600 dark:text-neutral-300">
              Mermaid
            </span>
            {diagramLabel && diagramLabel !== "diagram" ? (
              <span className="rounded-full bg-neutral-200/80 dark:bg-white/10 px-2 py-0.5 text-[10px] font-medium text-neutral-600 dark:text-neutral-300">
                {diagramLabel}
              </span>
            ) : null}
            {showStreamingPending ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-ping" />
                Generating...
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            {activeSvg && !activeError ? (
              <div className="mr-1 inline-flex rounded-lg border border-neutral-200 dark:border-white/10 bg-white dark:bg-black/20 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode("diagram")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    viewMode === "diagram"
                      ? "bg-neutral-900 text-white dark:bg-white/15 dark:text-white"
                      : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  <FiEye className="h-3 w-3" />
                  <span>Diagram</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("code")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    viewMode === "code"
                      ? "bg-neutral-900 text-white dark:bg-white/15 dark:text-white"
                      : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  <FiCode className="h-3 w-3" />
                  <span>Code</span>
                </button>
              </div>
            ) : null}

            {showDiagram ? (
              <>
                <button
                  type="button"
                  onClick={handleZoomOut}
                  disabled={zoom <= 0.5}
                  title="Zoom out"
                  aria-label="Zoom out diagram"
                  className="rounded-md p-1 text-neutral-600 hover:bg-neutral-200/80 hover:text-neutral-900 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
                >
                  <FiZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleZoomReset}
                  title="Reset zoom"
                  className="rounded-md px-1.5 py-0.5 text-[11px] tabular-nums text-neutral-600 hover:bg-neutral-200/80 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={handleZoomIn}
                  disabled={zoom >= 2.5}
                  title="Zoom in"
                  aria-label="Zoom in diagram"
                  className="rounded-md p-1 text-neutral-600 hover:bg-neutral-200/80 hover:text-neutral-900 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
                >
                  <FiZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSvg}
                  title="Download SVG"
                  aria-label="Download diagram as SVG"
                  className="rounded-md p-1 text-neutral-600 hover:bg-neutral-200/80 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
                >
                  <FiDownload className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsFullscreen(true)}
                  title="Expand diagram"
                  aria-label="Expand diagram"
                  className="rounded-md p-1 text-neutral-600 hover:bg-neutral-200/80 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
                >
                  <FiMaximize2 className="h-3.5 w-3.5" />
                </button>
              </>
            ) : null}

            <button
              type="button"
              onClick={handleCopy}
              title="Copy Mermaid code"
              aria-label="Copy Mermaid code"
              className="rounded-md p-1 text-neutral-600 hover:bg-neutral-200/80 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
            >
              {copied ? (
                <FiCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <FiCopy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {activeError && !isStreaming ? (
          <div>
            <div className="flex items-start gap-2 border-b border-amber-500/20 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300">
              <FiAlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="min-w-0">
                <p className="font-medium">Could not render diagram</p>
                <p className="truncate opacity-80">{activeError}</p>
              </div>
            </div>
            {renderCodeView()}
          </div>
        ) : showDiagram ? (
          renderSvgCanvas(false)
        ) : (
          renderCodeView()
        )}
      </div>

      {isFullscreen && activeSvg ? (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/75 backdrop-blur-xs p-4 sm:p-6"
          onClick={() => setIsFullscreen(false)}
        >
          <div
            className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-[#191a1c] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-neutral-200 dark:border-white/10 bg-neutral-100/90 dark:bg-[#252526] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-neutral-700 dark:text-neutral-200">
                  Mermaid Diagram
                </span>
                {diagramLabel && diagramLabel !== "diagram" ? (
                  <span className="rounded-full bg-neutral-200 dark:bg-white/10 px-2 py-0.5 text-[11px] text-neutral-600 dark:text-neutral-300">
                    {diagramLabel}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleZoomOut}
                  disabled={zoom <= 0.5}
                  className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-200/80 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10"
                  aria-label="Zoom out"
                >
                  <FiZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleZoomReset}
                  className="rounded-md px-2 py-1 text-xs tabular-nums text-neutral-600 hover:bg-neutral-200/80 dark:text-neutral-300 dark:hover:bg-white/10"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={handleZoomIn}
                  disabled={zoom >= 2.5}
                  className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-200/80 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10"
                  aria-label="Zoom in"
                >
                  <FiZoomIn className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSvg}
                  className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-200/80 dark:text-neutral-300 dark:hover:bg-white/10"
                  aria-label="Download SVG"
                >
                  <FiDownload className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsFullscreen(false)}
                  className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-200/80 dark:text-neutral-300 dark:hover:bg-white/10"
                  aria-label="Close fullscreen diagram"
                >
                  <FiX className="h-4 w-4" />
                </button>
              </div>
            </div>
            {renderSvgCanvas(true)}
          </div>
        </div>
      ) : null}
    </>
  );
}
