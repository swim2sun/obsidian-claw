import * as React from "react";
import { useCallback, useRef, useState } from "react";

interface ChatInputProps {
  onSend: (message: string) => void;
  onStop: () => void;
  isLoading: boolean;
}

export const ChatInput: React.FC<ChatInputProps> = ({ onSend, onStop, isLoading }) => {
  const [input, setInput] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSend = useCallback(() => {
    if (input.trim() && !isLoading) {
      onSend(input);
      setInput("");
      // Reset textarea height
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

  const handleInput = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    // Auto-resize textarea
    const textarea = e.target;
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 200) + "px";
  }, []);

  return (
    <div className="pi-agent-input">
      <div className="tw-flex tw-gap-2 tw-items-end">
        <textarea
          ref={textareaRef}
          value={input}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          placeholder="Ask Pi Agent anything..."
          className="tw-flex-1 tw-resize-none tw-bg-modifier-form-field tw-text-normal tw-rounded-md tw-p-2 tw-border tw-border-border focus:tw-border-border-focus focus:tw-outline-none tw-text-small"
          rows={1}
          disabled={isLoading}
          style={{ minHeight: "38px", maxHeight: "200px", fontSize: "var(--font-ui-small)" }}
        />
        {isLoading ? (
          <button
            onClick={onStop}
            className="tw-bg-interactive-accent tw-text-on-accent tw-rounded-md tw-px-3 tw-py-2 tw-cursor-pointer hover:tw-bg-interactive-accent-hover tw-flex-shrink-0"
            title="Stop generation"
          >
            ⏹
          </button>
        ) : (
          <button
            onClick={handleSend}
            disabled={!input.trim()}
            className="tw-bg-interactive-accent tw-text-on-accent tw-rounded-md tw-px-3 tw-py-2 tw-cursor-pointer hover:tw-bg-interactive-accent-hover disabled:tw-opacity-50 disabled:tw-cursor-default tw-flex-shrink-0"
            title="Send message"
          >
            ↑
          </button>
        )}
      </div>
      <div className="tw-text-faint tw-mt-1 tw-text-center" style={{ fontSize: "var(--font-smallest)" }}>
        Press Enter to send • Shift+Enter for new line
      </div>
    </div>
  );
};
