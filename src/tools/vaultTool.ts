/**
 * Vault Tool — unified tool for searching and querying Obsidian vault metadata.
 *
 * Merges the previous vault_search and vault_info tools into a single tool with sub-commands:
 * - search: Search notes by content, title, or tags
 * - tags: List all tags with counts
 * - links: Show outgoing links and backlinks for a note
 * - structure: Show folder structure
 * - recent: Show recently modified notes
 */

import type { App, TFile, TFolder } from "obsidian";
import type { ToolDefinition, ToolResult } from "./types";

export function createVaultTool(app: App): ToolDefinition {
  return {
    name: "vault",
    label: "Vault",
    description:
      "Search and query the Obsidian vault. Sub-commands:\n" +
      '- "search" — Search notes by content, title, or tags. Requires `query`.\n' +
      '- "tags" — List all tags used across notes with counts.\n' +
      '- "links" — Show outgoing links and backlinks for a note. Requires `path`.\n' +
      '- "structure" — Show folder structure (optionally rooted at `path`).\n' +
      '- "recent" — Show recently modified notes.\n' +
      "ALWAYS prefer this tool over bash for finding and exploring notes.",
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: 'Sub-command: "search", "tags", "links", "structure", or "recent"',
        },
        query: {
          type: "string",
          description: 'Search query (for "search" command) — matches titles, content, tags, frontmatter',
        },
        path: {
          type: "string",
          description: 'File path (required for "links", optional for "structure")',
        },
        count: {
          type: "integer",
          description: "Max results to return (default: 10 for search, 20 for tags/recent)",
        },
      },
      required: ["command"],
    },
    execute: async (params): Promise<ToolResult> => {
      const command = (params.command as string || "").trim().toLowerCase();

      switch (command) {
        case "search":
          return handleSearch(app, params);
        case "tags":
          return handleTags(app, Math.min(Math.max((params.count as number) || 20, 1), 100));
        case "links":
          return handleLinks(app, (params.path as string) || "");
        case "structure":
          return handleStructure(app, (params.path as string) || "");
        case "recent":
          return handleRecent(app, Math.min(Math.max((params.count as number) || 10, 1), 100));
        default:
          return {
            content: `Unknown vault command "${command}". Use: search, tags, links, structure, or recent.`,
            isError: true,
          };
      }
    },
  };
}

// ─── Search ─────────────────────────────────────────────────────────────

async function handleSearch(app: App, params: Record<string, unknown>): Promise<ToolResult> {
  const query = (params.query as string || "").trim();
  if (!query) {
    return { content: 'Error: "query" is required for the search command.', isError: true };
  }

  const maxResults = Math.min(Math.max((params.count as number) || 10, 1), 30);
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

    let snippet = "";
    if (score === 0 || titleMatch) {
      try {
        const content = await app.vault.cachedRead(file);
        const contentLower = content.toLowerCase();
        const allTermsMatch = queryTerms.every((t) => contentLower.includes(t));
        if (allTermsMatch) {
          score += 3;
          const firstTermIdx = contentLower.indexOf(queryTerms[0]);
          if (firstTermIdx >= 0) {
            const start = Math.max(0, firstTermIdx - 60);
            const end = Math.min(content.length, firstTermIdx + 120);
            snippet = (start > 0 ? "..." : "") +
              content.slice(start, end).replace(/\n/g, " ").trim() +
              (end < content.length ? "..." : "");
          }
        } else if (score === 0) {
          continue;
        }
      } catch {
        if (score === 0) continue;
      }
    }

    if (score > 0) {
      results.push({ file, score, titleMatch, tagMatch, snippet });
    }
  }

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
}

// ─── Tags ───────────────────────────────────────────────────────────────

function handleTags(app: App, count: number): ToolResult {
  const tagCounts = new Map<string, number>();
  const files = app.vault.getMarkdownFiles();

  for (const file of files) {
    const cache = app.metadataCache.getFileCache(file);
    if (!cache) continue;

    if (cache.tags) {
      for (const tag of cache.tags) {
        tagCounts.set(tag.tag, (tagCounts.get(tag.tag) || 0) + 1);
      }
    }
    if (cache.frontmatter?.tags) {
      const fmTags: string[] = Array.isArray(cache.frontmatter.tags)
        ? cache.frontmatter.tags
        : [cache.frontmatter.tags];
      for (const tag of fmTags) {
        const name = `#${tag}`;
        tagCounts.set(name, (tagCounts.get(name) || 0) + 1);
      }
    }
  }

  if (tagCounts.size === 0) {
    return { content: "No tags found in the vault." };
  }

  const sorted = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count);

  const lines = [
    `Tags in vault (${tagCounts.size} total, showing top ${sorted.length}):`,
    "",
    ...sorted.map(([tag, cnt]) => `- ${tag} (${cnt} note${cnt > 1 ? "s" : ""})`),
  ];

  return { content: lines.join("\n") };
}

