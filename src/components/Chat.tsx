import * as React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { App } from "obsidian";
import type PiAgentPlugin from "@/main";
import { AI_SENDER, USER_SENDER } from "@/constants";
import type { ChatMessage } from "@/types";
import { ChatInput } from "@/components/ChatInput";
import { ChatMessages } from "@/components/ChatMessages";
import { ChatControls } from "@/components/ChatControls";
import { LLMService } from "@/services/LLMService";

interface ChatProps {
  plugin: PiAgentPlugin;
  app: App;
}

export const Chat: React.FC<ChatProps> = ({ plugin, app }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [currentStreamingText, setCurrentStreamingText] = useState("");
  const abortControllerRef = useRef<AbortController | null>(null);
  const llmServiceRef = useRef<LLMService | null>(null);

  // Initialize LLM service
  useEffect(() => {
    llmServiceRef.current = new LLMService(
      plugin.settings,
      // Callback to persist refreshed Antigravity tokens
      async (updatedCredentials) => {
        plugin.settings.antigravityCredentials = updatedCredentials;
        await plugin.saveSettings();
      }
    );
    return () => {
      llmServiceRef.current = null;
    };
  }, [
    plugin.settings.provider,
    plugin.settings.modelId,
    plugin.settings.apiKey,
    plugin.settings.antigravityCredentials,
  ]);

  const generateId = () => {
    return Date.now().toString(36) + Math.random().toString(36).substr(2);
  };

  const handleSendMessage = useCallback(
    async (content: string) => {
      if (!content.trim() || isLoading) return;

      const llmService = llmServiceRef.current;
      if (!llmService) return;

      // Add user message
      const userMessage: ChatMessage = {
        id: generateId(),
        sender: USER_SENDER,
        content: content.trim(),
        timestamp: Date.now(),
      };

      setMessages((prev) => [...prev, userMessage]);
      setIsLoading(true);
      setCurrentStreamingText("");

      // Create abort controller
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      try {
        // Get vault path as cwd
        const vaultPath = (app.vault.adapter as any).basePath || "";

        // Build messages for LLM
        const allMessages = [...messages, userMessage];
        const llmMessages = allMessages.map((msg) => ({
          role:
            msg.sender === USER_SENDER
              ? ("user" as const)
              : ("assistant" as const),
          content: msg.content,
        }));

        // Stream response
        let fullResponse = "";

        await llmService.streamChat(
          llmMessages,
          vaultPath,
          (chunk: string) => {
            if (abortController.signal.aborted) return;
            fullResponse += chunk;
            setCurrentStreamingText(fullResponse);
          },
          abortController.signal
        );

        // Add final AI message
        if (!abortController.signal.aborted && fullResponse) {
          const aiMessage: ChatMessage = {
            id: generateId(),
            sender: AI_SENDER,
            content: fullResponse,
            timestamp: Date.now(),
          };
          setMessages((prev) => [...prev, aiMessage]);
        }
      } catch (error: any) {
        if (error.name !== "AbortError" && !abortController.signal.aborted) {
          const errorMessage: ChatMessage = {
            id: generateId(),
            sender: AI_SENDER,
            content: `Error: ${error.message || "Failed to get response"}`,
            timestamp: Date.now(),
            isErrorMessage: true,
          };
          setMessages((prev) => [...prev, errorMessage]);
        }
      } finally {
        setIsLoading(false);
        setCurrentStreamingText("");
        abortControllerRef.current = null;
      }
    },
    [messages, isLoading, app]
  );

  const handleStopGeneration = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  }, []);

  const handleNewChat = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setMessages([]);
    setCurrentStreamingText("");
    setIsLoading(false);
  }, []);

  const handleDeleteMessage = useCallback((id: string) => {
    setMessages((prev) => prev.filter((msg) => msg.id !== id));
  }, []);

  return (
    <div className="pi-agent-chat">
      <ChatControls settings={plugin.settings} onNewChat={handleNewChat} />
      <ChatMessages
        messages={messages}
        currentStreamingText={currentStreamingText}
        isLoading={isLoading}
        app={app}
        onDeleteMessage={handleDeleteMessage}
      />
      <ChatInput
        onSend={handleSendMessage}
        onStop={handleStopGeneration}
        isLoading={isLoading}
        settings={plugin.settings}
      />
    </div>
  );
};
