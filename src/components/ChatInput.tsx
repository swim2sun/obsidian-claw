import * as React from "react";
import { useCallback, useRef, useState } from "react";
import type { PiAgentSettings } from "@/types";

// ─── Icons ────────────────────────────────────────────────────────────────

const SendIcon: React.FC = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m5 12 7-7 7 7" />
    <path d="M12 19V5" />
  </svg>
);

const StopIcon: React.FC = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
  >
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </svg>
);

// ─── Component ────────────────────────────────────────────────────────────

interface ChatInputProps {
  onSend: (message: string) => void;
  onStop: () => void;
  isLoading: boolean;
  settings: PiAgentSettings;
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onSend,
  onStop,
  isLoading,
  settings,
}) => {
  const [input, setInput] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSend = useCallback(() => {
    if (input.trim() && !isLoading) {
      onSend(input);
      setInput("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    }
  }, [input, isLoading, onSend]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  const handleInput = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setInput(e.target.value);
      const textarea = e.target;
      textarea.style.height = "auto";
      textarea.style.height = Math.min(textarea.scrollHeight, 200) + "px";
    },
    []
  );

  const statusText = (): string => {
    if (
      settings.provider === "antigravity" &&
      settings.antigravityCredentials?.email
    ) {
      return `${settings.antigravityCredentials.email} · ${settings.modelId}`;
    }
    return "Enter ↵ send · Shift+Enter newline";
  };

  return (
    <div className="pi-agent-input">
      {/* Input container with border */}
      <div className="pi-agent-input-container">
        <textarea
          ref={textareaRef}
          value={input}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          placeholder="Ask Pi Agent anything..."
          className="pi-agent-textarea"
          rows={1}
          disabled={isLoading}
        />

        {/* Bottom bar: status + send button */}
        <div className="pi-agent-input-footer">
          <span className="pi-agent-input-status">{statusText()}</span>

          {isLoading ? (
            <button
              onClick={onStop}
              className="pi-agent-send-btn stop"
              title="Stop generation"
              aria-label="Stop generation"
            >
              <StopIcon />
            </button>
          ) : (
            <button
              onClick={handleSend}
              disabled={!input.trim()}
              className="pi-agent-send-btn"
              title="Send message (Enter)"
              aria-label="Send message"
            >
              <SendIcon />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
