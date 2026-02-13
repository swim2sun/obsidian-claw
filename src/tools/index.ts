/**
 * Tool registry — creates and manages available tools.
 */

import type { App } from "obsidian";
import { Platform } from "obsidian";
import type { ToolDefinition } from "./types";
import { createReadTool } from "./readTool";
import { createWriteTool, type WriteToolOptions } from "./writeTool";
import { createEditTool, type EditToolOptions } from "./editTool";
import { createBashTool, type BashToolOptions } from "./bashTool";
import { createVaultTool } from "./vaultTool";
import { createClawTool, type ClawToolDeps } from "./clawTool";
import type { ClawSettings } from "@/types";
import type { DatabaseService } from "@/services/DatabaseService";
import type { TriggerService } from "@/triggers/TriggerService";
import type { Skill } from "@/skills/types";

export { type ToolDefinition, type ToolCall, type ToolCallStatus, type ToolResult } from "./types";

export interface CreateToolsOptions {
  cwd: string;
  settings: ClawSettings;
  app: App;
  /** SQLite database service for analytics queries */
  db?: DatabaseService | null;
  /** Trigger service for claw tool trigger management */
  triggerService?: TriggerService | null;
  /** Get currently loaded skills */
  getSkills?: () => Skill[];
  /** Get disabled skill names */
  getDisabledSkillNames?: () => string[];
  /** Enable/disable a skill */
  setSkillEnabled?: (name: string, enabled: boolean) => Promise<void>;
  /** Hook called to request user confirmation for bash commands */
  requestBashConfirmation?: (command: string) => Promise<boolean>;
  /** Hook called to request user confirmation for file edits (diff preview) */
  requestEditConfirmation?: (info: {
    filePath: string;
    diff: string;
    oldText: string;
    newText: string;
  }) => Promise<boolean>;
  /** Hook called to request user confirmation for file writes */
  requestWriteConfirmation?: (info: {
    filePath: string;
    content: string;
    isOverwrite: boolean;
  }) => Promise<boolean>;
}

/**
 * Create all enabled tools based on settings and platform.
 */
export function createTools(options: CreateToolsOptions): ToolDefinition[] {
  const { cwd, settings, app, requestBashConfirmation, requestEditConfirmation, requestWriteConfirmation } = options;
  const tools: ToolDefinition[] = [];

  const enabled = new Set(settings.enabledTools);

  // Read tool — always available
  if (enabled.has("read")) {
    tools.push(createReadTool(cwd));
  }

  // Write tool — desktop only, with optional confirmation
  if (enabled.has("write") && !Platform.isMobile) {
    const writeOptions: WriteToolOptions = {
      autoAccept: settings.autoAcceptEdits,
      requestConfirmation: requestWriteConfirmation,
    };
    tools.push(createWriteTool(cwd, writeOptions));
  }

  // Edit tool — desktop only, with optional confirmation
  if (enabled.has("edit") && !Platform.isMobile) {
    const editOptions: EditToolOptions = {
      autoAccept: settings.autoAcceptEdits,
      requestConfirmation: requestEditConfirmation,
    };
    tools.push(createEditTool(cwd, editOptions));
  }

  // Bash tool — desktop only, with safety options
  if (enabled.has("bash") && settings.enableBash && !Platform.isMobile) {
    const bashOptions: BashToolOptions = {
      blacklist: settings.bashBlacklist,
      defaultTimeout: Math.floor(settings.bashTimeout / 1000),
      confirmMode: settings.bashConfirmation,
      requestConfirmation: requestBashConfirmation,
    };
    tools.push(createBashTool(cwd, bashOptions));
  }

  // Vault tool — unified search & metadata (replaces vault_search + vault_info)
  if (enabled.has("vault")) {
    tools.push(createVaultTool(app));
  }

  // Claw meta-tool — analytics, skills, triggers management (always available)
  {
    const clawDeps: ClawToolDeps = {
      db: options.db || null,
      triggerService: options.triggerService || null,
      getSkills: options.getSkills || (() => []),
      getDisabledSkillNames: options.getDisabledSkillNames || (() => []),
      setSkillEnabled: options.setSkillEnabled || (async () => {}),
    };
    tools.push(createClawTool(clawDeps));
  }

  return tools;
}

/**
 * Convert tool definitions to the format expected by LLM function calling.
 */
export function toolsToFunctionDefinitions(
  tools: ToolDefinition[]
): Array<{
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}> {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters as unknown as Record<string, unknown>,
  }));
}
