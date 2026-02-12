import * as React from "react";
import { useEffect, useRef } from "react";
import { App, MarkdownRenderer, Component } from "obsidian";
import { AI_SENDER, USER_SENDER } from "@/constants";
import type { ChatMessage } from "@/types";

interface ChatMessagesProps {
  messages: ChatMessage[];
  currentStreamingText: string;
  isLoading: boolean;
  app: App;
}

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
      MarkdownRenderer.renderMarkdown(
        content,
        contentRef.current,
        "",
        componentRef.current
      );
    } else {
      // Plain text for user messages
      contentRef.current.textContent = content;
    }

    return () => {
      if (componentRef.current) {
        componentRef.current.unload();
        componentRef.current = null;
      }
    };
  }, [content, sender, isError]);

  return <div ref={contentRef} className="pi-agent-message-content" />;
};

export const ChatMessages: React.FC<ChatMessagesProps> = ({
  messages,
  currentStreamingText,
  isLoading,
  app,
}) => {
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, currentStreamingText]);

  return (
    <div className="pi-agent-messages">
      {messages.length === 0 && !isLoading && (
        <div className="tw-flex tw-flex-col tw-items-center tw-justify-center tw-h-full tw-text-muted">
          <div className="tw-text-ui-larger tw-mb-2">🤖</div>
          <div className="tw-text-ui-small">Start a conversation with Pi Agent</div>
          <div className="tw-text-smallest tw-mt-1">
            I can read, write, and edit files in your vault
          </div>
        </div>
      )}

      {messages.map((message) => (
        <div
          key={message.id}
          className={`pi-agent-message ${
            message.sender === USER_SENDER
              ? "pi-agent-message-user"
              : "pi-agent-message-assistant"
          } ${message.isErrorMessage ? "tw-border tw-border-border tw-text-error" : ""}`}
        >
          <div className="tw-flex tw-items-center tw-gap-1 tw-mb-1">
            <span className="tw-text-smallest tw-text-faint">
              {message.sender === USER_SENDER ? "You" : "Pi Agent"}
            </span>
          </div>
          <MessageContent
            content={message.content}
            sender={message.sender}
            app={app}
            isError={message.isErrorMessage}
          />
        </div>
      ))}

      {/* Streaming message */}
      {isLoading && currentStreamingText && (
        <div className="pi-agent-message pi-agent-message-assistant">
          <div className="tw-flex tw-items-center tw-gap-1 tw-mb-1">
            <span className="tw-text-smallest tw-text-faint">Pi Agent</span>
            <span className="pi-agent-spinner tw-ml-1" />
          </div>
          <MessageContent
            content={currentStreamingText}
            sender={AI_SENDER}
            app={app}
          />
        </div>
      )}

      {/* Loading indicator (no text yet) */}
      {isLoading && !currentStreamingText && (
        <div className="pi-agent-message pi-agent-message-assistant">
          <div className="tw-flex tw-items-center tw-gap-2">
            <span className="pi-agent-spinner" />
            <span className="tw-text-smallest tw-text-muted">Thinking...</span>
          </div>
        </div>
      )}

      <div ref={messagesEndRef} />
    </div>
  );
};
