/**
 * ToolCallBanner — displays tool call status within the chat.
 *
 * Shows a compact banner for each tool call with:
 * - Tool name and status indicator
 * - Expandable args/output section
 * - Error state
 *
 * Reference: obsidian-copilot's ToolCallBanner pattern.
 */

import * as React from "react";
import { useState, useCallback, memo, useRef, useEffect } from "react";
import type { ToolCallInfo } from "@/types";

// ─── Icons ────────────────────────────────────────────────────────────────

const ChevronRightIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 14,
  className,
}) => (
  <svg
    className={className}
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m9 18 6-6-6-6" />
  </svg>
);

const TerminalIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="4 17 10 11 4 5" />
    <line x1="12" y1="19" x2="20" y2="19" />
  </svg>
);

const FileIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
  </svg>
);

const EditIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    <path d="m15 5 4 4" />
  </svg>
);

const WriteIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
  </svg>
);

// ─── Tool Icon Selector ─────────────────────────────────────────────────

const SearchIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </svg>
);

const InfoIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </svg>
);

function getToolIcon(toolName: string): React.ReactNode {
  switch (toolName) {
    case "bash":
      return <TerminalIcon />;
    case "read":
      return <FileIcon />;
    case "edit":
      return <EditIcon />;
    case "write":
      return <WriteIcon />;
    case "vault_search":
      return <SearchIcon />;
    case "vault_info":
      return <InfoIcon />;
    default:
      return <FileIcon />;
  }
}

// ─── Status Indicator ───────────────────────────────────────────────────

function getStatusStyle(toolCall: ToolCallInfo): {
  dotClass: string;
  label: string;
} {
  if (toolCall.error) {
    return { dotClass: "error", label: "Error" };
  }
  if (toolCall.isExecuting) {
    return { dotClass: "running", label: "Running..." };
  }
  if (toolCall.result !== undefined) {
    // Check for rejected edits
    if (
      toolCall.toolName === "edit" &&
      toolCall.result.startsWith("Edit to ") &&
      toolCall.result.includes("was rejected")
    ) {
      return { dotClass: "rejected", label: "Rejected" };
    }
    return { dotClass: "completed", label: "Done" };
  }
  return { dotClass: "pending", label: "Pending" };
}

// ─── Format Args for Display ────────────────────────────────────────────

function formatArgs(toolName: string, args: Record<string, unknown>): string {
  switch (toolName) {
    case "bash":
      return (args.command as string) || "";
    case "read":
    case "write":
    case "edit":
      return (args.path as string) || "";
    case "vault_search":
      return (args.query as string) || "";
    case "vault_info":
      return `${args.command || ""}${args.path ? " " + args.path : ""}`;
    default:
      return JSON.stringify(args, null, 2);
  }
}

// ─── Single Tool Call Banner ────────────────────────────────────────────

interface SingleToolCallProps {
  toolCall: ToolCallInfo;
}

/** Max visible diff lines before folding */
const MAX_INLINE_DIFF_LINES = 4;

