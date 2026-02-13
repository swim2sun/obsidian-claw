import * as React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import type { PiAgentSettings } from "@/types";
import type { Skill } from "@/skills/types";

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
  skills?: Skill[];
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onSend,
  onStop,
  isLoading,
  settings,
  skills = [],
}) => {
  const [input, setInput] = useState("");
  const [showSkillHints, setShowSkillHints] = useState(false);
  const [selectedHintIndex, setSelectedHintIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Filter skills that match current input (trigger from "/" onwards)
  const skillHints = useMemo(() => {
    if (!input.startsWith("/") || skills.length === 0) return [];
    // Don't show hints if there's already a space (user is typing args)
    if (input.includes(" ")) return [];
    // Match the full command pattern "/skill:name" against typed input
    const typed = input.toLowerCase();
    return skills.filter((s) => {
      const command = `/skill:${s.name}`;
      return command.toLowerCase().startsWith(typed);
    });
  }, [input, skills]);

  // Show/hide hints based on input
  React.useEffect(() => {
    setShowSkillHints(skillHints.length > 0);
    setSelectedHintIndex(0);
  }, [skillHints]);

  const handleSend = useCallback(() => {
    if (input.trim() && !isLoading) {
      onSend(input);
      setInput("");
      setShowSkillHints(false);
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    }
  }, [input, isLoading, onSend]);

  const selectSkillHint = useCallback(
    (skill: Skill) => {
      setInput(`/skill:${skill.name} `);
      setShowSkillHints(false);
      textareaRef.current?.focus();
    },
    []
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Handle hint navigation
      if (showSkillHints && skillHints.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedHintIndex((prev) =>
            prev < skillHints.length - 1 ? prev + 1 : 0
          );
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedHintIndex((prev) =>
            prev > 0 ? prev - 1 : skillHints.length - 1
          );
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          selectSkillHint(skillHints[selectedHintIndex]);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setShowSkillHints(false);
          return;
        }
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend, showSkillHints, skillHints, selectedHintIndex, selectSkillHint]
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
      {/* Skill autocomplete hints */}
      {showSkillHints && (
        <div className="pi-agent-skill-hints">
          {skillHints.map((skill, index) => (
            <div
              key={skill.name}
              className={`pi-agent-skill-hint ${
                index === selectedHintIndex ? "selected" : ""
              }`}
              onClick={() => selectSkillHint(skill)}
              onMouseEnter={() => setSelectedHintIndex(index)}
            >
              <span className="pi-agent-skill-hint-name">
                /skill:{skill.name}
              </span>
              <span className="pi-agent-skill-hint-desc">
                {skill.description}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Input container with border */}
      <div className="pi-agent-input-container">
        <textarea
          ref={textareaRef}
          value={input}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          placeholder={
            skills.length > 0
              ? "Ask anything... (type /skill: for skills)"
              : "Ask Pi Agent anything..."
          }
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
