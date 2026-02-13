import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PiAgentSettings } from "@/types";
import type { SessionSummary } from "@/services/SessionStore";
import { PROVIDER_MODELS } from "@/constants";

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

const SearchIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </svg>
);

const PencilSmallIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    <path d="m15 5 4 4" />
  </svg>
);

// ─── Component ────────────────────────────────────────────────────────────

interface ChatControlsProps {
  settings: PiAgentSettings;
  onNewChat: () => void;
  onExportChat: () => void;
  onLoadSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onRenameSession: (sessionId: string, newTitle: string) => void;
  onModelChange?: (modelId: string) => void;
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
  onRenameSession,
  onModelChange,
  sessions,
  currentSessionId,
  hasMessages,
}) => {
  const [showHistory, setShowHistory] = useState(false);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const modelPickerRef = useRef<HTMLDivElement>(null);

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

  // Close model picker when clicking outside
  useEffect(() => {
    if (!showModelPicker) return;
    const handler = (e: MouseEvent) => {
      if (modelPickerRef.current && !modelPickerRef.current.contains(e.target as Node)) {
        setShowModelPicker(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showModelPicker]);

  const availableModels = useMemo(() => {
    return PROVIDER_MODELS[settings.provider] || [];
  }, [settings.provider]);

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

  const handleStartRename = useCallback(
    (e: React.MouseEvent, session: SessionSummary) => {
      e.stopPropagation();
      setEditingSessionId(session.id);
      setEditTitle(session.title);
      setTimeout(() => editInputRef.current?.focus(), 50);
    },
    []
  );

  const handleSubmitRename = useCallback(() => {
    if (editingSessionId && editTitle.trim()) {
      onRenameSession(editingSessionId, editTitle.trim());
    }
    setEditingSessionId(null);
  }, [editingSessionId, editTitle, onRenameSession]);

  const handleCancelRename = useCallback(() => {
    setEditingSessionId(null);
  }, []);

  // Filter sessions by search query
  const filteredSessions = useMemo(() => {
    if (!searchQuery.trim()) return sessions;
    const q = searchQuery.toLowerCase();
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, searchQuery]);

  // Focus search input when panel opens
  useEffect(() => {
    if (showHistory) {
      setTimeout(() => searchInputRef.current?.focus(), 100);
    } else {
      setSearchQuery("");
      setEditingSessionId(null);
    }
  }, [showHistory]);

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
      {/* Left: Model selector */}
      <div className="pi-agent-model-selector-wrap" ref={modelPickerRef}>
        <button
          className="pi-agent-model-label"
          title={`${providerLabel()} / ${settings.modelId} — Click to switch`}
          onClick={() => onModelChange && setShowModelPicker(!showModelPicker)}
        >
          <span className={`provider-dot ${isConnected ? "connected" : "disconnected"}`} />
          <span>{settings.modelId || "No model"}</span>
          {onModelChange && (
            <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
              style={{ marginLeft: 2, opacity: 0.5 }}>
              <path d="m6 9 6 6 6-6" />
            </svg>
          )}
        </button>

        {showModelPicker && availableModels.length > 0 && (
          <div className="pi-agent-model-picker">
            {availableModels.map((model) => (
              <button
                key={model.id}
                className={`pi-agent-model-option ${model.id === settings.modelId ? "active" : ""}`}
                onClick={() => {
                  if (onModelChange) onModelChange(model.id);
                  setShowModelPicker(false);
                }}
              >
                <span className="pi-agent-model-option-name">{model.name}</span>
                {model.id === settings.modelId && (
                  <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24"
                    fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        )}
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

          {/* Search bar */}
          {sessions.length > 0 && (
            <div className="pi-agent-history-search">
              <SearchIcon size={12} />
              <input
                ref={searchInputRef}
                type="text"
                className="pi-agent-history-search-input"
                placeholder="Search chats..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          )}

          {sessions.length === 0 ? (
            <div className="pi-agent-history-empty">
              No previous chats
            </div>
          ) : filteredSessions.length === 0 ? (
            <div className="pi-agent-history-empty">
              No chats matching "{searchQuery}"
            </div>
          ) : (
            <div className="pi-agent-history-list">
              {filteredSessions.map((session) => (
                <div
                  key={session.id}
                  className={`pi-agent-history-item ${
                    session.id === currentSessionId ? "active" : ""
                  }`}
                  onClick={() => editingSessionId !== session.id && handleLoadSession(session.id)}
                >
                  <div className="pi-agent-history-item-content">
                    {editingSessionId === session.id ? (
                      <input
                        ref={editInputRef}
                        type="text"
                        className="pi-agent-history-rename-input"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleSubmitRename();
                          if (e.key === "Escape") handleCancelRename();
                        }}
                        onBlur={handleSubmitRename}
                        onClick={(e) => e.stopPropagation()}
                      />
                    ) : (
                      <span className="pi-agent-history-title">
                        {session.title}
                      </span>
                    )}
                    <span className="pi-agent-history-meta">
                      {formatTime(session.updatedAt)} · {session.messageCount} msg
                    </span>
                  </div>
                  <div className="pi-agent-history-actions">
                    {editingSessionId !== session.id && (
                      <button
                        className="pi-agent-history-action-btn"
                        onClick={(e) => handleStartRename(e, session)}
                        title="Rename session"
                        aria-label="Rename session"
                      >
                        <PencilSmallIcon />
                      </button>
                    )}
                    <button
                      className="pi-agent-history-delete"
                      onClick={(e) => handleDeleteSession(e, session.id)}
                      title="Delete session"
                      aria-label="Delete session"
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
