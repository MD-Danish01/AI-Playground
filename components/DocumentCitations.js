"use client";

import { useState } from "react";
import { FiBookOpen, FiChevronDown, FiFileText } from "react-icons/fi";

const DocumentCitations = ({ citations = [] }) => {
  const [selectedIndex, setSelectedIndex] = useState(null);

  if (!Array.isArray(citations) || citations.length === 0) {
    return null;
  }

  const activeCitation =
    selectedIndex !== null ? citations[selectedIndex] : null;

  return (
    <div className="mt-3.5 border-t border-neutral-200/70 pt-3 dark:border-white/10">
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-neutral-500 dark:text-white/50">
        <FiBookOpen className="h-3.5 w-3.5" />
        <span>Document References ({citations.length})</span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {citations.map((citation, idx) => {
          const isSelected = selectedIndex === idx;
          const pageLabel =
            citation.pageNumber != null ? `p. ${citation.pageNumber}` : null;

          return (
            <button
              key={citation.id || `${citation.fileName}-${idx}`}
              type="button"
              onClick={() => setSelectedIndex(isSelected ? null : idx)}
              aria-expanded={isSelected}
              className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                isSelected
                  ? "border-neutral-900 bg-neutral-900 text-white dark:border-white/30 dark:bg-white/15 dark:text-white"
                  : "border-neutral-200 bg-neutral-50 text-neutral-700 hover:border-neutral-300 hover:bg-neutral-100 dark:border-white/12 dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.08]"
              }`}
            >
              <FiFileText className="h-3 w-3 shrink-0 text-rose-500 dark:text-rose-400" />
              <span className="max-w-[160px] truncate font-medium">
                {citation.fileName}
              </span>
              {pageLabel ? (
                <span
                  className={
                    isSelected
                      ? "text-white/75"
                      : "text-neutral-400 dark:text-white/45"
                  }
                >
                  · {pageLabel}
                </span>
              ) : null}
              <FiChevronDown
                className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                  isSelected ? "rotate-180" : ""
                }`}
              />
            </button>
          );
        })}
      </div>

      {activeCitation ? (
        <div className="mt-2.5 rounded-xl border border-neutral-200/90 bg-neutral-50/90 p-3 text-xs dark:border-white/12 dark:bg-white/[0.04]">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-white/55">
            <span className="font-medium text-neutral-800 dark:text-white/85">
              {activeCitation.fileName}
            </span>
            <div className="flex items-center gap-2">
              {activeCitation.pageNumber != null ? (
                <span>
                  Page {activeCitation.pageNumber}
                  {activeCitation.totalPages != null
                    ? ` of ${activeCitation.totalPages}`
                    : ""}
                </span>
              ) : null}
              {activeCitation.linesFrom != null &&
              activeCitation.linesTo != null ? (
                <span>
                  · Lines {activeCitation.linesFrom}–{activeCitation.linesTo}
                </span>
              ) : null}
            </div>
          </div>
          {activeCitation.snippet ? (
            <p className="leading-relaxed text-neutral-700 dark:text-white/75">
              “{activeCitation.snippet}”
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

export default DocumentCitations;
