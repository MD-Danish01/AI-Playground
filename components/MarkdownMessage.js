"use client";

import {
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { FiCheck, FiCopy } from "react-icons/fi";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";
import MermaidDiagram, { looksLikeMermaid } from "@/components/MermaidDiagram";

const MarkdownStreamingContext = createContext(false);
const MERMAID_LANGUAGES = new Set(["mermaid", "mmd", "mermaidjs"]);

function normalizeMathDelimiters(content) {
  if (!content) return "";

  return content
    .split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`)/g)
    .map((part, index) => {
      if (index % 2 === 1) return part;

      return part
        .replace(
          /\\\[([\s\S]*?)\\\]/g,
          (_, expr) => `\n$$\n${expr.trim()}\n$$\n`,
        )
        .replace(
          /(?:^|\n)\[\s*\n([\s\S]*?)\n\s*\](?=\n|$)/g,
          (_, expr) => `\n$$\n${expr.trim()}\n$$\n`,
        )
        .replace(/\\\((.+?)\\\)/g, (_, expr) => `$${expr.trim()}$`);
    })
    .join("");
}

function CodeBlock({ children }) {
  const isStreaming = useContext(MarkdownStreamingContext);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const codeElement = isValidElement(children) ? children : null;
  const className = codeElement?.props?.className || "";
  const language = /language-([\w-]+)/.exec(className)?.[1];
  const normalizedLang = language ? language.toLowerCase() : "";
  const rawCode = String(
    codeElement ? codeElement.props.children ?? "" : children ?? "",
  ).replace(/\n$/, "");

  const isMermaid =
    MERMAID_LANGUAGES.has(normalizedLang) ||
    ((!normalizedLang || normalizedLang === "text") &&
      looksLikeMermaid(rawCode));

  if (isMermaid) {
    return <MermaidDiagram code={rawCode} isStreaming={isStreaming} />;
  }

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch (error) {
      console.error("Failed to copy code:", error);
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-neutral-200 dark:border-white/10 bg-[#1e1e1e] shadow-sm">
      <div className="flex items-center justify-between border-b border-white/10 bg-[#252526] px-3.5 py-1.5">
        <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-neutral-300">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopyCode}
          aria-label="Copy code"
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-neutral-300 hover:bg-white/10 hover:text-white transition-colors"
        >
          {copied ? (
            <>
              <FiCheck className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <FiCopy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <SyntaxHighlighter
        language={language || "text"}
        style={vscDarkPlus}
        customStyle={{
          margin: 0,
          padding: "0.875rem 1rem",
          background: "transparent",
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
        {rawCode}
      </SyntaxHighlighter>
    </div>
  );
}

export default function MarkdownMessage({ content, isStreaming = false }) {
  return (
    <MarkdownStreamingContext.Provider value={isStreaming}>
      <ReactMarkdown
        remarkPlugins={[remarkBreaks, remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
        p: ({ children }) => (
          <p className="mb-2.5 last:mb-0 text-[14.5px] leading-6 text-neutral-800 dark:text-white/90">
            {children}
          </p>
        ),
        ul: ({ children }) => (
          <ul className="mb-2.5 list-disc space-y-1 pl-5 text-[14.5px] leading-6 text-neutral-800 dark:text-white/90 last:mb-0">
            {children}
          </ul>
        ),
        ol: ({ children }) => (
          <ol className="mb-2.5 list-decimal space-y-1 pl-5 text-[14.5px] leading-6 text-neutral-800 dark:text-white/90 last:mb-0">
            {children}
          </ol>
        ),
        li: ({ children }) => <li className="pl-0.5 leading-6">{children}</li>,
        blockquote: ({ children }) => (
          <blockquote className="my-2.5 rounded-r-lg border-l-2 border-cyan-600/50 dark:border-cyan-400/50 bg-neutral-100/80 dark:bg-white/5 px-3.5 py-2 italic text-[14px] leading-6 text-neutral-700 dark:text-white/80 last:mb-0">
            {children}
          </blockquote>
        ),
        code: ({ className, children }) => (
          <code
            className={`rounded-md bg-neutral-200/75 dark:bg-white/10 px-1.5 py-0.5 font-mono text-[0.88em] text-neutral-900 dark:text-white/95${
              className ? ` ${className}` : ""
            }`}
          >
            {children}
          </code>
        ),
        pre: CodeBlock,
        hr: () => (
          <hr className="my-3.5 border-neutral-200 dark:border-white/10" />
        ),
        strong: ({ children }) => (
          <strong className="font-semibold text-neutral-950 dark:text-white">
            {children}
          </strong>
        ),
        h1: ({ children }) => (
          <h1 className="mt-3.5 first:mt-0 mb-1.5 text-xl font-semibold tracking-tight text-neutral-950 dark:text-white last:mb-0">
            {children}
          </h1>
        ),
        h2: ({ children }) => (
          <h2 className="mt-3.5 first:mt-0 mb-1.5 text-lg font-semibold tracking-tight text-neutral-950 dark:text-white last:mb-0">
            {children}
          </h2>
        ),
        h3: ({ children }) => (
          <h3 className="mt-3 first:mt-0 mb-1.5 text-base font-semibold tracking-tight text-neutral-950 dark:text-white last:mb-0">
            {children}
          </h3>
        ),
        h4: ({ children }) => (
          <h4 className="mt-2.5 first:mt-0 mb-1 text-sm font-semibold tracking-tight text-neutral-950 dark:text-white last:mb-0">
            {children}
          </h4>
        ),
        table: ({ children }) => (
          <div className="my-2.5 overflow-x-auto rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-white/[0.03]">
            <table className="w-full border-collapse text-left text-[13.5px] leading-5">
              {children}
            </table>
          </div>
        ),
        thead: ({ children }) => (
          <thead className="bg-neutral-100/80 dark:bg-white/5 border-b border-neutral-200 dark:border-white/10">
            {children}
          </thead>
        ),
        tbody: ({ children }) => (
          <tbody className="divide-y divide-neutral-200 dark:divide-white/10">
            {children}
          </tbody>
        ),
        tr: ({ children }) => (
          <tr className="hover:bg-neutral-50 dark:hover:bg-white/[0.03] transition-colors">
            {children}
          </tr>
        ),
        th: ({ children }) => (
          <th className="px-3 py-2 font-semibold text-neutral-900 dark:text-white/95 whitespace-nowrap">
            {children}
          </th>
        ),
        td: ({ children }) => (
          <td className="px-3 py-2 align-top text-neutral-700 dark:text-white/85">
            {children}
          </td>
        ),
        a: ({ children, href }) => (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-cyan-700 dark:text-cyan-300 underline decoration-cyan-700/30 dark:decoration-cyan-300/30 underline-offset-4 transition-colors hover:text-cyan-600 dark:hover:text-cyan-200"
          >
            {children}
          </a>
        ),
        }}
      >
        {normalizeMathDelimiters(content)}
      </ReactMarkdown>
    </MarkdownStreamingContext.Provider>
  );
}
