/**
 * Write Tool — creates or overwrites files.
 * Reference: pi-mono/packages/coding-agent/src/core/tools/write.ts
 *
 * Automatically creates parent directories.
 */

import type { ToolDefinition, ToolResult } from "./types";
import { validatePath } from "@/utils/pathSandbox";

export function createWriteTool(cwd: string): ToolDefinition {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");

  return {
    name: "write",
    label: "Write File",
    description:
      "Write content to a file. Creates the file if it doesn't exist, overwrites if it does. Automatically creates parent directories.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Path to the file (relative to cwd or absolute)",
        },
        content: {
          type: "string",
          description: "Content to write to the file",
        },
      },
      required: ["path", "content"],
    },
    execute: async (params, signal): Promise<ToolResult> => {
      const filePath = params.path as string;
      const content = params.content as string;

      let absolutePath: string;
      try {
        absolutePath = validatePath(filePath, cwd);
      } catch (e: any) {
        return { content: e.message, isError: true };
      }

      try {
        if (signal?.aborted) throw new Error("Operation aborted");

        // Create parent directories
        const dir = path.dirname(absolutePath);
        await fs.promises.mkdir(dir, { recursive: true });

        if (signal?.aborted) throw new Error("Operation aborted");

        // Write the file
        await fs.promises.writeFile(absolutePath, content, "utf-8");

        const bytesWritten = Buffer.byteLength(content, "utf-8");
        return {
          content: `Successfully wrote ${bytesWritten} bytes to ${filePath}`,
          details: {
            type: "write",
            path: filePath,
            bytesWritten,
          },
        };
      } catch (error: any) {
        return {
          content: `Error writing file: ${error.message}`,
          isError: true,
        };
      }
    },
  };
}
