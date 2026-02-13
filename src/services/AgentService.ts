/**
 * AgentService — orchestrates the agent loop.
 *
 * Flow:
 * 1. User sends a message
 * 2. LLM responds with text and/or tool calls
 * 3. If tool calls present: execute tools → feed results back → goto 2
 * 4. If no tool calls: agent is done
 *
 * Emits AgentEvents for the UI to consume.
 */

import { App, Platform } from "obsidian";
import type { ClawSettings, AntigravityCredentials } from "@/types";
import type { ToolDefinition, ToolResult } from "@/tools/types";
import { createTools, type CreateToolsOptions } from "@/tools/index";
import type { DatabaseService } from "@/services/DatabaseService";
import type { TriggerService } from "@/triggers/TriggerService";
import { LLMService } from "@/services/LLMService";
import { showBashConfirmation } from "@/components/BashConfirmModal";
import { showEditConfirmation, type EditConfirmInfo } from "@/components/EditConfirmModal";
import { showWriteConfirmation, type WriteConfirmInfo } from "@/components/WriteConfirmModal";
import type { Skill } from "@/skills/types";
import { expandSkillCommand, formatSkillsForPrompt } from "@/skills/SkillsLoader";
import { expandFileReferences, expandActiveNoteReference } from "@/utils/vaultFiles";
import type {
  AgentConversationMessage,
  UserMessage,
  AssistantMessage,
  AgentToolCall,
  AgentEvent,
  AgentEventListener,
  LLMResponse,
} from "@/services/agentTypes";
import {
  shouldCompact,
  compactConversation,
  estimateConversationTokens,
} from "@/services/CompactionService";

// Maximum number of agent turns (to prevent infinite loops)
const MAX_TURNS = 20;

/** Result returned by sendMessage, includes compaction state */
export interface AgentResult {
  conversation: AgentConversationMessage[];
  compactionSummary?: string;
}

export class AgentService {
  private settings: ClawSettings;
  private app: App;
  private llmService: LLMService;
  private tools: ToolDefinition[] = [];
  private abortController: AbortController | null = null;
  private listener: AgentEventListener;
  private skills: Skill[];
  private compactionSummary?: string;
  private db?: DatabaseService | null;
  private triggerService?: TriggerService | null;
  private getDisabledSkillNames: () => string[];
  private setSkillEnabled: (name: string, enabled: boolean) => Promise<void>;

  constructor(
    settings: ClawSettings,
    app: App,
    listener: AgentEventListener,
    skills: Skill[] = [],
    onCredentialsUpdated?: (credentials: AntigravityCredentials) => void,
    compactionSummary?: string,
    db?: DatabaseService | null,
    triggerService?: TriggerService | null,
    getDisabledSkillNames?: () => string[],
    setSkillEnabled?: (name: string, enabled: boolean) => Promise<void>
  ) {
    this.settings = settings;
    this.app = app;
    this.listener = listener;
    this.skills = skills;
    this.compactionSummary = compactionSummary;
    this.db = db;
    this.triggerService = triggerService;
    this.getDisabledSkillNames = getDisabledSkillNames || (() => []);
    this.setSkillEnabled = setSkillEnabled || (async () => {});
    this.llmService = new LLMService(settings, onCredentialsUpdated);
    this.initTools();
  }

  /**
   * Initialize tools based on settings and platform.
   */
  private initTools(): void {
    const vaultPath = this.getVaultPath();
    const options: CreateToolsOptions = {
      cwd: vaultPath,
      settings: this.settings,
      app: this.app,
      db: this.db,
      triggerService: this.triggerService,
      getSkills: () => this.skills,
      getDisabledSkillNames: this.getDisabledSkillNames,
      setSkillEnabled: this.setSkillEnabled,
      requestBashConfirmation: (command: string) => this.requestBashConfirmation(command),
      requestEditConfirmation: (info) => this.requestEditConfirmation(info),
      requestWriteConfirmation: (info) => this.requestWriteConfirmation(info),
    };
    this.tools = createTools(options);
  }

  /**
   * Get the vault's base path on disk.
   */
  private getVaultPath(): string {
    return (this.app.vault.adapter as any).basePath || "";
  }

  /**
   * Request user confirmation for a bash command via Obsidian modal.
   */
  private requestBashConfirmation(command: string): Promise<boolean> {
    return showBashConfirmation(this.app, command);
  }

