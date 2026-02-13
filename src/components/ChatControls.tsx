import * as React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PiAgentSettings } from "@/types";
import type { SessionSummary } from "@/services/SessionStore";

// ─── Icons ────────────────────────────────────────────────────────────────

const NewChatIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    <line x1="12" y1="8" x2="12" y2="14" />
    <line x1="9" y1="11" x2="15" y2="11" />
  </svg>
);

const HistoryIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
    <path d="M12 7v5l4 2" />
  </svg>
);

const TrashIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

const ExportIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

// ─── Component ────────────────────────────────────────────────────────────

interface ChatControlsProps {
  settings: PiAgentSettings;
  onNewChat: () => void;
  onExportChat: () => void;
  onLoadSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  sessions: SessionSummary[];
  currentSessionId?: string;
  hasMessages: boolean;
}

export const ChatControls: React.FC<ChatControlsProps> = ({
  settings,
  onNewChat,
  onExportChat,
  onLoadSession,
  onDeleteSession,
  sessions,
  currentSessionId,
  hasMessages,
}) => {
  const [showHistory, setShowHistory] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const isAntigravity = settings.provider === "antigravity";
  const isConnected = !isAntigravity || !!settings.antigravityCredentials;

  const providerLabel = (): string => {
    switch (settings.provider) {
      case "antigravity": return "Antigravity";
      case "anthropic": return "Anthropic";
      case "openai": return "OpenAI";
      default: return settings.provider;
    }
  };

  // Close history panel when clicking outside
  useEffect(() => {
    if (!showHistory) return;
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setShowHistory(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showHistory]);

  const handleLoadSession = useCallback(
    (id: string) => {
      onLoadSession(id);
      setShowHistory(false);
    },
    [onLoadSession]
  );

  const handleDeleteSession = useCallback(
    (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      onDeleteSession(id);
    },
    [onDeleteSession]
  );

  const formatTime = (ts: number): string => {
    const date = new Date(ts);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday = date.toDateString() === yesterday.toDateString();

    if (isToday) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (isYesterday) return "Yesterday";
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
  };

  return (
    <div className="pi-agent-controls" ref={panelRef}>
      {/* Left: Model info */}
      <div
        className="pi-agent-model-label"
        title={`${providerLabel()} / ${settings.modelId}`}
      >
        <span className={`provider-dot ${isConnected ? "connected" : "disconnected"}`} />
        <span>{settings.modelId || "No model"}</span>
      </div>

      {/* Right: action buttons */}
      <div className="tw-flex tw-items-center tw-gap-1">
        {/* Export */}
        {hasMessages && (
          <button
            onClick={onExportChat}
            className="pi-agent-action-btn"
            style={{ width: 28, height: 28 }}
            title="Export chat as note"
            aria-label="Export chat as note"
          >
            <ExportIcon />
          </button>
        )}

        {/* History */}
        <button
          onClick={() => setShowHistory(!showHistory)}
          className={`pi-agent-action-btn ${showHistory ? "active" : ""}`}
          style={{ width: 28, height: 28 }}
          title="Chat History"
          aria-label="Chat History"
        >
          <HistoryIcon />
        </button>

        {/* New Chat */}
        <button
          onClick={() => { onNewChat(); setShowHistory(false); }}
          className="pi-agent-action-btn"
          style={{ width: 28, height: 28 }}
          title="New Chat"
          aria-label="New Chat"
        >
          <NewChatIcon />
        </button>
      </div>

      {/* Session History Panel */}
      {showHistory && (
        <div className="pi-agent-history-panel">
          <div className="pi-agent-history-header">
            <span>Chat History</span>
            <span className="pi-agent-history-count">{sessions.length}</span>
          </div>

          {sessions.length === 0 ? (
            <div className="pi-agent-history-empty">
              No previous chats
            </div>
          ) : (
            <div className="pi-agent-history-list">
              {sessions.map((session) => (
                <div
                  key={session.id}
                  className={`pi-agent-history-item ${
                    session.id === currentSessionId ? "active" : ""
                  }`}
                  onClick={() => handleLoadSession(session.id)}
                >
                  <div className="pi-agent-history-item-content">
                    <span className="pi-agent-history-title">
                      {session.title}
                    </span>
                    <span className="pi-agent-history-meta">
                      {formatTime(session.updatedAt)} · {session.messageCount} msg
                    </span>
                  </div>
                  <button
                    className="pi-agent-history-delete"
                    onClick={(e) => handleDeleteSession(e, session.id)}
                    title="Delete session"
                    aria-label="Delete session"
                  >
                    <TrashIcon />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
