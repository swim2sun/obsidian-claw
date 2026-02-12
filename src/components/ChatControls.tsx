import * as React from "react";
import type { PiAgentSettings } from "@/types";

interface ChatControlsProps {
  settings: PiAgentSettings;
  onNewChat: () => void;
}

export const ChatControls: React.FC<ChatControlsProps> = ({ settings, onNewChat }) => {
  return (
    <div className="tw-flex tw-items-center tw-justify-between tw-px-2 tw-py-1 tw-border-b tw-border-border">
      {/* Left: model info */}
      <div className="tw-flex tw-items-center tw-gap-2">
        <span className="tw-text-smallest tw-text-muted" title={`${settings.provider}/${settings.modelId}`}>
          🤖 {settings.modelId || "No model selected"}
          {settings.provider === "antigravity" && !settings.antigravityCredentials && (
            <span className="tw-text-error tw-ml-1" title="Not logged in — go to Settings to authenticate">
              (not logged in)
            </span>
          )}
        </span>
      </div>

      {/* Right: actions */}
      <div className="tw-flex tw-items-center tw-gap-1">
        <button
          onClick={onNewChat}
          className="tw-p-1 tw-rounded tw-cursor-pointer hover:tw-bg-modifier-hover"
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
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>
    </div>
  );
};
