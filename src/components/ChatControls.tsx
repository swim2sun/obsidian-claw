import * as React from "react";
import type { PiAgentSettings } from "@/types";

interface ChatControlsProps {
  settings: PiAgentSettings;
  onNewChat: () => void;
}

export const ChatControls: React.FC<ChatControlsProps> = ({
  settings,
  onNewChat,
}) => {
  const isAntigravity = settings.provider === "antigravity";
  const isConnected =
    !isAntigravity || !!settings.antigravityCredentials;

  const providerLabel = (): string => {
    switch (settings.provider) {
      case "antigravity":
        return "Antigravity";
      case "anthropic":
        return "Anthropic";
      case "openai":
        return "OpenAI";
      default:
        return settings.provider;
    }
  };

  return (
    <div className="pi-agent-controls">
      {/* Left: Model info with connection status */}
      <div
        className="pi-agent-model-label"
        title={`${providerLabel()} / ${settings.modelId}`}
      >
        <span
          className={`provider-dot ${isConnected ? "connected" : "disconnected"}`}
        />
        <span>{settings.modelId || "No model"}</span>
      </div>

      {/* Right: action buttons */}
      <div className="tw-flex tw-items-center tw-gap-1">
        {/* New Chat */}
        <button
          onClick={onNewChat}
          className="pi-agent-action-btn"
          style={{ width: 28, height: 28 }}
          title="New Chat"
          aria-label="New Chat"
        >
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
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            <line x1="12" y1="8" x2="12" y2="14" />
            <line x1="9" y1="11" x2="15" y2="11" />
          </svg>
        </button>
      </div>
    </div>
  );
};
