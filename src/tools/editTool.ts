/**
 * Edit Tool — surgical text replacement in files.
 * Reference: pi-mono/packages/coding-agent/src/core/tools/edit.ts
 *
 * Finds exact text (with fuzzy whitespace matching) and replaces it.
 * Ensures the match is unique before applying.
 */

import type { ToolDefinition, ToolResult } from "./types";
import { validatePath } from "@/utils/pathSandbox";

export interface EditToolOptions {
  /** If true, skip confirmation and apply edits immediately */
  autoAccept?: boolean;
  /** Callback to request user confirmation before applying an edit */
  requestConfirmation?: (info: {
    filePath: string;
    diff: string;
    oldText: string;
    newText: string;
  }) => Promise<boolean>;
}

export function createEditTool(cwd: string, options?: EditToolOptions): ToolDefinition {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");

  return {
    name: "edit",
    label: "Edit File",
    description:
      "Edit a file by replacing exact text. The oldText must match exactly (including whitespace). The match must be unique in the file. Use this for precise, surgical edits.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Path to the file (relative to cwd or absolute)",
        },
        oldText: {
          type: "string",
          description: "Exact text to find and replace (must match exactly)",
        },
        newText: {
          type: "string",
          description: "New text to replace the old text with",
        },
      },
      required: ["path", "oldText", "newText"],
    },
    execute: async (params, signal): Promise<ToolResult> => {
      const filePath = params.path as string;
      const oldText = params.oldText as string;
      const newText = params.newText as string;

      let absolutePath: string;
      try {
        absolutePath = validatePath(filePath, cwd);
      } catch (e: any) {
        return { content: e.message, isError: true };
      }

      try {
        if (signal?.aborted) throw new Error("Operation aborted");

        // Check file exists and is readable/writable
        await fs.promises.access(
          absolutePath,
          fs.constants.R_OK | fs.constants.W_OK
        );

        // Read file
        const buffer = await fs.promises.readFile(absolutePath);
        const rawContent = buffer.toString("utf-8");

        if (signal?.aborted) throw new Error("Operation aborted");

        // Normalize line endings for matching
        const normalizedContent = rawContent.replace(/\r\n/g, "\n");
        const normalizedOldText = oldText.replace(/\r\n/g, "\n");
        const normalizedNewText = newText.replace(/\r\n/g, "\n");

        // Try exact match first
        let matchIndex = normalizedContent.indexOf(normalizedOldText);

        // If exact match fails, try fuzzy matching (collapse whitespace)
        if (matchIndex === -1) {
          const fuzzyContent = normalizedContent.replace(/[ \t]+/g, " ");
          const fuzzyOldText = normalizedOldText.replace(/[ \t]+/g, " ");
          const fuzzyIndex = fuzzyContent.indexOf(fuzzyOldText);

          if (fuzzyIndex === -1) {
            return {
              content: `Could not find the exact text in ${filePath}. The old text must match exactly including all whitespace and newlines.`,
              isError: true,
            };
          }

          // Map fuzzy index back to the original content
          // We need to find the corresponding position in the original
          matchIndex = mapFuzzyIndexToOriginal(
            normalizedContent,
            fuzzyContent,
            fuzzyIndex,
            fuzzyOldText.length
          );

          if (matchIndex === -1) {
            return {
              content: `Could not find the exact text in ${filePath}. Fuzzy match failed to map back.`,
              isError: true,
            };
          }
        }

        // Check for multiple occurrences
        const firstOccurrence = normalizedContent.indexOf(normalizedOldText);
        if (firstOccurrence !== -1) {
          const secondOccurrence = normalizedContent.indexOf(
            normalizedOldText,
            firstOccurrence + 1
          );
          if (secondOccurrence !== -1) {
            // Count total
            let count = 0;
            let searchFrom = 0;
            while (true) {
              const idx = normalizedContent.indexOf(
                normalizedOldText,
                searchFrom
              );
              if (idx === -1) break;
              count++;
              searchFrom = idx + 1;
            }
            return {
              content: `Found ${count} occurrences of the text in ${filePath}. The text must be unique. Please provide more context to make it unique.`,
              isError: true,
            };
          }
        }

        // Perform replacement
        const newContent =
          normalizedContent.substring(0, matchIndex) +
          normalizedNewText +
          normalizedContent.substring(matchIndex + normalizedOldText.length);

        if (normalizedContent === newContent) {
          return {
            content: `No changes made to ${filePath}. The replacement produced identical content.`,
            isError: true,
          };
        }

        if (signal?.aborted) throw new Error("Operation aborted");

        // Generate diff for display / confirmation
        const diff = generateSimpleDiff(
          normalizedOldText,
          normalizedNewText,
          filePath
        );

        // ── Confirmation gate ──────────────────────────────────────
        const needsConfirmation =
          !options?.autoAccept && options?.requestConfirmation;

        if (needsConfirmation) {
          const approved = await options!.requestConfirmation!({
            filePath,
            diff,
            oldText: normalizedOldText,
            newText: normalizedNewText,
          });

          if (!approved) {
            return {
              content: `Edit to ${filePath} was rejected by the user.\n\n${diff}`,
              isError: false,
              details: {
                type: "edit",
                path: filePath,
                diff,
                rejected: true,
              },
            };
          }
        }

        // ── Apply the edit ─────────────────────────────────────────
        // Restore original line endings if file used CRLF
        const useCRLF = rawContent.includes("\r\n");
        const finalContent = useCRLF
          ? newContent.replace(/\n/g, "\r\n")
          : newContent;

        await fs.promises.writeFile(absolutePath, finalContent, "utf-8");

        return {
          content: `Successfully replaced text in ${filePath}.\n\n${diff}`,
          details: {
            type: "edit",
            path: filePath,
            diff,
          },
        };
      } catch (error: any) {
        if (error.code === "ENOENT") {
          return { content: `File not found: ${filePath}`, isError: true };
        }
        return {
          content: `Error editing file: ${error.message}`,
          isError: true,
        };
      }
    },
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Map a fuzzy index back to the original content position.
 * This is a simplified version — finds the region in the original that
 * corresponds to the fuzzy match.
 */
function mapFuzzyIndexToOriginal(
  original: string,
  _fuzzy: string,
  fuzzyIndex: number,
  _fuzzyLength: number
): number {
  // Count non-whitespace chars before fuzzyIndex in fuzzy string
  // then find the same position in original
  let fuzzyPos = 0;
  let origPos = 0;

  while (fuzzyPos < fuzzyIndex && origPos < original.length) {
    const fChar = original[origPos];
    if (fChar === " " || fChar === "\t") {
      origPos++;
      // Skip extra whitespace in original
      while (
        origPos < original.length &&
        (original[origPos] === " " || original[origPos] === "\t")
      ) {
        origPos++;
      }
      fuzzyPos++; // fuzzy has collapsed to single space
    } else {
      origPos++;
      fuzzyPos++;
    }
  }

  return origPos;
}

/**
 * Generate a simple unified diff for display.
 */
function generateSimpleDiff(
  oldText: string,
  newText: string,
  filePath: string
): string {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");

  const lines: string[] = [];
  lines.push(`--- a/${filePath}`);
  lines.push(`+++ b/${filePath}`);
  lines.push(`@@ -1,${oldLines.length} +1,${newLines.length} @@`);

  for (const line of oldLines) {
    lines.push(`-${line}`);
  }
  for (const line of newLines) {
    lines.push(`+${line}`);
  }

  return lines.join("\n");
}
