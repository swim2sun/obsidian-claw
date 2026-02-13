import * as React from "react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { App, MarkdownRenderer, Component } from "obsidian";
import { AI_SENDER, USER_SENDER } from "@/constants";
import type { ChatMessage, ToolCallInfo } from "@/types";
import { ToolCallBanner } from "@/components/ToolCallBanner";

// ─── Icons (inline SVGs — no lucide dependency needed) ────────────────────

const CopyIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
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
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </svg>
);

const CheckIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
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
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

const TrashIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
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
    <path d="M3 6h18" />
    <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
    <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
  </svg>
);

const RefreshIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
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
    <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
  </svg>
);

const PencilIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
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

// ─── MessageContent: renders markdown for AI, plain text for user ─────────

const MessageContent: React.FC<{
  content: string;
  sender: string;
  app: App;
  isError?: boolean;
}> = ({ content, sender, app, isError }) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const componentRef = useRef<Component | null>(null);

  useEffect(() => {
    if (!contentRef.current) return;

    // Clean up previous render
    if (componentRef.current) {
      componentRef.current.unload();
    }
    contentRef.current.empty();

    if (sender === AI_SENDER && !isError) {
      // Render as Markdown for AI messages
      componentRef.current = new Component();
      componentRef.current.load();

      // Get active file path for resolving relative links
      const activeFile = app.workspace.getActiveFile();
      const sourcePath = activeFile?.path || "";

      MarkdownRenderer.renderMarkdown(
        content,
        contentRef.current,
        sourcePath,
        componentRef.current
      );
    } else if (sender === USER_SENDER) {
      // User messages: plain text, preserve whitespace
      const textEl = document.createElement("div");
      textEl.className = "pi-agent-message-user-text";
      textEl.textContent = content;
      contentRef.current.appendChild(textEl);
    } else {
      // Error messages or other
      contentRef.current.textContent = content;
    }

    return () => {
      if (componentRef.current) {
        componentRef.current.unload();
        componentRef.current = null;
      }
    };
  }, [content, sender, isError]);

  // Handle clicks on [[wiki links]] and internal links in rendered markdown
  useEffect(() => {
    const el = contentRef.current;
    if (!el || sender !== AI_SENDER) return;

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const link = target.closest("a");
      if (!link) return;

      // Internal links (wiki links, markdown links to notes)
      const href = link.getAttribute("data-href") || link.getAttribute("href");
      if (href && !href.startsWith("http://") && !href.startsWith("https://")) {
        e.preventDefault();
        e.stopPropagation();
        app.workspace.openLinkText(href, "", false);
      }
    };

    el.addEventListener("click", handleClick);
    return () => {
      el.removeEventListener("click", handleClick);
    };
  }, [content, sender, app]);

  return <div ref={contentRef} className="pi-agent-message-content" />;
};

// ─── ChatSingleMessage ────────────────────────────────────────────────────

interface ChatSingleMessageProps {
  message: ChatMessage;
  app: App;
  isStreaming: boolean;
  onDelete?: () => void;
  onRetry?: () => void;
  onEdit?: (newContent: string) => void;
}

