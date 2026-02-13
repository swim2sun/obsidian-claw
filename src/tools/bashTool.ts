/**
 * Bash Tool — executes shell commands (desktop only).
 * Reference: pi-mono/packages/coding-agent/src/core/tools/bash.ts
 *
 * Features:
 * - Streaming output via onUpdate callback
 * - Output truncation (last 2000 lines / 30KB)
 * - Timeout support
 * - Command blacklist checking
 * - Smart confirmation: only prompts for potentially dangerous commands
 */

import type { ToolDefinition, ToolResult, ToolUpdateCallback } from "./types";
import type { BashConfirmMode } from "@/types";

const MAX_LINES = 2000;
const MAX_BYTES = 30 * 1024; // 30KB

/**
 * Patterns considered "safe" — auto-approved without confirmation in "smart" mode.
 * These are read-only or low-risk commands commonly used by coding agents.
 */
const SAFE_COMMAND_PREFIXES = [
  // File reading / inspection
  "ls", "cat", "head", "tail", "less", "more", "file", "stat", "wc",
  // Searching
  "find", "grep", "rg", "ag", "fd", "fzf", "which", "whereis", "type",
  // Directory navigation / info
  "cd", "pwd", "tree", "du", "df",
  // Text processing (read-only)
  "echo", "printf", "sort", "uniq", "cut", "awk", "sed", "tr", "diff", "comm",
  // Git (read operations)
  "git status", "git log", "git diff", "git show", "git branch", "git tag",
  "git remote", "git stash list", "git rev-parse", "git describe",
  // Package / env info
  "node -v", "node --version", "npm -v", "npm --version", "npm ls", "npm list",
  "pnpm -v", "pnpm --version", "pnpm ls", "pnpm list",
  "python --version", "python3 --version", "pip list", "pip show",
  "env", "printenv", "uname", "hostname", "whoami", "id", "date",
  // Process info
  "ps", "top -l", "uptime",
];

/**
 * Patterns that always require confirmation even in "smart" mode.
 * These modify system state or are potentially destructive.
 */
const DANGEROUS_PATTERNS = [
  /\brm\b/, /\brmdir\b/,
  /\bsudo\b/,
  /\bmkfs\b/, /\bfdisk\b/, /\bparted\b/,
  /\bdd\b\s+if=/, />\s*\/dev\//,
  /\bchmod\b/, /\bchown\b/, /\bchgrp\b/,
  /\bkill\b/, /\bkillall\b/, /\bpkill\b/,
  /\bshutdown\b/, /\breboot\b/, /\bhalt\b/,
  /\bcurl\b.*\|\s*(sh|bash)/, // curl | sh
  /\bwget\b.*\|\s*(sh|bash)/,
  /\bnpm\s+(publish|unpublish)/,
  /\bgit\s+(push|reset\s+--hard|clean\s+-fd|rebase)/,
  /\bpip\s+install/,         // installing packages
  /\bnpm\s+install(?!\s+--dry-run)/,
  /\bpnpm\s+(add|install|remove)/,
];

/**
 * Check if a command is "safe" (read-only / low risk).
 * Returns true if the command starts with a known safe prefix.
 */
function isSafeCommand(command: string): boolean {
  const trimmed = command.trim();

  // First check: if it matches any dangerous pattern, it's NOT safe
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.test(trimmed)) {
      return false;
    }
  }

  // Second check: does it start with a known safe command?
  for (const prefix of SAFE_COMMAND_PREFIXES) {
    if (trimmed === prefix || trimmed.startsWith(prefix + " ") || trimmed.startsWith(prefix + "\t")) {
      return true;
    }
  }

  // Unknown command — not safe, requires confirmation
  return false;
}

export interface BashToolOptions {
  /** Command blacklist patterns (if command contains any, it's rejected) */
  blacklist?: string[];
  /** Default timeout in seconds (0 = no timeout) */
  defaultTimeout?: number;
  /** Confirmation mode: "off" = never, "smart" = dangerous only, "always" = every command */
  confirmMode?: BashConfirmMode;
  /** Hook called to request user confirmation — return false to block */
  requestConfirmation?: (command: string) => Promise<boolean>;
}

