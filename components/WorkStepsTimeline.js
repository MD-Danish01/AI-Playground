"use client";

import { useEffect, useRef, useState } from "react";
import {
  FiAlertCircle,
  FiCheck,
  FiChevronRight,
  FiLoader,
} from "react-icons/fi";

function formatTotalDuration(ms) {
  if (!ms || ms < 1000) return "<1s";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function formatStepDuration(ms) {
  if (!ms || ms <= 0) return "";
  return `${(ms / 1000).toFixed(1)}s`;
}

const WorkStepsTimeline = ({
  steps = [],
  durationMs = 0,
  isStreaming = false,
}) => {
  const [expandedDuringStream, setExpandedDuringStream] = useState(false);
  const [expandedAfterDone, setExpandedAfterDone] = useState(false);
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const streamStartRef = useRef(0);

  useEffect(() => {
    if (!isStreaming) return;

    streamStartRef.current = Date.now();
    const timer = window.setInterval(() => {
      setLiveElapsedMs(Date.now() - streamStartRef.current);
    }, 250);

    return () => {
      window.clearInterval(timer);
    };
  }, [isStreaming]);

  const hasSteps = Array.isArray(steps) && steps.length > 0;
  if (!isStreaming && !hasSteps) return null;

  const isExpanded = isStreaming ? expandedDuringStream : expandedAfterDone;
  const activeStep =
    [...steps].reverse().find((step) => step.status === "running") ||
    steps[steps.length - 1];

  const handleToggle = () => {
    if (isStreaming) {
      setExpandedDuringStream((prev) => !prev);
    } else {
      setExpandedAfterDone((prev) => !prev);
    }
  };

  const liveSeconds = Math.max(0, Math.floor(liveElapsedMs / 1000));
  const summaryLabel = isStreaming
    ? activeStep?.label || "Thinking"
    : `Worked for ${formatTotalDuration(durationMs)}`;

  return (
    <div className="mb-2.5 select-none">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={isExpanded}
        className="group/steps inline-flex items-center gap-1.5 rounded-lg px-2 py-1 -ml-2 text-xs font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-white/60 dark:hover:bg-white/8 dark:hover:text-white/90 transition-colors"
      >
        {isStreaming ? (
          <span className="relative flex h-2 w-2 mr-0.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500/75 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
          </span>
        ) : null}

        <span className={isStreaming ? "animate-pulse" : ""}>
          {summaryLabel}
        </span>

        {isStreaming && liveSeconds > 0 ? (
          <span className="text-[11px] tabular-nums text-neutral-400 dark:text-white/40">
            · {liveSeconds}s
          </span>
        ) : null}

        <FiChevronRight
          className={`text-[13px] text-neutral-400 dark:text-white/45 transition-transform duration-150 ${
            isExpanded ? "rotate-90" : ""
          }`}
        />
      </button>

      {isExpanded && hasSteps && (
        <div className="mt-1.5 rounded-xl border border-neutral-200/80 bg-neutral-50/80 px-3 py-2.5 dark:border-white/10 dark:bg-white/[0.03]">
          <ul className="space-y-2">
            {steps.map((step, index) => {
              const isRunning = step.status === "running";
              const isError = step.status === "error";

              return (
                <li
                  key={`${step.id}-${index}`}
                  className="flex items-start justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="mt-0.5 shrink-0">
                      {isRunning ? (
                        <FiLoader className="text-[13px] animate-spin text-emerald-600 dark:text-emerald-400" />
                      ) : isError ? (
                        <FiAlertCircle className="text-[13px] text-red-500 dark:text-red-400" />
                      ) : (
                        <FiCheck className="text-[13px] text-emerald-600 dark:text-emerald-400" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p
                        className={`font-medium leading-4 ${
                          isRunning
                            ? "text-neutral-900 dark:text-white/95"
                            : isError
                              ? "text-red-600 dark:text-red-400"
                              : "text-neutral-700 dark:text-white/80"
                        }`}
                      >
                        {step.label}
                      </p>
                      {step.detail ? (
                        <p className="mt-0.5 text-[11px] leading-4 text-neutral-500 dark:text-white/45 truncate">
                          {step.detail}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {!isRunning && step.durationMs > 0 ? (
                    <span className="shrink-0 text-[11px] tabular-nums text-neutral-400 dark:text-white/40">
                      {formatStepDuration(step.durationMs)}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};

export default WorkStepsTimeline;
