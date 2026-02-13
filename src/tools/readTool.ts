/**
 * Read Tool — reads file contents.
 * Reference: pi-mono/packages/coding-agent/src/core/tools/read.ts
 *
 * Supports:
 * - Text files with line numbers
 * - offset/limit for large files
 * - Truncation for very large files
 */

import type { ToolDefinition, ToolResult } from "./types";
import { validatePath } from "@/utils/pathSandbox";

const MAX_LINES = 2000;
const MAX_BYTES = 30 * 1024; // 30KB

export function createReadTool(cwd: string): ToolDefinition {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");

  return {
    name: "read",
    label: "Read File",
    description: `Read the contents of a file. Output is truncated to ${MAX_LINES} lines or ${MAX_BYTES / 1024}KB. Use offset/limit for large files.`,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the file (relative to cwd or absolute)" },
        offset: { type: "integer", description: "Line number to start reading from (1-indexed)" },
        limit: { type: "integer", description: "Maximum number of lines to read" },
      },
      required: ["path"],
    },
    execute: async (params, signal): Promise<ToolResult> => {
      const filePath = params.path as string;
      const offset = params.offset as number | undefined;
      const limit = params.limit as number | undefined;

      let absolutePath: string;
      try {
        absolutePath = validatePath(filePath, cwd);
      } catch (e: any) {
        return { content: e.message, isError: true };
      }

      try {
        // Check abort
        if (signal?.aborted) throw new Error("Operation aborted");

        // Check file exists
        await fs.promises.access(absolutePath, fs.constants.R_OK);

        // Read file
        const buffer = await fs.promises.readFile(absolutePath);
        const content = buffer.toString("utf-8");
        const allLines = content.split("\n");
        const totalLines = allLines.length;

        // Apply offset (1-indexed → 0-indexed)
        const startLine = offset ? Math.max(0, offset - 1) : 0;
        if (startLine >= totalLines) {
          return {
            content: `Error: Offset ${offset} is beyond end of file (${totalLines} lines total)`,
            isError: true,
          };
        }

        // Apply limit
        let endLine: number;
        if (limit !== undefined) {
          endLine = Math.min(startLine + limit, totalLines);
        } else {
          endLine = totalLines;
        }

        // Extract lines
        let selectedLines = allLines.slice(startLine, endLine);
        let truncated = false;

        // Apply max lines truncation
        if (selectedLines.length > MAX_LINES) {
          selectedLines = selectedLines.slice(0, MAX_LINES);
          truncated = true;
        }

        // Apply max bytes truncation
        let outputText = selectedLines.join("\n");
        if (Buffer.byteLength(outputText, "utf-8") > MAX_BYTES) {
          // Trim to fit
          while (
            Buffer.byteLength(outputText, "utf-8") > MAX_BYTES &&
            selectedLines.length > 1
          ) {
            selectedLines.pop();
            outputText = selectedLines.join("\n");
          }
          truncated = true;
        }

        // Add line numbers
        const startDisplay = startLine + 1;
        const numberedLines = selectedLines.map(
          (line, i) => `${String(startDisplay + i).padStart(6)}|${line}`
        );
        let result = numberedLines.join("\n");

        // Add truncation notice
        const displayEnd = startLine + selectedLines.length;
        if (truncated) {
          const nextOffset = displayEnd + 1;
          result += `\n\n[Showing lines ${startDisplay}-${displayEnd} of ${totalLines}. Use offset=${nextOffset} to continue.]`;
        } else if (limit !== undefined && endLine < totalLines) {
          const remaining = totalLines - endLine;
          const nextOffset = endLine + 1;
          result += `\n\n[${remaining} more lines in file. Use offset=${nextOffset} to continue.]`;
        }

        return {
          content: result,
          details: {
            type: "read",
            path: filePath,
            lineCount: selectedLines.length,
          },
        };
      } catch (error: any) {
        if (error.code === "ENOENT") {
          return { content: `File not found: ${filePath}`, isError: true };
        }
        if (error.code === "EACCES") {
          return { content: `Permission denied: ${filePath}`, isError: true };
        }
        return { content: `Error reading file: ${error.message}`, isError: true };
      }
    },
  };
}
