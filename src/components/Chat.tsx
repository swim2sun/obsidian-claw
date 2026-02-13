/**
 * Chat — main chat component.
 *
 * Phase 2: Uses AgentService for the agent loop with tool calling support.
 * The agent conversation (including tool calls/results) is maintained internally,
 * while the UI-facing ChatMessage[] is derived from it.
 */

import * as React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { App } from "obsidian";
import type PiAgentPlugin from "@/main";
import { AI_SENDER, USER_SENDER } from "@/constants";
import type { ChatMessage, ToolCallInfo } from "@/types";
import type { Skill } from "@/skills/types";
import { ChatInput } from "@/components/ChatInput";
import { ChatMessages } from "@/components/ChatMessages";
import { ChatControls } from "@/components/ChatControls";
import { AgentService } from "@/services/AgentService";
import type {
  AgentConversationMessage,
  AgentEvent,
} from "@/services/agentTypes";

interface ChatProps {
  plugin: PiAgentPlugin;
  app: App;
}

export const Chat: React.FC<ChatProps> = ({ plugin, app }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [currentStreamingText, setCurrentStreamingText] = useState("");
  const [currentToolCalls, setCurrentToolCalls] = useState<ToolCallInfo[]>([]);
  const [skills, setSkills] = useState<Skill[]>(() => {
    console.log(`[Pi Agent Chat] Initial skills from plugin: ${plugin.skills.length}`, plugin.skills.map(s => s.name));
    return plugin.skills;
  });

  // Listen for skills changes (hot reload, settings toggle, etc.)
  useEffect(() => {
    const handler = (_skills: Skill[]) => {
      console.log(`[Pi Agent Chat] Skills updated via event: ${_skills.length}`, _skills.map((s: Skill) => s.name));
      setSkills([..._skills]);
    };
    // Use workspace events for cross-component communication
    // Cast needed because Obsidian types don't know our custom event
    const ref = (app.workspace as any).on("pi-agent:skills-updated", handler);
    return () => {
      app.workspace.offref(ref);
    };
  }, [app]);

  // Agent conversation history (internal, includes tool results)
  const conversationRef = useRef<AgentConversationMessage[]>([]);
  const agentRef = useRef<AgentService | null>(null);
  // Track agent errors during the loop
  const agentErrorRef = useRef<string | null>(null);

  // Generate unique ID
  const generateId = () =>
    Date.now().toString(36) + Math.random().toString(36).substr(2);

  // ─── Agent Event Handler ────────────────────────────────────────────

  const handleAgentEvent = useCallback((event: AgentEvent) => {
    switch (event.type) {
      case "agent_start":
        agentErrorRef.current = null;
        break;

      case "text_chunk":
        setCurrentStreamingText((prev) => prev + event.text);
        break;

      case "text_done":
        break;

      case "tool_call_start":
        setCurrentToolCalls((prev) => [
          ...prev,
          {
            id: event.toolCall.id,
            toolName: event.toolCall.name,
            displayName: getToolDisplayName(event.toolCall.name),
            args: event.toolCall.args,
            isExecuting: true,
          },
        ]);
        break;

      case "tool_output_update":
        setCurrentToolCalls((prev) =>
          prev.map((tc) =>
            tc.id === event.toolCallId
              ? { ...tc, result: event.partialOutput }
              : tc
          )
        );
        break;

      case "tool_call_end":
        setCurrentToolCalls((prev) =>
          prev.map((tc) =>
            tc.id === event.toolCallId
              ? {
                  ...tc,
                  result: event.result,
                  isExecuting: false,
                  error: event.isError ? event.result : undefined,
                }
              : tc
          )
        );
        break;

      case "turn_complete":
        break;

      case "agent_done":
        break;

      case "agent_error":
        // Store the error so handleSendMessage can display it
        agentErrorRef.current = event.error;
        console.error("[Chat] Agent error:", event.error);
        break;
    }
  }, []);

  // ─── Send Message ───────────────────────────────────────────────────

  const handleSendMessage = useCallback(
    async (content: string) => {
      if (!content.trim() || isLoading) return;

      // Add user message to UI
      const userMessage: ChatMessage = {
        id: generateId(),
        sender: USER_SENDER,
        content: content.trim(),
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, userMessage]);
      setIsLoading(true);
      setCurrentStreamingText("");
      setCurrentToolCalls([]);
      agentErrorRef.current = null;

      // Create agent service for this interaction
      const agent = new AgentService(
        plugin.settings,
        app,
        handleAgentEvent,
        skills,
        async (updatedCredentials) => {
          plugin.settings.antigravityCredentials = updatedCredentials;
          await plugin.saveSettings();
        }
      );
      agentRef.current = agent;

      try {
        // Run agent loop
        const updatedConversation = await agent.sendMessage(
          content.trim(),
          conversationRef.current
        );

        // Update conversation ref
        conversationRef.current = updatedConversation;

        // Build the final assistant message for UI
        // Find messages after the last user message in this run
        const lastUserIdx = findLastUserMessageIndex(updatedConversation);
        const newMessages = lastUserIdx >= 0
          ? updatedConversation.slice(lastUserIdx + 1)
          : [];

        // Collect all text and tool calls from assistant messages in this run
        let finalText = "";
        const allToolCalls: ToolCallInfo[] = [];

        for (const msg of newMessages) {
          if (msg.role === "assistant") {
            if (msg.content) {
              finalText = msg.content; // Keep last assistant text
            }
            if (msg.toolCalls) {
              for (const tc of msg.toolCalls) {
                // Find the corresponding tool result
                const resultMsg = newMessages.find(
                  (m) =>
                    m.role === "tool_result" && m.toolCallId === tc.id
                );
                allToolCalls.push({
                  id: tc.id,
                  toolName: tc.name,
                  displayName: getToolDisplayName(tc.name),
                  args: tc.args,
                  result: resultMsg?.role === "tool_result" ? resultMsg.content : undefined,
                  isExecuting: false,
                  error:
                    resultMsg?.role === "tool_result" && resultMsg.isError
                      ? resultMsg.content
                      : undefined,
                });
              }
            }
          }
        }

        // If there was an agent error and no text, show the error
        if (!finalText && agentErrorRef.current) {
          finalText = `⚠️ ${agentErrorRef.current}`;
        }

        // Add assistant message to UI
        if (finalText || allToolCalls.length > 0) {
          const aiMessage: ChatMessage = {
            id: generateId(),
            sender: AI_SENDER,
            content: finalText,
            timestamp: Date.now(),
            toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
            isErrorMessage: !!agentErrorRef.current && !finalText.startsWith("⚠️") ? false : !!agentErrorRef.current,
          };
          setMessages((prev) => [...prev, aiMessage]);
        }
      } catch (error: any) {
        if (error.name !== "AbortError") {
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
        setCurrentToolCalls([]);
        agentRef.current = null;
      }
    },
    [messages, isLoading, app, plugin, skills, handleAgentEvent]
  );

  // ─── Stop / New Chat / Delete ───────────────────────────────────────

  const handleStopGeneration = useCallback(() => {
    agentRef.current?.abort();
  }, []);

  const handleNewChat = useCallback(() => {
    agentRef.current?.abort();
    setMessages([]);
    setCurrentStreamingText("");
    setCurrentToolCalls([]);
    setIsLoading(false);
    conversationRef.current = [];
  }, []);

  const handleDeleteMessage = useCallback((id: string) => {
    setMessages((prev) => prev.filter((msg) => msg.id !== id));
  }, []);

  // ─── Render ─────────────────────────────────────────────────────────

  const streamingToolCalls =
    currentToolCalls.length > 0 ? currentToolCalls : undefined;

  return (
    <div className="pi-agent-chat">
      <ChatControls settings={plugin.settings} onNewChat={handleNewChat} />
      <ChatMessages
        messages={messages}
        currentStreamingText={currentStreamingText}
        currentStreamingToolCalls={streamingToolCalls}
        isLoading={isLoading}
        app={app}
        onDeleteMessage={handleDeleteMessage}
      />
      <ChatInput
        onSend={handleSendMessage}
        onStop={handleStopGeneration}
        isLoading={isLoading}
        settings={plugin.settings}
        app={app}
        skills={skills}
      />
    </div>
  );
};

// ─── Helpers ────────────────────────────────────────────────────────────

function getToolDisplayName(toolName: string): string {
  switch (toolName) {
    case "read":
      return "Read File";
    case "write":
      return "Write File";
    case "edit":
      return "Edit File";
    case "bash":
      return "Bash";
    default:
      return toolName;
  }
}

/**
 * Find the index of the last "user" message in the conversation.
 */
function findLastUserMessageIndex(conversation: AgentConversationMessage[]): number {
  for (let i = conversation.length - 1; i >= 0; i--) {
    if (conversation[i].role === "user") return i;
  }
  return -1;
}
