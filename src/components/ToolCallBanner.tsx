/**
 * ToolCallBanner — displays tool call status within the chat.
 *
 * Different display modes per tool type:
 * - write: file path + content preview (max 4 lines), click to open file
 * - edit: file path + inline diff preview, click to open file
 * - bash: full command (highlighted) + output (last 5 lines), click to expand
 * - read/vault/claw: compact banner with brief args
 */

import * as React from "react";
import { useState, useCallback, memo, useRef, useEffect } from "react";
import type { App } from "obsidian";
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
    case "vault":
      return <SearchIcon />;
    case "claw":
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

// ─── Helpers ────────────────────────────────────────────────────────────

function getFilePath(args: Record<string, unknown>): string {
  return (args.path as string) || (args.file_path as string) || "";
}

function getFileName(filePath: string): string {
  const parts = filePath.split("/");
  return parts[parts.length - 1] || filePath;
}

/** Open a file in Obsidian — converts absolute/relative paths to vault-relative */
function openFileInVault(app: App, filePath: string) {
  if (!filePath) return;
  const vaultBasePath = (app.vault.adapter as any).basePath as string || "";

  let vaultRelative = filePath;

  // If it's an absolute path, strip the vault base path prefix
  if (vaultBasePath && filePath.startsWith(vaultBasePath)) {
    vaultRelative = filePath.slice(vaultBasePath.length);
  }

  // Remove leading slash
  if (vaultRelative.startsWith("/")) {
    vaultRelative = vaultRelative.slice(1);
  }

  app.workspace.openLinkText(vaultRelative, "", false);
}

// ─── Write Tool Call ────────────────────────────────────────────────────

const MAX_WRITE_PREVIEW_LINES = 4;

const WriteToolCall: React.FC<{ toolCall: ToolCallInfo; app?: App }> = memo(
  ({ toolCall, app }) => {
    const [isExpanded, setIsExpanded] = useState(false);
    const status = getStatusStyle(toolCall);
    const filePath = getFilePath(toolCall.args);
    const content = (toolCall.args.content as string) || "";
    const lines = content.split("\n");
    const hasMore = lines.length > MAX_WRITE_PREVIEW_LINES;
    const previewLines = isExpanded ? lines : lines.slice(0, MAX_WRITE_PREVIEW_LINES);

    const handleClick = useCallback(() => {
      if (app && filePath) openFileInVault(app, filePath);
    }, [app, filePath]);

    return (
      <div className={`claw-tool-call ${toolCall.error ? "claw-tool-call-error" : ""}`}>
        <button className="claw-tool-call-header" onClick={handleClick} title="Click to open file">
          <span className="claw-tool-call-icon">{getToolIcon("write")}</span>
          <span className="claw-tool-call-name">{toolCall.displayName}</span>
          <span className="claw-tool-call-args-brief" title={filePath}>
            {getFileName(filePath)}
          </span>
          <span className={`claw-tool-call-status ${status.dotClass}`}>
            {toolCall.isExecuting && <span className="claw-spinner" />}
            {status.label}
          </span>
        </button>

        {/* Content preview */}
        {content && !toolCall.isExecuting && (
          <div className="claw-tool-call-inline-preview">
            <pre className="claw-tool-call-preview-code">
              {previewLines.join("\n")}
            </pre>
            {hasMore && (
              <button
                className="claw-tool-call-diff-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsExpanded(!isExpanded);
                }}
              >
                {isExpanded ? "Show less" : `Show ${lines.length - MAX_WRITE_PREVIEW_LINES} more lines`}
              </button>
            )}
          </div>
        )}

        {toolCall.error && (
          <div className="claw-tool-call-body">
            <div className="claw-tool-call-section">
              <div className="claw-tool-call-section-label claw-tool-call-error-label">Error</div>
              <pre className="claw-tool-call-output claw-tool-call-error-output">{toolCall.error}</pre>
            </div>
          </div>
        )}
      </div>
    );
  }
);
WriteToolCall.displayName = "WriteToolCall";

// ─── Edit Tool Call ─────────────────────────────────────────────────────

const MAX_INLINE_DIFF_LINES = 4;