export function createBashTool(
  cwd: string,
  options?: BashToolOptions
): ToolDefinition {
  const childProcess = require("node:child_process") as typeof import("node:child_process");
  const fs = require("node:fs") as typeof import("node:fs");

  const blacklist = options?.blacklist ?? [];
  const defaultTimeout = options?.defaultTimeout ?? 0;

  return {
    name: "bash",
    label: "Bash",
    description: `Execute a bash command in the current working directory. Returns stdout and stderr. Output is truncated to last ${MAX_LINES} lines or ${MAX_BYTES / 1024}KB. Optionally provide a timeout in seconds.`,
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "Bash command to execute",
        },
        timeout: {
          type: "integer",
          description: "Timeout in seconds (optional)",
        },
      },
      required: ["command"],
    },
    execute: async (
      params,
      signal,
      onUpdate
    ): Promise<ToolResult> => {
      const command = params.command as string;
      const timeout =
        (params.timeout as number | undefined) ?? defaultTimeout;

      // Check blacklist
      for (const pattern of blacklist) {
        if (command.includes(pattern)) {
          return {
            content: `Command blocked: contains blacklisted pattern "${pattern}"`,
            isError: true,
          };
        }
      }

      // Smart confirmation logic
      const confirmMode = options?.confirmMode ?? "smart";
      if (confirmMode !== "off" && options?.requestConfirmation) {
        const needsConfirmation =
          confirmMode === "always" || !isSafeCommand(command);

        if (needsConfirmation) {
          const allowed = await options.requestConfirmation(command);
          if (!allowed) {
            return {
              content: "Command execution was cancelled by user.",
              isError: true,
            };
          }
        }
      }

      // Verify cwd exists
      if (!fs.existsSync(cwd)) {
        return {
          content: `Working directory does not exist: ${cwd}`,
          isError: true,
        };
      }

      return new Promise<ToolResult>((resolve) => {
        const shell = getShellConfig();
        const child = childProcess.spawn(shell.path, [...shell.args, command], {
          cwd,
          env: { ...process.env, TERM: "xterm-256color" },
          stdio: ["ignore", "pipe", "pipe"],
        });

        const chunks: Buffer[] = [];
        let chunksBytes = 0;
        let totalBytes = 0;
        let timedOut = false;

        // Timeout handler
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        if (timeout > 0) {
          timeoutHandle = setTimeout(() => {
            timedOut = true;
            child.kill("SIGTERM");
            // Force kill after 5s if still running
            setTimeout(() => {
              try {
                child.kill("SIGKILL");
              } catch {
                // already dead
              }
            }, 5000);
          }, timeout * 1000);
        }

        const handleData = (data: Buffer) => {
          totalBytes += data.length;
          chunks.push(data);
          chunksBytes += data.length;

          // Keep rolling buffer (trim old chunks)
          const maxBuffer = MAX_BYTES * 2;
          while (chunksBytes > maxBuffer && chunks.length > 1) {
            const removed = chunks.shift()!;
            chunksBytes -= removed.length;
          }

          // Stream partial output via callback
          if (onUpdate) {
            const text = truncateOutput(Buffer.concat(chunks).toString("utf-8"));
            onUpdate({ content: text });
          }
        };

        if (child.stdout) child.stdout.on("data", handleData);
        if (child.stderr) child.stderr.on("data", handleData);

        // Abort handler
        const onAbort = () => {
          child.kill("SIGTERM");
          setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              // already dead
            }
          }, 5000);
        };

        if (signal) {
          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener("abort", onAbort, { once: true });
          }
        }

        // Handle spawn errors
        child.on("error", (err) => {
          if (timeoutHandle) clearTimeout(timeoutHandle);
          if (signal) signal.removeEventListener("abort", onAbort);
          resolve({
            content: `Failed to execute command: ${err.message}`,
            isError: true,
          });
        });

        // Handle completion
        child.on("close", (exitCode) => {
          if (timeoutHandle) clearTimeout(timeoutHandle);
          if (signal) signal.removeEventListener("abort", onAbort);

          if (signal?.aborted) {
            const output = Buffer.concat(chunks).toString("utf-8");
            resolve({
              content: output
                ? `${truncateOutput(output)}\n\nCommand aborted`
                : "Command aborted",
              isError: true,
              details: { type: "bash", exitCode: null, output },
            });
            return;
          }

          if (timedOut) {
            const output = Buffer.concat(chunks).toString("utf-8");
            resolve({
              content: output
                ? `${truncateOutput(output)}\n\nCommand timed out after ${timeout} seconds`
                : `Command timed out after ${timeout} seconds`,
              isError: true,
              details: { type: "bash", exitCode: null, output },
            });
            return;
          }

          const output = Buffer.concat(chunks).toString("utf-8");
          const truncatedOutput = truncateOutput(output);
          const finalOutput = truncatedOutput || "(no output)";

          if (exitCode !== 0 && exitCode !== null) {
            resolve({
              content: `${finalOutput}\n\nCommand exited with code ${exitCode}`,
              isError: true,
              details: {
                type: "bash",
                exitCode,
                output,
              },
            });
          } else {
            resolve({
              content: finalOutput,
              details: {
                type: "bash",
                exitCode: exitCode ?? 0,
                output,
              },
            });
          }
        });
      });
    },
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getShellConfig(): { path: string; args: string[] } {
  if (process.platform === "win32") {
    return { path: "cmd.exe", args: ["/c"] };
  }
  // Try user's shell, fallback to /bin/bash
  // Use -l -i (login + interactive) to source all profile files:
  //   zsh: .zshenv → .zprofile → .zshrc → .zlogin
  //   bash: .bash_profile → .bashrc
  // This ensures user-defined PATH and env vars (like nvm, pyenv, etc.) are available.
  const userShell = process.env.SHELL || "/bin/bash";
  return { path: userShell, args: ["-l", "-i", "-c"] };
}

/**
 * Truncate output to the last MAX_LINES lines or MAX_BYTES bytes.
 */
function truncateOutput(text: string): string {
  if (!text) return text;

  const lines = text.split("\n");

  // Truncate by lines
  if (lines.length > MAX_LINES) {
    const kept = lines.slice(lines.length - MAX_LINES);
    const truncatedLineCount = lines.length - MAX_LINES;
    return `[...${truncatedLineCount} lines truncated...]\n${kept.join("\n")}`;
  }

  // Truncate by bytes
  const bytes = Buffer.byteLength(text, "utf-8");
  if (bytes > MAX_BYTES) {
    // Take from the end
    let result = text;
    while (Buffer.byteLength(result, "utf-8") > MAX_BYTES) {
      const cutLines = result.split("\n");
      cutLines.shift();
      result = cutLines.join("\n");
    }
    return `[...output truncated to last ${MAX_BYTES / 1024}KB...]\n${result}`;
  }

  return text;
}
