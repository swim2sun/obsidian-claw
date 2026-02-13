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
import { createVaultSearchTool } from "./vaultSearchTool";
import { createVaultInfoTool } from "./vaultInfoTool";
import { createAnalyticsTool } from "./analyticsTool";
import type { ClawSettings } from "@/types";
import type { DatabaseService } from "@/services/DatabaseService";

export { type ToolDefinition, type ToolCall, type ToolCallStatus, type ToolResult } from "./types";

export interface CreateToolsOptions {
  cwd: string;
  settings: ClawSettings;
  app: App;
  /** SQLite database service for analytics queries */
  db?: DatabaseService | null;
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

  // Obsidian Vault tools — always available (they use Obsidian API, not Node.js)
  if (enabled.has("vault_search")) {
    tools.push(createVaultSearchTool(app));
  }
  if (enabled.has("vault_info")) {
    tools.push(createVaultInfoTool(app));
  }

  // Analytics tool — query the Claw SQLite database (always available if db exists)
  if (options.db) {
    tools.push(createAnalyticsTool(options.db));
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