// ─── Links ──────────────────────────────────────────────────────────────

function handleLinks(app: App, filePath: string): ToolResult {
  if (!filePath) {
    return { content: 'Error: "path" is required for the "links" command.', isError: true };
  }

  let resolvedPath = filePath;
  if (!resolvedPath.endsWith(".md")) resolvedPath += ".md";

  const file = app.vault.getAbstractFileByPath(resolvedPath) as TFile | null;
  if (!file) {
    const resolved = app.metadataCache.getFirstLinkpathDest(filePath, "");
    if (!resolved) {
      return { content: `File not found: ${filePath}`, isError: true };
    }
    resolvedPath = resolved.path;
  }

  const cache = app.metadataCache.getFileCache(
    file || (app.vault.getAbstractFileByPath(resolvedPath) as TFile)
  );

  const outgoing: string[] = [];
  if (cache?.links) {
    for (const link of cache.links) {
      const dest = app.metadataCache.getFirstLinkpathDest(link.link, resolvedPath);
      outgoing.push(dest ? dest.path : `${link.link} (unresolved)`);
    }
  }

  const backlinks: string[] = [];
  const allFiles = app.vault.getMarkdownFiles();
  for (const f of allFiles) {
    if (f.path === resolvedPath) continue;
    const fCache = app.metadataCache.getFileCache(f);
    if (!fCache?.links) continue;
    for (const link of fCache.links) {
      const dest = app.metadataCache.getFirstLinkpathDest(link.link, f.path);
      if (dest && dest.path === resolvedPath) {
        backlinks.push(f.path);
        break;
      }
    }
  }

  const lines = [`Links for **${resolvedPath}**:`, ""];
  lines.push(`**Outgoing links** (${outgoing.length}):`);
  if (outgoing.length === 0) lines.push("  (none)");
  else outgoing.forEach((l) => lines.push(`  - ${l}`));
  lines.push("");
  lines.push(`**Backlinks** (${backlinks.length}):`);
  if (backlinks.length === 0) lines.push("  (none)");
  else backlinks.forEach((l) => lines.push(`  - ${l}`));

  return { content: lines.join("\n") };
}

// ─── Structure ──────────────────────────────────────────────────────────

function handleStructure(app: App, rootPath: string): ToolResult {
  const root = rootPath
    ? app.vault.getAbstractFileByPath(rootPath)
    : app.vault.getRoot();

  if (!root) {
    return { content: `Path not found: ${rootPath}`, isError: true };
  }

  const lines: string[] = [];
  const maxDepth = 4;
  const maxFiles = 200;
  let fileCount = 0;

  function walk(folder: TFolder, depth: number, prefix: string) {
    if (depth > maxDepth || fileCount > maxFiles) return;
    const children = [...folder.children].sort((a, b) => {
      const aIsFolder = "children" in a ? 0 : 1;
      const bIsFolder = "children" in b ? 0 : 1;
      if (aIsFolder !== bIsFolder) return aIsFolder - bIsFolder;
      return a.name.localeCompare(b.name);
    });

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.name.startsWith(".")) continue;
      if (fileCount > maxFiles) {
        lines.push(`${prefix}... (truncated, ${maxFiles}+ items)`);
        return;
      }
      const isLast = i === children.length - 1;
      const connector = isLast ? "└── " : "├── ";
      const childPrefix = isLast ? "    " : "│   ";

      if ("children" in child) {
        const f = child as TFolder;
        lines.push(`${prefix}${connector}${f.name}/ (${f.children.length})`);
        walk(f, depth + 1, prefix + childPrefix);
      } else {
        lines.push(`${prefix}${connector}${child.name}`);
        fileCount++;
      }
    }
  }

  lines.push(`Vault structure: ${rootPath || "/"}`);
  lines.push("");
  if ("children" in root) {
    walk(root as TFolder, 0, "");
  } else {
    lines.push(`${root.name} (file)`);
  }

  return { content: lines.join("\n") };
}

// ─── Recent ─────────────────────────────────────────────────────────────

function handleRecent(app: App, count: number): ToolResult {
  const sorted = app.vault.getMarkdownFiles()
    .sort((a, b) => b.stat.mtime - a.stat.mtime)
    .slice(0, count);

  const lines = [`Recently modified notes (${sorted.length}):`, ""];
  for (const file of sorted) {
    const date = new Date(file.stat.mtime);
    const dateStr = date.toLocaleString(undefined, {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    });
    const size = file.stat.size < 1024
      ? `${file.stat.size}B`
      : `${(file.stat.size / 1024).toFixed(1)}KB`;
    lines.push(`- ${file.path}  (${dateStr}, ${size})`);
  }

  return { content: lines.join("\n") };
}