const EditToolCall: React.FC<{ toolCall: ToolCallInfo; app?: App }> = memo(
  ({ toolCall, app }) => {
    const [isDiffExpanded, setIsDiffExpanded] = useState(false);
    const status = getStatusStyle(toolCall);
    const filePath = getFilePath(toolCall.args);

    const isEditWithDiff =
      !toolCall.isExecuting &&
      toolCall.result &&
      hasDiffContent(toolCall.result);

    const diffLines = isEditWithDiff ? getDiffChangeLines(toolCall.result!) : [];
    const hasMoreLines = diffLines.length > MAX_INLINE_DIFF_LINES;
    const visibleDiffLines = isDiffExpanded
      ? diffLines
      : diffLines.slice(0, MAX_INLINE_DIFF_LINES);

    const handleClick = useCallback(() => {
      if (app && filePath) openFileInVault(app, filePath);
    }, [app, filePath]);

    return (
      <div className={`claw-tool-call ${toolCall.error ? "claw-tool-call-error" : ""}`}>
        <button className="claw-tool-call-header" onClick={handleClick} title="Click to open file">
          <span className="claw-tool-call-icon">{getToolIcon("edit")}</span>
          <span className="claw-tool-call-name">{toolCall.displayName}</span>
          <span className="claw-tool-call-args-brief" title={filePath}>
            {getFileName(filePath)}
          </span>
          <span className={`claw-tool-call-status ${status.dotClass}`}>
            {toolCall.isExecuting && <span className="claw-spinner" />}
            {status.label}
          </span>
        </button>

        {/* Inline diff preview */}
        {isEditWithDiff && diffLines.length > 0 && (
          <div className="claw-tool-call-inline-diff">
            <pre className="claw-tool-call-diff claw-tool-call-inline-diff-content">
              {visibleDiffLines.map((line, i) => (
                <span
                  key={i}
                  className={
                    line.startsWith("-") ? "claw-diff-removed" :
                    line.startsWith("+") ? "claw-diff-added" : ""
                  }
                >
                  {line}
                  {i < visibleDiffLines.length - 1 ? "\n" : ""}
                </span>
              ))}
            </pre>
            {hasMoreLines && (
              <button
                className="claw-tool-call-diff-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsDiffExpanded(!isDiffExpanded);
                }}
              >
                {isDiffExpanded ? "Show less" : `Show ${diffLines.length - MAX_INLINE_DIFF_LINES} more lines`}
              </button>
            )}
          </div>
        )}

        {toolCall.error && (
          <div className="claw-tool-call-body">
            <div className="claw-tool-call-section">
              <div className="claw-tool-call-section-label claw-tool-call-error-label">Error</div>
              <pre className="claw-tool-call-output claw-tool-call-error-output">{toolCall.error}</pre>
            </div>
          </div>
        )}
      </div>
    );
  }
);
EditToolCall.displayName = "EditToolCall";

// ─── Read Tool Call ─────────────────────────────────────────────────────

const MAX_READ_PREVIEW_LINES = 4;

/** Parse read tool output: strip line number prefix (e.g. "     1|content" → { lineNo: "1", text: "content" }) */
function parseReadLine(raw: string): { lineNo: string; text: string } | null {
  // Format: 6-char padded number + "|" + content
  const match = raw.match(/^\s*(\d+)\|(.*)$/);
  if (match) {
    return { lineNo: match[1], text: match[2] };
  }
  return null;
}