const ChatSingleMessage: React.FC<ChatSingleMessageProps> = ({
  message,
  app,
  isStreaming,
  onDelete,
  onRetry,
  onEdit,
}) => {
  const [isCopied, setIsCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState(message.content);
  const editRef = useRef<HTMLTextAreaElement>(null);

  const handleCopy = useCallback(() => {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return;

    navigator.clipboard.writeText(message.content).then(() => {
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    });
  }, [message.content]);

  const handleStartEdit = useCallback(() => {
    setEditContent(message.content);
    setIsEditing(true);
  }, [message.content]);

  const handleCancelEdit = useCallback(() => {
    setIsEditing(false);
    setEditContent(message.content);
  }, [message.content]);

  const handleSubmitEdit = useCallback(() => {
    const trimmed = editContent.trim();
    if (trimmed && onEdit) {
      onEdit(trimmed);
    }
    setIsEditing(false);
  }, [editContent, onEdit]);

  // Auto-focus and auto-resize textarea when editing
  useEffect(() => {
    if (isEditing && editRef.current) {
      editRef.current.focus();
      editRef.current.style.height = "auto";
      editRef.current.style.height = Math.min(editRef.current.scrollHeight, 200) + "px";
    }
  }, [isEditing]);

  const isUser = message.sender === USER_SENDER;
  const isError = message.isErrorMessage;

  return (
    <div
      className={`pi-agent-message ${
        isUser ? "pi-agent-message-user" : "pi-agent-message-assistant"
      }`}
    >
      {/* Tool calls banner (before text content) */}
      {message.toolCalls && message.toolCalls.length > 0 && (
        <ToolCallBanner toolCalls={message.toolCalls} app={app} />
      )}

      {/* Message content — or edit mode */}
      {isEditing ? (
        <div className="pi-agent-edit-container">
          <textarea
            ref={editRef}
            className="pi-agent-edit-textarea"
            value={editContent}
            onChange={(e) => {
              setEditContent(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = Math.min(e.target.scrollHeight, 200) + "px";
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmitEdit();
              }
              if (e.key === "Escape") {
                handleCancelEdit();
              }
            }}
          />
          <div className="pi-agent-edit-actions">
            <button
              className="pi-agent-edit-btn primary"
              onClick={handleSubmitEdit}
            >
              Send
            </button>
            <button
              className="pi-agent-edit-btn"
              onClick={handleCancelEdit}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : isError ? (
        <div className="pi-agent-error-message">{message.content}</div>
      ) : (
        <>
          <MessageContent
            content={message.content}
            sender={message.sender}
            app={app}
            isError={isError}
          />
          {/* Display attached images */}
          {message.images && message.images.length > 0 && (
            <div className="pi-agent-message-images">
              {message.images.map((img, idx) => (
                <img
                  key={idx}
                  src={`data:${img.mimeType};base64,${img.data}`}
                  alt={`Attached image ${idx + 1}`}
                  className="pi-agent-message-image"
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* Footer: timestamp + action buttons (hidden during streaming/editing) */}
      {!isStreaming && !isEditing && (
        <div className="tw-flex tw-items-center tw-justify-between tw-mt-1">
          <span
            className="tw-text-faint"
            style={{ fontSize: "var(--font-smallest)" }}
          >
            {formatTimestamp(message.timestamp)}
          </span>

          {/* Action buttons — visible on hover */}
          <div className="pi-agent-message-actions">
            {/* Retry (for error messages only) */}
            {isError && onRetry && (
              <button
                onClick={onRetry}
                className="pi-agent-action-btn"
                title="Retry"
                aria-label="Retry"
              >
                <RefreshIcon />
              </button>
            )}

            {/* Edit (for user messages only) */}
            {isUser && onEdit && (
              <button
                onClick={handleStartEdit}
                className="pi-agent-action-btn"
                title="Edit & resend"
                aria-label="Edit message"
              >
                <PencilIcon />
              </button>
            )}

            {/* Copy */}
            <button
              onClick={handleCopy}
              className={`pi-agent-action-btn ${isCopied ? "copied" : ""}`}
              title={isCopied ? "Copied!" : "Copy"}
              aria-label="Copy message"
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
            </button>

            {/* Delete */}
            {onDelete && (
              <button
                onClick={onDelete}
                className="pi-agent-action-btn"
                title="Delete message"
                aria-label="Delete message"
              >
                <TrashIcon />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ─── Helpers ──────────────────────────────────────────────────────────────

function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  const h = d.getHours().toString().padStart(2, "0");
  const m = d.getMinutes().toString().padStart(2, "0");
  return `${h}:${m}`;
}

// ─── ChatMessages (main export) ───────────────────────────────────────────

interface ChatMessagesProps {
  messages: ChatMessage[];
  currentStreamingText: string;
  currentStreamingToolCalls?: ToolCallInfo[];
  isLoading: boolean;
  app: App;
  onDeleteMessage?: (id: string) => void;
  onRetry?: () => void;
  onEditMessage?: (messageId: string, newContent: string) => void;
}

export const ChatMessages = memo<ChatMessagesProps>(
  ({ messages, currentStreamingText, currentStreamingToolCalls, isLoading, app, onDeleteMessage, onRetry, onEditMessage }) => {
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);

    // Auto-scroll to bottom
    useEffect(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages, currentStreamingText]);

    // ─── Empty State ────────────────────────────────────────────────

    if (messages.length === 0 && !isLoading) {
      return (
        <div className="pi-agent-messages">
          <div className="pi-agent-empty-state">
            {/* Bot icon */}
            <svg
              className="pi-agent-empty-icon"
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 8V4H8" />
              <rect width="16" height="12" x="4" y="8" rx="2" />
              <path d="M2 14h2" />
              <path d="M20 14h2" />
              <path d="M15 13v2" />
              <path d="M9 13v2" />
            </svg>

            <div className="pi-agent-empty-title">Pi Agent</div>
            <div className="pi-agent-empty-subtitle">
              Your AI assistant for Obsidian. I can read, write, and edit files in your vault, and execute commands on your system.
            </div>
          </div>
        </div>
      );
    }

    // ─── Message List ───────────────────────────────────────────────

    return (
      <div
        ref={scrollContainerRef}
        className="pi-agent-messages"
      >
        {messages.map((message, index) => (
          <ChatSingleMessage
            key={message.id}
            message={message}
            app={app}
            isStreaming={false}
            onDelete={
              onDeleteMessage
                ? () => onDeleteMessage(message.id)
                : undefined
            }
            onRetry={
              // Show retry on the last error message only
              message.isErrorMessage && index === messages.length - 1 && onRetry
                ? onRetry
                : undefined
            }
            onEdit={
              // Allow editing user messages (not during loading)
              message.sender === USER_SENDER && onEditMessage && !isLoading
                ? (newContent: string) => onEditMessage(message.id, newContent)
                : undefined
            }
          />
        ))}

        {/* Streaming message (text and/or tool calls) */}
        {isLoading && (currentStreamingText || (currentStreamingToolCalls && currentStreamingToolCalls.length > 0)) && (
          <ChatSingleMessage
            key="streaming"
            message={{
              id: "streaming",
              sender: AI_SENDER,
              content: currentStreamingText,
              timestamp: Date.now(),
              toolCalls: currentStreamingToolCalls,
            }}
            app={app}
            isStreaming={true}
          />
        )}

        {/* Loading indicator (no text and no tool calls yet) */}
        {isLoading && !currentStreamingText && (!currentStreamingToolCalls || currentStreamingToolCalls.length === 0) && (
          <div className="pi-agent-message pi-agent-message-assistant">
            <div className="tw-flex tw-items-center tw-gap-2 tw-py-2">
              <span className="pi-agent-spinner" />
              <span
                className="tw-text-muted"
                style={{ fontSize: "var(--font-ui-small)" }}
              >
                Thinking<span className="pi-agent-thinking-dots" />
              </span>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>
    );
  }
);

ChatMessages.displayName = "ChatMessages";
