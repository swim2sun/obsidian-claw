/**
 * Vault Search Tool — searches notes in the Obsidian vault.
 *
 * Uses Obsidian's metadataCache to search by content, title, tags, and frontmatter.
 * Returns matching notes with relevant context snippets.
 */

import type { App, TFile } from "obsidian";
import type { ToolDefinition } from "./types";

export function createVaultSearchTool(app: App): ToolDefinition {
  return {
    name: "vault_search",
    label: "Vault Search",
    description:
      "Search notes in the Obsidian vault by content, title, or tags. " +
      "Returns matching notes with file paths and content snippets. " +
      "Use this to find relevant notes before reading them with the read tool.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query — matches against note titles, content, tags, and frontmatter",
        },
        max_results: {
          type: "integer",
          description: "Maximum number of results to return (default: 10, max: 30)",
        },
      },
      required: ["query"],
    },
    execute: async (params) => {
      const query = (params.query as string || "").trim();
      if (!query) {
        return { content: "Error: query is required", isError: true };
      }

      const maxResults = Math.min(Math.max((params.max_results as number) || 10, 1), 30);
      const queryLower = query.toLowerCase();
      const queryTerms = queryLower.split(/\s+/).filter(Boolean);

      const files = app.vault.getMarkdownFiles();
      const results: Array<{
        file: TFile;
        score: number;
        titleMatch: boolean;
        tagMatch: string[];
        snippet: string;
      }> = [];

      for (const file of files) {
        let score = 0;
        const titleMatch = queryTerms.every((t) => file.basename.toLowerCase().includes(t));
        if (titleMatch) score += 10;

        // Check tags from metadataCache
        const cache = app.metadataCache.getFileCache(file);
        const tagMatch: string[] = [];
        if (cache?.tags) {
          for (const tagEntry of cache.tags) {
            const tagName = tagEntry.tag.toLowerCase();
            if (queryTerms.some((t) => tagName.includes(t))) {
              tagMatch.push(tagEntry.tag);
              score += 5;
            }
          }
        }
        // Also check frontmatter tags
        if (cache?.frontmatter?.tags) {
          const fmTags: string[] = Array.isArray(cache.frontmatter.tags)
            ? cache.frontmatter.tags
            : [cache.frontmatter.tags];
          for (const tag of fmTags) {
            const tagLower = String(tag).toLowerCase();
            if (queryTerms.some((t) => tagLower.includes(t))) {
              const formatted = `#${tag}`;
              if (!tagMatch.includes(formatted)) {
                tagMatch.push(formatted);
                score += 5;
              }
            }
          }
        }

        // Check content (read cached content if available, else skip expensive reads)
        let snippet = "";
        if (score === 0 || titleMatch) {
          // Only read content if title matched or we need to check
          try {
            const content = await app.vault.cachedRead(file);
            const contentLower = content.toLowerCase();
            const allTermsMatch = queryTerms.every((t) => contentLower.includes(t));
            if (allTermsMatch) {
              score += 3;
              // Extract a snippet around the first match
              const firstTermIdx = contentLower.indexOf(queryTerms[0]);
              if (firstTermIdx >= 0) {
                const start = Math.max(0, firstTermIdx - 60);
                const end = Math.min(content.length, firstTermIdx + 120);
                snippet = (start > 0 ? "..." : "") +
                  content.slice(start, end).replace(/\n/g, " ").trim() +
                  (end < content.length ? "..." : "");
              }
            } else if (score === 0) {
              continue; // No match at all
            }
          } catch {
            if (score === 0) continue;
          }
        }

        if (score > 0) {
          results.push({ file, score, titleMatch, tagMatch, snippet });
        }
      }

      // Sort by score descending
      results.sort((a, b) => b.score - a.score);
      const topResults = results.slice(0, maxResults);

      if (topResults.length === 0) {
        return {
          content: `No notes found matching "${query}" in the vault (${files.length} notes searched).`,
        };
      }

      const lines: string[] = [
        `Found ${topResults.length} note(s) matching "${query}" (out of ${files.length} total):`,
        "",
      ];

      for (const r of topResults) {
        lines.push(`- **${r.file.path}**`);
        if (r.tagMatch.length > 0) {
          lines.push(`  Tags: ${r.tagMatch.join(", ")}`);
        }
        if (r.snippet) {
          lines.push(`  > ${r.snippet}`);
        }
        lines.push("");
      }

      return { content: lines.join("\n") };
    },
  };
}