const ReadToolCall: React.FC<{ toolCall: ToolCallInfo; app?: App }> = memo(
  ({ toolCall, app }) => {
    const [isExpanded, setIsExpanded] = useState(false);
    const status = getStatusStyle(toolCall);
    const filePath = getFilePath(toolCall.args);
    const content = toolCall.result || "";

    // Split lines, separate truncation notices from code
    const allRawLines = content.split("\n");
    const codeLines: { lineNo: string; text: string }[] = [];
    let truncationNotice = "";

    for (const raw of allRawLines) {
      const parsed = parseReadLine(raw);
      if (parsed) {
        codeLines.push(parsed);
      } else if (raw.startsWith("[") && raw.includes("lines")) {
        truncationNotice = raw;
      }
    }

    const hasMore = codeLines.length > MAX_READ_PREVIEW_LINES;
    const visibleLines = isExpanded ? codeLines : codeLines.slice(0, MAX_READ_PREVIEW_LINES);

    const handleClick = useCallback(() => {
      if (app && filePath) openFileInVault(app, filePath);
    }, [app, filePath]);

    return (
      <div className={`claw-tool-call ${toolCall.error ? "claw-tool-call-error" : ""}`}>
        <button className="claw-tool-call-header" onClick={handleClick} title="Click to open file">
          <span className="claw-tool-call-icon">{getToolIcon("read")}</span>
          <span className="claw-tool-call-name">{toolCall.displayName}</span>
          <span className="claw-tool-call-args-brief" title={filePath}>
            {getFileName(filePath)}
          </span>
          <span className={`claw-tool-call-status ${status.dotClass}`}>
            {toolCall.isExecuting && <span className="claw-spinner" />}
            {status.label}
          </span>
        </button>

        {/* Formatted content preview with line numbers */}
        {codeLines.length > 0 && !toolCall.isExecuting && (
          <div className="claw-tool-call-inline-preview">
            <pre className="claw-tool-call-preview-code claw-tool-call-read-code">
              {visibleLines.map((line, i) => (
                <span key={i} className="claw-tool-call-read-line">
                  <span className="claw-tool-call-read-linenum">{line.lineNo.trim()}</span>{line.text}{i < visibleLines.length - 1 ? "\n" : ""}
                </span>
              ))}
            </pre>
            {hasMore && (
              <button
                className="claw-tool-call-diff-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsExpanded(!isExpanded);
                }}
              >
                {isExpanded ? "Show less" : `Show ${codeLines.length - MAX_READ_PREVIEW_LINES} more lines`}
              </button>
            )}
            {truncationNotice && !isExpanded && (
              <div className="claw-tool-call-read-notice">{truncationNotice}</div>
            )}
          </div>
        )}

        {toolCall.error && (
          <div className="claw-tool-call-body">
            <div className="claw-tool-call-section">
              <div className="claw-tool-call-section-label claw-tool-call-error-label">Error</div>
              <pre className="claw-tool-call-output claw-tool-call-error-output">{toolCall.error}</pre>
            </div>
          </div>
        )}
      </div>
    );
  }
);
ReadToolCall.displayName = "ReadToolCall";

// ─── Vault Search Tool Call ──────────────────────────────────────────────

const MAX_SEARCH_PREVIEW_LINES = 5;

/** Parse vault search results into structured items */
interface SearchResultItem {
  path: string;
  tags?: string;
  snippet?: string;
}

function parseSearchResults(output: string): { summary: string; items: SearchResultItem[] } {
  const lines = output.split("\n");
  const summary = lines[0] || "";
  const items: SearchResultItem[] = [];
  let current: SearchResultItem | null = null;

  for (const line of lines.slice(1)) {
    const pathMatch = line.match(/^- \*\*(.+?)\*\*$/);
    if (pathMatch) {
      if (current) items.push(current);
      current = { path: pathMatch[1] };
      continue;
    }
    if (current) {
      const tagMatch = line.match(/^\s+Tags:\s+(.+)$/);
      if (tagMatch) {
        current.tags = tagMatch[1];
        continue;
      }
      const snippetMatch = line.match(/^\s+>\s+(.+)$/);
      if (snippetMatch) {
        current.snippet = snippetMatch[1];
        continue;
      }
    }
  }
  if (current) items.push(current);
  return { summary, items };
}

const MAX_SEARCH_RESULTS = 3;