const SingleToolCall: React.FC<SingleToolCallProps> = memo(({ toolCall }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDiffExpanded, setIsDiffExpanded] = useState(false);
  const outputRef = useRef<HTMLPreElement>(null);
  const status = getStatusStyle(toolCall);
  const argsDisplay = formatArgs(toolCall.toolName, toolCall.args);

  const toggleExpand = useCallback(() => {
    setIsExpanded((prev) => !prev);
  }, []);

  // Auto-scroll output when streaming
  useEffect(() => {
    if (isExpanded && outputRef.current && toolCall.isExecuting) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [toolCall.result, isExpanded, toolCall.isExecuting]);

  // Determine if this is an edit with diff that should be shown inline
  const isEditWithDiff =
    toolCall.toolName === "edit" &&
    !toolCall.isExecuting &&
    toolCall.result &&
    hasDiffContent(toolCall.result);

  const diffLines = isEditWithDiff ? getDiffChangeLines(toolCall.result!) : [];
  const hasMoreLines = diffLines.length > MAX_INLINE_DIFF_LINES;
  const visibleDiffLines = isDiffExpanded
    ? diffLines
    : diffLines.slice(0, MAX_INLINE_DIFF_LINES);

  return (
    <div className={`pi-tool-call ${toolCall.error ? "pi-tool-call-error" : ""}`}>
      {/* Header row */}
      <button
        className="pi-tool-call-header"
        onClick={toggleExpand}
        aria-expanded={isExpanded}
      >
        <ChevronRightIcon
          size={12}
          className={`pi-tool-call-chevron ${isExpanded ? "expanded" : ""}`}
        />

        <span className="pi-tool-call-icon">{getToolIcon(toolCall.toolName)}</span>

        <span className="pi-tool-call-name">
          {toolCall.displayName}
        </span>

        {/* Brief args summary */}
        {argsDisplay && (
          <span className="pi-tool-call-args-brief" title={argsDisplay}>
            {argsDisplay.length > 50 ? argsDisplay.slice(0, 50) + "..." : argsDisplay}
          </span>
        )}

        {/* Status */}
        <span className={`pi-tool-call-status ${status.dotClass}`}>
          {toolCall.isExecuting && <span className="pi-agent-spinner" />}
          {status.label}
        </span>
      </button>

      {/* Inline diff preview for edit operations (always visible when done) */}
      {isEditWithDiff && diffLines.length > 0 && (
        <div className="pi-tool-call-inline-diff">
          <pre className="pi-tool-call-diff pi-tool-call-inline-diff-content">
            {visibleDiffLines.map((line, i) => (
              <span
                key={i}
                className={
                  line.startsWith("-") ? "pi-diff-removed" :
                  line.startsWith("+") ? "pi-diff-added" : ""
                }
              >
                {line}
                {i < visibleDiffLines.length - 1 ? "\n" : ""}
              </span>
            ))}
          </pre>
          {hasMoreLines && !isDiffExpanded && (
            <button
              className="pi-tool-call-diff-toggle"
              onClick={(e) => {
                e.stopPropagation();
                setIsDiffExpanded(true);
              }}
            >
              Show {diffLines.length - MAX_INLINE_DIFF_LINES} more lines
            </button>
          )}
          {isDiffExpanded && hasMoreLines && (
            <button
              className="pi-tool-call-diff-toggle"
              onClick={(e) => {
                e.stopPropagation();
                setIsDiffExpanded(false);
              }}
            >
              Show less
            </button>
          )}
        </div>
      )}

      {/* Expanded content */}
      {isExpanded && (
        <div className="pi-tool-call-body">
          {/* Full arguments */}
          {toolCall.toolName === "bash" && !!toolCall.args.command && (
            <div className="pi-tool-call-section">
              <div className="pi-tool-call-section-label">Command</div>
              <pre className="pi-tool-call-code">{String(toolCall.args.command)}</pre>
            </div>
          )}

          {toolCall.toolName !== "bash" && Object.keys(toolCall.args).length > 0 && (
            <div className="pi-tool-call-section">
              <div className="pi-tool-call-section-label">Arguments</div>
              <pre className="pi-tool-call-code">
                {JSON.stringify(toolCall.args, null, 2)}
              </pre>
            </div>
          )}

          {/* Output / Result (skip inline diff for edit since we show it above) */}
          {(toolCall.result || toolCall.isExecuting) && !isEditWithDiff && (
            <div className="pi-tool-call-section">
              <div className="pi-tool-call-section-label">
                {toolCall.isExecuting ? "Output (streaming)" : "Result"}
              </div>
              <pre ref={outputRef} className="pi-tool-call-output">
                {toolCall.result || "(waiting...)"}
              </pre>
            </div>
          )}

          {/* For edits, show the full raw result in expanded view */}
          {isExpanded && isEditWithDiff && (
            <div className="pi-tool-call-section">
              <div className="pi-tool-call-section-label">Full Diff</div>
              <pre ref={outputRef} className="pi-tool-call-output pi-tool-call-diff">
                {renderDiffContent(toolCall.result!)}
              </pre>
            </div>
          )}

          {/* Error */}
          {toolCall.error && (
            <div className="pi-tool-call-section">
              <div className="pi-tool-call-section-label pi-tool-call-error-label">
                Error
              </div>
              <pre className="pi-tool-call-output pi-tool-call-error-output">
                {toolCall.error}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

SingleToolCall.displayName = "SingleToolCall";

// ─── Diff helpers ───────────────────────────────────────────────────────

/** Check if the result text contains diff content */
function hasDiffContent(text: string): boolean {
  return text.includes("--- a/") && text.includes("+++ b/");
}

/** Extract only the actual changed lines (+/-) from a diff, for inline preview */
function getDiffChangeLines(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => {
      // Keep only actual change lines (not headers/hunk markers)
      if (line.startsWith("---") || line.startsWith("+++")) return false;
      if (line.startsWith("@@")) return false;
      if (line.startsWith("-") || line.startsWith("+")) return true;
      return false;
    });
}

/** Render diff content with line-level coloring using React elements */
function renderDiffContent(text: string): React.ReactNode {
  const lines = text.split("\n");
  return lines.map((line, i) => {
    let className = "";
    if (line.startsWith("---") || line.startsWith("+++")) {
      className = "pi-diff-header";
    } else if (line.startsWith("@@")) {
      className = "pi-diff-hunk";
    } else if (line.startsWith("-")) {
      className = "pi-diff-removed";
    } else if (line.startsWith("+")) {
      className = "pi-diff-added";
    }
    return (
      <span key={i} className={className}>
        {line}
        {i < lines.length - 1 ? "\n" : ""}
      </span>
    );
  });
}

// ─── ToolCallBanner (main export) ───────────────────────────────────────

interface ToolCallBannerProps {
  toolCalls: ToolCallInfo[];
}

export const ToolCallBanner: React.FC<ToolCallBannerProps> = memo(
  ({ toolCalls }) => {
    if (!toolCalls || toolCalls.length === 0) return null;

    return (
      <div className="pi-tool-calls">
        {toolCalls.map((tc) => (
          <SingleToolCall key={tc.id} toolCall={tc} />
        ))}
      </div>
    );
  }
);

ToolCallBanner.displayName = "ToolCallBanner";
