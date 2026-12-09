"use client";

import { FiAlertCircle, FiCheck, FiFileText, FiLoader, FiX } from "react-icons/fi";

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileTypeMeta(fileName = "", mimeType = "") {
  const lowerName = String(fileName).toLowerCase();
  const lowerMime = String(mimeType).toLowerCase();

  if (lowerMime.includes("pdf") || lowerName.endsWith(".pdf")) {
    return {
      shortLabel: "PDF",
      badgeClass:
        "bg-rose-500/12 text-rose-600 border-rose-500/20 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-400/20",
    };
  }

  return {
    shortLabel: "DOC",
    badgeClass:
      "bg-sky-500/12 text-sky-600 border-sky-500/20 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-400/20",
  };
}

const DocumentAttachmentCard = ({
  attachment,
  status = "ready", // "uploading" | "ready" | "error"
  errorMessage = "",
  variant = "composer", // "composer" | "message"
  onRemove,
}) => {
  if (!attachment) return null;

  const isComposer = variant === "composer";
  const isUploading = status === "uploading";
  const isError = status === "error";
  const isReady = status === "ready";
  const sizeLabel = formatFileSize(attachment.size);
  const fileMeta = getFileTypeMeta(attachment.name, attachment.type);

  const subLabel = isComposer
    ? isUploading
      ? "Processing PDF..."
      : isError
        ? errorMessage || "Upload failed"
        : sizeLabel || "Ready"
    : sizeLabel || fileMeta.shortLabel;

  return (
    <div
      title={
        isError && errorMessage
          ? `${attachment.name} — ${errorMessage}`
          : attachment.name
      }
      className={`group/doc relative flex items-center gap-2.5 rounded-2xl border px-2.5 py-2 transition-colors ${
        isError
          ? "border-red-300 bg-red-50/70 dark:border-red-500/30 dark:bg-red-500/10"
          : isComposer
            ? "border-neutral-200 bg-neutral-50/90 dark:border-white/12 dark:bg-white/[0.06]"
            : "border-neutral-200/90 bg-white/85 dark:border-white/12 dark:bg-[#232428]"
      } max-w-[240px] sm:max-w-[270px]`}
    >
      {/* Top-left loader / status badge on thumbnail */}
      {isComposer && (isUploading || isError || isReady) ? (
        <span
          aria-label={
            isUploading
              ? "Processing file"
              : isError
                ? "Upload failed"
                : "File ready"
          }
          className={`absolute -left-1.5 -top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full border shadow-xs ${
            isUploading
              ? "border-neutral-200 bg-white text-neutral-700 dark:border-white/15 dark:bg-[#2a2b2f] dark:text-white"
              : isError
                ? "border-red-200 bg-red-50 text-red-600 dark:border-red-500/40 dark:bg-[#2d1b1e] dark:text-red-400"
                : "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-500/35 dark:bg-[#1b2c24] dark:text-emerald-400"
          }`}
        >
          {isUploading ? (
            <FiLoader className="h-3 w-3 animate-spin" />
          ) : isError ? (
            <FiAlertCircle className="h-3 w-3" />
          ) : (
            <FiCheck className="h-3 w-3" />
          )}
        </span>
      ) : null}

      {/* File symbol thumbnail */}
      <div
        className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl border ${fileMeta.badgeClass}`}
      >
        <FiFileText className="h-4 w-4" />
        <span className="mt-0.5 text-[9px] font-bold leading-none tracking-wider">
          {fileMeta.shortLabel}
        </span>
      </div>

      {/* File metadata */}
      <div className="min-w-0 flex-1 pr-1">
        <p className="truncate text-xs font-medium leading-4 text-neutral-900 dark:text-white/92">
          {attachment.name}
        </p>
        <p
          className={`mt-0.5 truncate text-[11px] leading-3.5 ${
            isError
              ? "text-red-600 dark:text-red-400"
              : "text-neutral-500 dark:text-white/55"
          }`}
        >
          {subLabel}
        </p>
      </div>

      {/* Remove / detach control in composer */}
      {isComposer && typeof onRemove === "function" ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${attachment.name}`}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-200/80 hover:text-neutral-800 dark:text-white/45 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <FiX className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
};

export default DocumentAttachmentCard;