const VaultToolCall: React.FC<{ toolCall: ToolCallInfo }> = memo(({ toolCall }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const status = getStatusStyle(toolCall);
  const command = (toolCall.args.command as string) || "";
  const query = (toolCall.args.query as string) || "";
  const path = (toolCall.args.path as string) || "";
  const argsDisplay = command === "search" ? `search "${query}"` : `${command}${path ? " " + path : ""}`;
  const output = toolCall.result || "";

  // For search sub-command, show rich results
  const isSearch = command === "search";
  const { summary, items } = isSearch ? parseSearchResults(output) : { summary: "", items: [] as any[] };
  const lines = !isSearch ? output.split("\n").filter((l) => l.trim()) : [];
  const hasMore = isSearch ? items.length > MAX_SEARCH_RESULTS : lines.length > MAX_INFO_PREVIEW_LINES;
  const visibleItems = isExpanded ? items : items.slice(0, MAX_SEARCH_RESULTS);
  const visibleLines = isExpanded ? lines : lines.slice(0, MAX_INFO_PREVIEW_LINES);

  return (
    <div className={`claw-tool-call ${toolCall.error ? "claw-tool-call-error" : ""}`}>
      <div className="claw-tool-call-header claw-tool-call-header-static">
        <span className="claw-tool-call-icon">{getToolIcon("vault")}</span>
        <span className="claw-tool-call-name">{toolCall.displayName}</span>
        <span className="claw-tool-call-args-brief" title={argsDisplay}>
          {argsDisplay}
        </span>
        <span className={`claw-tool-call-status ${status.dotClass}`}>
          {toolCall.isExecuting && <span className="claw-spinner" />}
          {status.label}
        </span>
      </div>

      {/* Search results display */}
      {isSearch && items.length > 0 && !toolCall.isExecuting && (
        <div className="claw-tool-call-search-results">
          <div className="claw-tool-call-search-summary">{summary}</div>
          {visibleItems.map((item, i) => (
            <div key={i} className="claw-tool-call-search-item">
              <div className="claw-tool-call-search-path">{item.path}</div>
              {item.tags && (
                <div className="claw-tool-call-search-tags">{item.tags}</div>
              )}
              {item.snippet && (
                <div className="claw-tool-call-search-snippet">{item.snippet}</div>
              )}
            </div>
          ))}
          {hasMore && (
            <button
              className="claw-tool-call-diff-toggle"
              onClick={(e) => {
                e.stopPropagation();
                setIsExpanded(!isExpanded);
              }}
            >
              {isExpanded ? "Show less" : `Show ${items.length - MAX_SEARCH_RESULTS} more results`}
            </button>
          )}
        </div>
      )}

      {/* Non-search or fallback display */}
      {!isSearch && lines.length > 0 && !toolCall.isExecuting && (
        <div className="claw-tool-call-inline-preview">
          <pre className="claw-tool-call-preview-code">{visibleLines.join("\n")}</pre>
          {hasMore && (
            <button
              className="claw-tool-call-diff-toggle"
              onClick={(e) => {
                e.stopPropagation();
                setIsExpanded(!isExpanded);
              }}
            >
              {isExpanded ? "Show less" : `Show ${lines.length - MAX_INFO_PREVIEW_LINES} more lines`}
            </button>
          )}
        </div>
      )}

      {/* Fallback for empty search */}
      {isSearch && items.length === 0 && output && !toolCall.isExecuting && (
        <div className="claw-tool-call-inline-preview">
          <pre className="claw-tool-call-preview-code">{output}</pre>
        </div>
      )}

      {toolCall.error && (
        <div className="claw-tool-call-body">
          <div className="claw-tool-call-section">
            <div className="claw-tool-call-section-label claw-tool-call-error-label">Error</div>
            <pre className="claw-tool-call-output claw-tool-call-error-output">{toolCall.error}</pre>
          </div>
        </div>
      )}
    </div>
  );
});
VaultToolCall.displayName = "VaultToolCall";

// ─── Claw Meta-Tool Call ────────────────────────────────────────────────

const MAX_INFO_PREVIEW_LINES = 5;

const ClawToolCall: React.FC<{ toolCall: ToolCallInfo }> = memo(({ toolCall }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const status = getStatusStyle(toolCall);
  const command = (toolCall.args.command as string) || "";
  const argsDisplay = command;
  const output = toolCall.result || "";
  const lines = output.split("\n").filter((l) => l.trim());
  const hasMore = lines.length > MAX_INFO_PREVIEW_LINES;
  const visibleLines = isExpanded ? lines : lines.slice(0, MAX_INFO_PREVIEW_LINES);

  return (
    <div className={`claw-tool-call ${toolCall.error ? "claw-tool-call-error" : ""}`}>
      <div className="claw-tool-call-header claw-tool-call-header-static">
        <span className="claw-tool-call-icon">{getToolIcon("claw")}</span>
        <span className="claw-tool-call-name">{toolCall.displayName}</span>
        <span className="claw-tool-call-args-brief" title={argsDisplay}>
          {argsDisplay}
        </span>
        <span className={`claw-tool-call-status ${status.dotClass}`}>
          {toolCall.isExecuting && <span className="claw-spinner" />}
          {status.label}
        </span>
      </div>

      {lines.length > 0 && !toolCall.isExecuting && (
        <div className="claw-tool-call-inline-preview">
          <pre className="claw-tool-call-preview-code">{visibleLines.join("\n")}</pre>
          {hasMore && (
            <button
              className="claw-tool-call-diff-toggle"
              onClick={(e) => {
                e.stopPropagation();
                setIsExpanded(!isExpanded);
              }}
            >
              {isExpanded ? "Show less" : `Show ${lines.length - MAX_INFO_PREVIEW_LINES} more lines`}
            </button>
          )}
        </div>
      )}

      {toolCall.error && (
        <div className="claw-tool-call-body">
          <div className="claw-tool-call-section">
            <div className="claw-tool-call-section-label claw-tool-call-error-label">Error</div>
            <pre className="claw-tool-call-output claw-tool-call-error-output">{toolCall.error}</pre>
          </div>
        </div>
      )}
    </div>
  );
});
ClawToolCall.displayName = "ClawToolCall";