  /**
   * Request user confirmation for a file edit via Obsidian modal (diff preview).
   */
  private requestEditConfirmation(info: EditConfirmInfo): Promise<boolean> {
    return showEditConfirmation(this.app, info);
  }

  /**
   * Request user confirmation for a file write via Obsidian modal.
   */
  private requestWriteConfirmation(info: WriteConfirmInfo): Promise<boolean> {
    return showWriteConfirmation(this.app, info);
  }

  /**
   * Emit an event to the listener.
   */
  private emit(event: AgentEvent): void {
    try {
      this.listener(event);
    } catch {
      // Listener should not throw, but we swallow errors to prevent agent crash
    }
  }

  /**
   * Send a user message and run the agent loop.
   *
   * @param userContent  The user's message text
   * @param history      Previous conversation history (AgentConversationMessages)
   * @returns The full conversation history including new messages
   */
  async sendMessage(
    userContent: string,
    history: AgentConversationMessage[],
    images?: Array<{ data: string; mimeType: string }>
  ): Promise<AgentResult> {
    // Expand /skill: commands before sending to LLM
    let expandedContent = expandSkillCommand(userContent, this.skills);

    // Auto-include active note if setting enabled and not already referenced
    if (
      this.settings.autoIncludeActiveNote &&
      !expandedContent.includes("@active") &&
      !expandedContent.includes("@[[")
    ) {
      expandedContent = "@active " + expandedContent;
    }

    // Expand @[[filename]] and @active file references
    expandedContent = await expandActiveNoteReference(expandedContent, this.app);
    expandedContent = await expandFileReferences(expandedContent, this.app);

    // Create a copy of the history to avoid mutation
    const userMessage: UserMessage = { role: "user", content: expandedContent };
    if (images && images.length > 0) {
      userMessage.images = images;
    }

    let conversation: AgentConversationMessage[] = [
      ...history,
      userMessage,
    ];

    // Create abort controller
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    this.emit({ type: "agent_start" });

    try {
      const vaultPath = this.getVaultPath();

      // ── Auto-Compaction ──────────────────────────────────────────
      if (shouldCompact(conversation, this.settings.modelId)) {
        try {
          const tokensBefore = estimateConversationTokens(conversation);
          this.emit({ type: "compaction_start", tokensBefore });

          console.log(
            `[AgentService] Auto-compacting conversation (${tokensBefore} estimated tokens)...`
          );

          const result = await compactConversation(
            conversation,
            this.llmService,
            this.settings.modelId,
            this.compactionSummary,
            signal
          );

          this.compactionSummary = result.summary;
          conversation = [
            ...result.keptMessages,
          ];

          this.emit({
            type: "compaction_done",
            tokensBefore: result.tokensBefore,
            tokensAfter: result.tokensAfter,
          });

          console.log(
            `[AgentService] Compaction done: ${result.tokensBefore} → ${result.tokensAfter} tokens`
          );
        } catch (compactionError: any) {
          console.error("[AgentService] Compaction failed, continuing without:", compactionError);
          // Continue without compaction — better to try than fail
        }
      }
      let turnIndex = 0;

      // Generate skills prompt (only if read tool is available, same guard as pi-mono)
      const hasReadTool = this.tools.some((t) => t.name === "read");
      let additionalPrompt =
        hasReadTool && this.skills.length > 0
          ? formatSkillsForPrompt(this.skills)
          : "";

      // Inject compaction summary into system prompt
      if (this.compactionSummary) {
        additionalPrompt +=
          "\n\n<context-summary>\n" +
          "The following is a summary of earlier conversation that was compacted to save context space:\n\n" +
          this.compactionSummary +
          "\n</context-summary>";
      }

      const skillsPrompt = additionalPrompt || undefined;

      while (turnIndex < MAX_TURNS) {
        if (signal.aborted) throw new Error("Agent was aborted");

        // ── Call LLM ──────────────────────────────────────────────
        let fullText = "";

        let llmResponse: LLMResponse;
        try {
          llmResponse = await this.llmService.streamWithTools(
            conversation,
            this.tools,
            vaultPath,
            {
              onText: (chunk) => {
                fullText += chunk;
                this.emit({ type: "text_chunk", text: chunk });
              },
              onToolCall: (toolCall) => {
                this.emit({ type: "tool_call_start", toolCall });
              },
            },
            signal,
            skillsPrompt
          );
        } catch (llmError: any) {
          // LLM call failed — log and add error to conversation so the
          // user can see what happened, but don't crash the whole agent
          console.error("[AgentService] LLM call failed at turn", turnIndex, llmError);

          const errorText = `⚠️ LLM error: ${llmError.message || "Unknown error"}`;
          this.emit({ type: "text_chunk", text: errorText });

          conversation.push({
            role: "assistant",
            content: errorText,
          });

          this.emit({ type: "agent_error", error: llmError.message || "LLM call failed" });
          break; // Stop the loop but return the conversation with what we have
        }

        // Sync text from response
        fullText = llmResponse.text;

        if (fullText) {
          this.emit({ type: "text_done", fullText });
        }

        // ── Add assistant message to conversation ─────────────────
        // Include source provider/model and textSignature for accurate
        // replay of thoughtSignatures on subsequent turns.
        // See: pi-mono/packages/ai/src/providers/google-shared.ts
        const assistantMsg: AssistantMessage = {
          role: "assistant",
          content: fullText,
          toolCalls: llmResponse.toolCalls.length > 0 ? llmResponse.toolCalls : undefined,
          sourceProvider: this.settings.provider,
          sourceModel: this.settings.modelId,
          textSignature: llmResponse.textSignature,
        };
        conversation.push(assistantMsg);

        // ── If no tool calls, agent is done ───────────────────────
        if (llmResponse.toolCalls.length === 0) {
          this.emit({ type: "turn_complete", turnIndex });
          break;
        }

        // ── Execute tool calls ────────────────────────────────────
        for (const toolCall of llmResponse.toolCalls) {
          if (signal.aborted) throw new Error("Agent was aborted");

          const tool = this.tools.find((t) => t.name === toolCall.name);
          let result: ToolResult;

          if (!tool) {
            result = {
              content: `Tool "${toolCall.name}" not found. Available tools: ${this.tools.map((t) => t.name).join(", ")}`,
              isError: true,
            };
          } else {
            try {
              result = await tool.execute(
                toolCall.args,
                signal,
                // onUpdate callback for streaming tools like bash
                (partialResult) => {
                  this.emit({
                    type: "tool_output_update",
                    toolCallId: toolCall.id,
                    partialOutput: partialResult.content,
                  });
                }
              );
            } catch (error: any) {
              console.error("[AgentService] Tool execution error:", toolCall.name, error);
              result = {
                content: `Tool execution error: ${error.message || String(error)}`,
                isError: true,
              };
            }
          }

          // Emit tool result
          this.emit({
            type: "tool_call_end",
            toolCallId: toolCall.id,
            result: result.content,
            isError: result.isError || false,
          });

          // Add tool result to conversation
          conversation.push({
            role: "tool_result",
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            content: result.content,
            isError: result.isError,
          });
        }

        this.emit({ type: "turn_complete", turnIndex });
        turnIndex++;

        console.log(`[AgentService] Turn ${turnIndex} complete, continuing agent loop...`);
      }

      if (turnIndex >= MAX_TURNS) {
        const errorText = `Agent reached maximum number of turns (${MAX_TURNS}). This may indicate a loop.`;
        console.warn("[AgentService]", errorText);
        this.emit({ type: "agent_error", error: errorText });
      }

      // Get final text from the last assistant message
      const lastAssistant = [...conversation]
        .reverse()
        .find((m) => m.role === "assistant") as AssistantMessage | undefined;
      const finalText = lastAssistant?.content || "";

      this.emit({ type: "agent_done", finalText });

      return { conversation, compactionSummary: this.compactionSummary };
    } catch (error: any) {
      console.error("[AgentService] Agent loop error:", error);
      if (error.name !== "AbortError" && !signal.aborted) {
        this.emit({
          type: "agent_error",
          error: error.message || "Unknown error occurred",
        });
      }
      return { conversation, compactionSummary: this.compactionSummary };
    } finally {
      this.abortController = null;
    }
  }

  /**
   * Abort the current agent run.
   */
  abort(): void {
    this.abortController?.abort();
  }

  /**
   * Check if the agent is currently running.
   */
  get isRunning(): boolean {
    return this.abortController !== null;
  }

  /**
   * Get the list of available tools (for display purposes).
   */
  get availableTools(): ToolDefinition[] {
    return this.tools;
  }
}
