/**
 * Chat — main chat component.
 *
 * Phase 4: Session persistence + multi-session support.
 * Sessions auto-save after each agent interaction.
 */

import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Notice } from "obsidian";
import type ClawPlugin from "@/main";
import { AI_SENDER, USER_SENDER } from "@/constants";
import type { ChatMessage, ToolCallInfo } from "@/types";
import type { Skill } from "@/skills/types";
import { ChatInput, type ImageAttachment } from "@/components/ChatInput";
import { ChatMessages } from "@/components/ChatMessages";
import { ChatControls } from "@/components/ChatControls";
import { AgentService, type AgentResult } from "@/services/AgentService";
import { SessionStore, type ChatSession, type SessionSummary } from "@/services/SessionStore";
import {
  estimateConversationTokens,
  getContextWindow,
} from "@/services/CompactionService";
import type {
  AgentConversationMessage,
  AgentEvent,
} from "@/services/agentTypes";

interface ChatProps {
  plugin: ClawPlugin;
  app: App;
}

export const Chat: React.FC<ChatProps> = ({ plugin, app }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [currentStreamingText, setCurrentStreamingText] = useState("");
  const [currentToolCalls, setCurrentToolCalls] = useState<ToolCallInfo[]>([]);
  const [skills, setSkills] = useState<Skill[]>(() => plugin.skills);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | undefined>();

  // Session store (created once)
  const sessionStore = useMemo(() => new SessionStore(app), [app]);

  // Agent conversation history (internal, includes tool results)
  const conversationRef = useRef<AgentConversationMessage[]>([]);
  const compactionSummaryRef = useRef<string | undefined>();
  const agentRef = useRef<AgentService | null>(null);
  const agentErrorRef = useRef<string | null>(null);

  // ─── Session Management ──────────────────────────────────────────────

  // Load session list and restore last session on mount
  useEffect(() => {
    const allSessions = sessionStore.listSessions();
    setSessions(allSessions);

    // Restore the most recent session if it exists
    if (allSessions.length > 0) {
      const latest = allSessions[0];
      const session = sessionStore.loadSession(latest.id);
      if (session && session.messages.length > 0) {
        setMessages(session.messages);
        conversationRef.current = session.conversation;
        compactionSummaryRef.current = session.compactionSummary;
        setCurrentSessionId(session.id);
      }
    }
  }, [sessionStore]);

  // Save current session (called after each interaction)
  const saveCurrentSession = useCallback(
    (msgs: ChatMessage[], conv: AgentConversationMessage[]) => {
      if (msgs.length === 0) return;

      if (currentSessionId) {
        // Update existing session
        const session = sessionStore.loadSession(currentSessionId);
        if (session) {
          session.messages = msgs;
          session.conversation = conv;
          session.compactionSummary = compactionSummaryRef.current;
          sessionStore.saveSession(session);
          setSessions(sessionStore.listSessions());
          return;
        }
      }

      // Create new session
      const newSession = sessionStore.createSession(msgs, conv);
      newSession.compactionSummary = compactionSummaryRef.current;
      sessionStore.saveSession(newSession);
      setCurrentSessionId(newSession.id);
      setSessions(sessionStore.listSessions());
    },
    [currentSessionId, sessionStore]
  );

  // Refresh session list
  const refreshSessions = useCallback(() => {
    setSessions(sessionStore.listSessions());
  }, [sessionStore]);

  // ─── Skills Sync ───────────────────────────────────────────────────────

  useEffect(() => {
    const handler = (_skills: Skill[]) => {
      setSkills([..._skills]);
    };
    const ref = (app.workspace as any).on("claw:skills-updated", handler);
    return () => { app.workspace.offref(ref); };
  }, [app]);

  // ─── Helpers ───────────────────────────────────────────────────────────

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
            tc.id === event.toolCallId ? { ...tc, result: event.partialOutput } : tc
          )
        );
        break;
      case "tool_call_end":
        setCurrentToolCalls((prev) =>
          prev.map((tc) =>
            tc.id === event.toolCallId
              ? { ...tc, result: event.result, isExecuting: false, error: event.isError ? event.result : undefined }
              : tc
          )
        );
        break;
      case "turn_complete":
        break;
      case "agent_done":
        break;
      case "agent_error":
        agentErrorRef.current = event.error;
        console.error("[Chat] Agent error:", event.error);
        break;
      case "compaction_start":
        console.log(`[Chat] Compaction starting (${event.tokensBefore} tokens)`);
        break;
      case "compaction_done":
        console.log(`[Chat] Compaction done: ${event.tokensBefore} → ${event.tokensAfter} tokens`);
        break;
    }
  }, []);

  // ─── Send Message ───────────────────────────────────────────────────

  const handleSendMessage = useCallback(
    async (content: string, images?: ImageAttachment[]) => {
      if ((!content.trim() && (!images || images.length === 0)) || isLoading) return;

      const userMessage: ChatMessage = {
        id: generateId(),
        sender: USER_SENDER,
        content: content.trim(),
        timestamp: Date.now(),
        images: images?.map((img) => ({ data: img.data, mimeType: img.mimeType })),
      };

      const updatedMessages = [...messages, userMessage];
      setMessages(updatedMessages);
      setIsLoading(true);
      setCurrentStreamingText("");
      setCurrentToolCalls([]);
      agentErrorRef.current = null;

      const agent = new AgentService(
        plugin.settings,
        app,
        handleAgentEvent,
        skills,
        async (updatedCredentials) => {
          plugin.settings.antigravityCredentials = updatedCredentials;
          await plugin.saveSettings();
        },
        compactionSummaryRef.current,
        plugin.db,
        plugin.triggerService,
        () => plugin.settings.disabledSkills || [],
        async (name: string, enabled: boolean) => {
          if (enabled) {
            plugin.settings.disabledSkills = (plugin.settings.disabledSkills || []).filter((n) => n !== name);
          } else {
            if (!(plugin.settings.disabledSkills || []).includes(name)) {
              plugin.settings.disabledSkills = [...(plugin.settings.disabledSkills || []), name];
            }
          }
          await plugin.saveSettings();
          plugin.reloadSkills();
        }
      );
      agentRef.current = agent;

      try {
        const result = await agent.sendMessage(
          content.trim(),
          conversationRef.current,
          images?.map((img) => ({ data: img.data, mimeType: img.mimeType }))
        );
        conversationRef.current = result.conversation;
        if (result.compactionSummary !== undefined) {
          compactionSummaryRef.current = result.compactionSummary;
        }

        // Build final assistant message for UI
        const lastUserIdx = findLastUserMessageIndex(result.conversation);
        const newMsgs = lastUserIdx >= 0 ? result.conversation.slice(lastUserIdx + 1) : [];

        let finalText = "";
        const allToolCalls: ToolCallInfo[] = [];

        for (const msg of newMsgs) {
          if (msg.role === "assistant") {
            if (msg.content) finalText = msg.content;
            if (msg.toolCalls) {
              for (const tc of msg.toolCalls) {
                const resultMsg = newMsgs.find(
                  (m: AgentConversationMessage) => m.role === "tool_result" && (m as any).toolCallId === tc.id
                );
                allToolCalls.push({
                  id: tc.id,
                  toolName: tc.name,
                  displayName: getToolDisplayName(tc.name),
                  args: tc.args,
                  result: resultMsg?.role === "tool_result" ? resultMsg.content : undefined,
                  isExecuting: false,
                  error: resultMsg?.role === "tool_result" && resultMsg.isError ? resultMsg.content : undefined,
                });
              }
            }
          }
        }

        if (!finalText && agentErrorRef.current) {
          finalText = `⚠️ ${agentErrorRef.current}`;
        }

        let finalMessages = updatedMessages;
        if (finalText || allToolCalls.length > 0) {
          const aiMessage: ChatMessage = {
            id: generateId(),
            sender: AI_SENDER,
            content: finalText,
            timestamp: Date.now(),
            toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
            isErrorMessage: !!agentErrorRef.current && !finalText.startsWith("⚠️") ? false : !!agentErrorRef.current,
          };
          finalMessages = [...updatedMessages, aiMessage];
          setMessages(finalMessages);
        }

        // Auto-save session
        saveCurrentSession(finalMessages, conversationRef.current);
      } catch (error: any) {
        if (error.name !== "AbortError") {
          const errorMessage: ChatMessage = {
            id: generateId(),
            sender: AI_SENDER,
            content: `Error: ${error.message || "Failed to get response"}`,
            timestamp: Date.now(),
            isErrorMessage: true,
          };
          const finalMessages = [...updatedMessages, errorMessage];
          setMessages(finalMessages);
          saveCurrentSession(finalMessages, conversationRef.current);
        }
      } finally {
        setIsLoading(false);
        setCurrentStreamingText("");
        setCurrentToolCalls([]);
        agentRef.current = null;
      }
    },
    [messages, isLoading, app, plugin, skills, handleAgentEvent, saveCurrentSession]
  );

  // ─── Session Actions ───────────────────────────────────────────────

  const handleNewChat = useCallback(() => {
    agentRef.current?.abort();
    setMessages([]);
    setCurrentStreamingText("");
    setCurrentToolCalls([]);
    setIsLoading(false);
    conversationRef.current = [];
    compactionSummaryRef.current = undefined;
    setCurrentSessionId(undefined);
  }, []);

  const handleLoadSession = useCallback(
    (sessionId: string) => {
      if (sessionId === currentSessionId) return;

      // Save current session first if it has messages
      if (messages.length > 0) {
        saveCurrentSession(messages, conversationRef.current);
      }

      const session = sessionStore.loadSession(sessionId);
      if (session) {
        agentRef.current?.abort();
        setMessages(session.messages);
        conversationRef.current = session.conversation;
        compactionSummaryRef.current = session.compactionSummary;
        setCurrentSessionId(session.id);
        setCurrentStreamingText("");
        setCurrentToolCalls([]);
        setIsLoading(false);
      }
    },
    [currentSessionId, messages, sessionStore, saveCurrentSession]
  );

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      sessionStore.deleteSession(sessionId);
      if (sessionId === currentSessionId) {
        handleNewChat();
      }
      refreshSessions();
    },
    [sessionStore, currentSessionId, handleNewChat, refreshSessions]
  );

  const handleDeleteMessage = useCallback((id: string) => {
    setMessages((prev) => prev.filter((msg) => msg.id !== id));
  }, []);

  const handleRenameSession = useCallback(
    (sessionId: string, newTitle: string) => {
      sessionStore.renameSession(sessionId, newTitle);
      refreshSessions();
    },
    [sessionStore, refreshSessions]
  );

  // ─── Quick Model Switch ────────────────────────────────────────────

  const handleModelChange = useCallback(
    async (modelId: string) => {
      plugin.settings.modelId = modelId;
      await plugin.saveSettings();
      // Force re-render by triggering a state update
      setMessages((prev) => [...prev]);
    },
    [plugin]
  );

  // ─── Export Chat ──────────────────────────────────────────────────────

  const handleExportChat = useCallback(async () => {
    if (messages.length === 0) {
      new Notice("No messages to export.");
      return;
    }

    // Build Markdown content
    const lines: string[] = [];
    const title = SessionStore.deriveTitle(messages);
    const now = new Date();
    const dateStr = now.toISOString().split("T")[0];

    lines.push(`# ${title}`);
    lines.push("");
      lines.push(`> Exported from Claw on ${now.toLocaleString()}`);
    lines.push(`> Model: ${plugin.settings.modelId}`);
    lines.push("");
    lines.push("---");
    lines.push("");

    for (const msg of messages) {
      const time = new Date(msg.timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });

      if (msg.sender === USER_SENDER) {
        lines.push(`## You  (${time})`);
        lines.push("");
        lines.push(msg.content);
        lines.push("");
      } else {
        lines.push(`## Claw  (${time})`);
        lines.push("");

        // Tool calls
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          for (const tc of msg.toolCalls) {
            lines.push(`> **${tc.displayName}**${tc.args?.command ? ` \`${tc.args.command}\`` : tc.args?.file_path ? ` \`${tc.args.file_path}\`` : ""}`);
            if (tc.result) {
              lines.push(">");
              const trimmedResult = tc.result.length > 500
                ? tc.result.slice(0, 500) + "...(truncated)"
                : tc.result;
              lines.push(`> \`\`\`\n> ${trimmedResult.split("\n").join("\n> ")}\n> \`\`\``);
            }
            lines.push("");
          }
        }

        if (msg.content) {
          lines.push(msg.content);
          lines.push("");
        }
      }
    }

    // Create the note in vault
    const sanitizedTitle = title.replace(/[\\/:*?"<>|]/g, "-").slice(0, 80);
    let notePath = `Claw - ${sanitizedTitle} (${dateStr}).md`;

    // Avoid overwriting
    let counter = 1;
    while (app.vault.getAbstractFileByPath(notePath)) {
      notePath = `Claw - ${sanitizedTitle} (${dateStr}) ${counter}.md`;
      counter++;
    }

    try {
      await app.vault.create(notePath, lines.join("\n"));
      new Notice(`Chat exported to "${notePath}"`);
      // Open the created note
      app.workspace.openLinkText(notePath, "", false);
    } catch (error: any) {
      new Notice(`Export failed: ${error.message}`);
    }
  }, [messages, plugin.settings.modelId, app]);

  // ─── Listen for "Send Selection" from command palette ─────────────────

  const handleSendMessageRef = useRef(handleSendMessage);
  handleSendMessageRef.current = handleSendMessage;

  useEffect(() => {
    const handleSendText = (text: string) => {
      if (text && text.trim()) {
        handleSendMessageRef.current(text.trim());
      }
    };
    const handleNewChatEvent = () => {
      handleNewChat();
    };
    const handleExportEvent = () => {
      handleExportChat();
    };
    // Handle trigger results: create a new session with the result as an assistant message
    const handleTriggerResult = (data: { triggerName: string; result: string }) => {
      handleNewChat();
      // Small delay to ensure the new chat state is set
      setTimeout(() => {
        const triggerMsg: ChatMessage = {
          id: `trigger-${Date.now()}`,
          sender: AI_SENDER,
          content: `**[Trigger: ${data.triggerName}]**\n\n${data.result}`,
          timestamp: Date.now(),
        };
        setMessages([triggerMsg]);
      }, 100);
    };

    const ref1 = (app.workspace as any).on("claw:send-text", handleSendText);
    const ref2 = (app.workspace as any).on("claw:new-chat", handleNewChatEvent);
    const ref3 = (app.workspace as any).on("claw:export-chat", handleExportEvent);
    const ref4 = (app.workspace as any).on("claw:trigger-result", handleTriggerResult);
    return () => {
      app.workspace.offref(ref1);
      app.workspace.offref(ref2);
      app.workspace.offref(ref3);
      app.workspace.offref(ref4);
    };
  }, [app, handleNewChat, handleExportChat]);

  // ─── Retry & Edit ──────────────────────────────────────────────────

  /** Retry: re-send the last user message */
  const handleRetry = useCallback(() => {
    if (isLoading) return;

    // Find the last user message
    const lastUserMsg = [...messages].reverse().find((m) => m.sender === USER_SENDER);
    if (!lastUserMsg) return;

    // Remove the last assistant/error message(s) that came after the last user message
    const lastUserIdx = messages.lastIndexOf(lastUserMsg);
    const trimmedMessages = messages.slice(0, lastUserIdx);

    // Reset conversation history to match
    // Find the matching point in conversationRef
    const userMsgCount = trimmedMessages.filter((m) => m.sender === USER_SENDER).length;
    let convIdx = 0;
    let seenUsers = 0;
    for (let i = 0; i < conversationRef.current.length; i++) {
      if (conversationRef.current[i].role === "user") {
        seenUsers++;
        if (seenUsers > userMsgCount) {
          convIdx = i;
          break;
        }
      }
    }
    if (seenUsers > userMsgCount) {
      conversationRef.current = conversationRef.current.slice(0, convIdx);
    }

    setMessages(trimmedMessages);

    // Re-send the original message
    // Use a timeout to allow the state to update first
    setTimeout(() => {
      handleSendMessageRef.current(lastUserMsg.content);
    }, 50);
  }, [messages, isLoading]);

  /** Edit & re-send: replace a user message and re-run from that point */
  const handleEditMessage = useCallback(
    (messageId: string, newContent: string) => {
      if (isLoading) return;

      const msgIdx = messages.findIndex((m) => m.id === messageId);
      if (msgIdx < 0) return;

      // Keep only messages before this one
      const trimmedMessages = messages.slice(0, msgIdx);

      // Reset conversation history to match
      const userMsgCount = trimmedMessages.filter((m) => m.sender === USER_SENDER).length;
      let convIdx = 0;
      let seenUsers = 0;
      for (let i = 0; i < conversationRef.current.length; i++) {
        if (conversationRef.current[i].role === "user") {
          seenUsers++;
          if (seenUsers > userMsgCount) {
            convIdx = i;
            break;
          }
        }
      }
      if (seenUsers > userMsgCount) {
        conversationRef.current = conversationRef.current.slice(0, convIdx);
      }

      setMessages(trimmedMessages);

      // Send the edited content
      setTimeout(() => {
        handleSendMessageRef.current(newContent);
      }, 50);
    },
    [messages, isLoading]
  );

  // ─── Context Usage ──────────────────────────────────────────────────

  const contextPercent = useMemo(() => {
    const conversation = conversationRef.current;
    if (conversation.length === 0) return 0;
    const usedTokens = estimateConversationTokens(conversation);
    const windowSize = getContextWindow(plugin.settings.modelId);
    return Math.min(Math.round((usedTokens / windowSize) * 100), 100);
  }, [messages, plugin.settings.modelId]); // Re-calculate when messages change

  // ─── Render ─────────────────────────────────────────────────────────

  const streamingToolCalls =
    currentToolCalls.length > 0 ? currentToolCalls : undefined;

  return (
    <div className="claw-chat">
      <ChatControls
        settings={plugin.settings}
        onNewChat={handleNewChat}
        onExportChat={handleExportChat}
        onLoadSession={handleLoadSession}
        onDeleteSession={handleDeleteSession}
        onRenameSession={handleRenameSession}
        sessions={sessions}
        currentSessionId={currentSessionId}
        hasMessages={messages.length > 0}
      />
      <ChatMessages
        messages={messages}
        currentStreamingText={currentStreamingText}
        currentStreamingToolCalls={streamingToolCalls}
        isLoading={isLoading}
        app={app}
        onDeleteMessage={handleDeleteMessage}
        onRetry={handleRetry}
        onEditMessage={handleEditMessage}
      />
      <ChatInput
        onSend={handleSendMessage}
        onStop={() => agentRef.current?.abort()}
        isLoading={isLoading}
        settings={plugin.settings}
        app={app}
        skills={skills}
        onModelChange={handleModelChange}
        contextPercent={contextPercent}
      />
    </div>
  );
};

// ─── Helpers ────────────────────────────────────────────────────────────

function getToolDisplayName(toolName: string): string {
  switch (toolName) {
    case "read": return "Read File";
    case "write": return "Write File";
    case "edit": return "Edit File";
    case "bash": return "Bash";
    case "vault": return "Vault";
    case "claw": return "Claw";
    default: return toolName;
  }
}

function findLastUserMessageIndex(conversation: AgentConversationMessage[]): number {
  for (let i = conversation.length - 1; i >= 0; i--) {
    if (conversation[i].role === "user") return i;
  }
  return -1;
}