// ─── Bash Tool Call ─────────────────────────────────────────────────────

const MAX_BASH_OUTPUT_LINES = 5;

const BashToolCall: React.FC<{ toolCall: ToolCallInfo }> = memo(({ toolCall }) => {
  const [isOutputExpanded, setIsOutputExpanded] = useState(false);
  const outputRef = useRef<HTMLPreElement>(null);
  const status = getStatusStyle(toolCall);
  const command = (toolCall.args.command as string) || "";
  const output = toolCall.result || "";
  const outputLines = output.split("\n");
  const hasMoreOutput = outputLines.length > MAX_BASH_OUTPUT_LINES;
  const visibleOutputLines = isOutputExpanded
    ? outputLines
    : outputLines.slice(-MAX_BASH_OUTPUT_LINES);

  // Auto-scroll output when streaming
  useEffect(() => {
    if (outputRef.current && toolCall.isExecuting) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [toolCall.result, toolCall.isExecuting]);

  return (
    <div className={`claw-tool-call ${toolCall.error ? "claw-tool-call-error" : ""}`}>
      {/* Header with status only */}
      <div className="claw-tool-call-header claw-tool-call-header-static">
        <span className="claw-tool-call-icon">{getToolIcon("bash")}</span>
        <span className="claw-tool-call-name">{toolCall.displayName}</span>
        <span className={`claw-tool-call-status ${status.dotClass}`}>
          {toolCall.isExecuting && <span className="claw-spinner" />}
          {status.label}
        </span>
      </div>

      {/* Command block — always visible, full content, highlighted */}
      {command && (
        <div className="claw-tool-call-bash-command">
          <pre className="claw-tool-call-bash-command-code">
            <span className="claw-tool-call-bash-prompt">$</span> {command}
          </pre>
        </div>
      )}

      {/* Output — last 5 lines, expandable */}
      {(output || toolCall.isExecuting) && (
        <div className="claw-tool-call-bash-output-section">
          {hasMoreOutput && !isOutputExpanded && (
            <button
              className="claw-tool-call-diff-toggle"
              onClick={() => setIsOutputExpanded(true)}
            >
              Show {outputLines.length - MAX_BASH_OUTPUT_LINES} more lines above
            </button>
          )}
          <pre
            ref={outputRef}
            className="claw-tool-call-bash-output"
          >
            {toolCall.isExecuting && !output ? "(waiting...)" : visibleOutputLines.join("\n")}
          </pre>
          {isOutputExpanded && hasMoreOutput && (
            <button
              className="claw-tool-call-diff-toggle"
              onClick={() => setIsOutputExpanded(false)}
            >
              Show less
            </button>
          )}
        </div>
      )}

      {toolCall.error && (
        <div className="claw-tool-call-body">
          <div className="claw-tool-call-section">
            <div className="claw-tool-call-section-label claw-tool-call-error-label">Error</div>
            <pre className="claw-tool-call-output claw-tool-call-error-output">{toolCall.error}</pre>
          </div>
        </div>
      )}
    </div>
  );
});
BashToolCall.displayName = "BashToolCall";

// ─── Default (Generic) Tool Call ────────────────────────────────────────

const GenericToolCall: React.FC<{ toolCall: ToolCallInfo }> = memo(({ toolCall }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const status = getStatusStyle(toolCall);
  const argsDisplay = formatArgsForGeneric(toolCall.toolName, toolCall.args);

  const toggleExpand = useCallback(() => {
    setIsExpanded((prev) => !prev);
  }, []);

  return (
    <div className={`claw-tool-call ${toolCall.error ? "claw-tool-call-error" : ""}`}>
      <button className="claw-tool-call-header" onClick={toggleExpand} aria-expanded={isExpanded}>
        <ChevronRightIcon
          size={12}
          className={`claw-tool-call-chevron ${isExpanded ? "expanded" : ""}`}
        />
        <span className="claw-tool-call-icon">{getToolIcon(toolCall.toolName)}</span>
        <span className="claw-tool-call-name">{toolCall.displayName}</span>
        {argsDisplay && (
          <span className="claw-tool-call-args-brief" title={argsDisplay}>
            {argsDisplay.length > 50 ? argsDisplay.slice(0, 50) + "..." : argsDisplay}
          </span>
        )}
        <span className={`claw-tool-call-status ${status.dotClass}`}>
          {toolCall.isExecuting && <span className="claw-spinner" />}
          {status.label}
        </span>
      </button>

      {isExpanded && (
        <div className="claw-tool-call-body">
          {Object.keys(toolCall.args).length > 0 && (
            <div className="claw-tool-call-section">
              <div className="claw-tool-call-section-label">Arguments</div>
              <pre className="claw-tool-call-code">{JSON.stringify(toolCall.args, null, 2)}</pre>
            </div>
          )}
          {toolCall.result && (
            <div className="claw-tool-call-section">
              <div className="claw-tool-call-section-label">Result</div>
              <pre className="claw-tool-call-output">{toolCall.result}</pre>
            </div>
          )}
          {toolCall.error && (
            <div className="claw-tool-call-section">
              <div className="claw-tool-call-section-label claw-tool-call-error-label">Error</div>
              <pre className="claw-tool-call-output claw-tool-call-error-output">{toolCall.error}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
GenericToolCall.displayName = "GenericToolCall";

function formatArgsForGeneric(toolName: string, args: Record<string, unknown>): string {
  switch (toolName) {
    case "read":
      return (args.path as string) || "";
    default:
      return JSON.stringify(args, null, 2);
  }
}

// ─── Diff helpers ───────────────────────────────────────────────────────

function hasDiffContent(text: string): boolean {
  return text.includes("--- a/") && text.includes("+++ b/");
}

function getDiffChangeLines(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => {
      if (line.startsWith("---") || line.startsWith("+++")) return false;
      if (line.startsWith("@@")) return false;
      if (line.startsWith("-") || line.startsWith("+")) return true;
      return false;
    });
}

// ─── SingleToolCall — routes to the correct sub-component ───────────────

interface SingleToolCallProps {
  toolCall: ToolCallInfo;
  app?: App;
}

const SingleToolCall: React.FC<SingleToolCallProps> = memo(({ toolCall, app }) => {
  switch (toolCall.toolName) {
    case "write":
      return <WriteToolCall toolCall={toolCall} app={app} />;
    case "edit":
      return <EditToolCall toolCall={toolCall} app={app} />;
    case "read":
      return <ReadToolCall toolCall={toolCall} app={app} />;
    case "bash":
      return <BashToolCall toolCall={toolCall} />;
    case "vault":
      return <VaultToolCall toolCall={toolCall} />;
    case "claw":
      return <ClawToolCall toolCall={toolCall} />;
    default:
      return <GenericToolCall toolCall={toolCall} />;
  }
});
SingleToolCall.displayName = "SingleToolCall";

// ─── ToolCallBanner (main export) ───────────────────────────────────────

interface ToolCallBannerProps {
  toolCalls: ToolCallInfo[];
  app?: App;
}

export const ToolCallBanner: React.FC<ToolCallBannerProps> = memo(
  ({ toolCalls, app }) => {
    if (!toolCalls || toolCalls.length === 0) return null;

    return (
      <div className="claw-tool-calls">
        {toolCalls.map((tc) => (
          <SingleToolCall key={tc.id} toolCall={tc} app={app} />
        ))}
      </div>
    );
  }
);

ToolCallBanner.displayName = "ToolCallBanner";
