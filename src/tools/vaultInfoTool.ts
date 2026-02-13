/**
 * Vault Info Tool — provides metadata about the Obsidian vault.
 *
 * Supports sub-commands:
 * - "tags": List all tags used across notes, with counts
 * - "links": Show links and backlinks for a specific note
 * - "structure": Show the vault folder structure
 * - "recent": Show recently modified notes
 */

import type { App, TFile, TFolder } from "obsidian";
import type { ToolDefinition } from "./types";

export function createVaultInfoTool(app: App): ToolDefinition {
  return {
    name: "vault_info",
    label: "Vault Info",
    description:
      "Get metadata about the Obsidian vault. Supports these commands:\n" +
      '- "tags" — List all tags used across notes with counts\n' +
      '- "links <path>" — Show outgoing links and backlinks for a note\n' +
      '- "structure [path]" — Show folder structure (optionally rooted at path)\n' +
      '- "recent [count]" — Show recently modified notes (default: 10)',
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description:
            'Sub-command: "tags", "links", "structure", or "recent"',
        },
        path: {
          type: "string",
          description: 'File path (required for "links", optional for "structure")',
        },
        count: {
          type: "integer",
          description: 'Number of items to return (for "recent" and "tags", default: 20)',
        },
      },
      required: ["command"],
    },
    execute: async (params) => {
      const command = (params.command as string || "").trim().toLowerCase();
      const filePath = (params.path as string) || "";
      const count = Math.min(Math.max((params.count as number) || 20, 1), 100);

      switch (command) {
        case "tags":
          return handleTags(app, count);
        case "links":
          return handleLinks(app, filePath);
        case "structure":
          return handleStructure(app, filePath);
        case "recent":
          return handleRecent(app, count);
        default:
          return {
            content: `Unknown command "${command}". Use: tags, links, structure, or recent.`,
            isError: true,
          };
      }
    },
  };
}

// ─── Tags ──────────────────────────────────────────────────────────────

function handleTags(app: App, count: number) {
  const tagCounts = new Map<string, number>();
  const files = app.vault.getMarkdownFiles();

  for (const file of files) {
    const cache = app.metadataCache.getFileCache(file);
    if (!cache) continue;

    // Inline tags
    if (cache.tags) {
      for (const tag of cache.tags) {
        const name = tag.tag;
        tagCounts.set(name, (tagCounts.get(name) || 0) + 1);
      }
    }

    // Frontmatter tags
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

// ─── Links ─────────────────────────────────────────────────────────────

function handleLinks(app: App, filePath: string) {
  if (!filePath) {
    return { content: 'Error: "path" is required for the "links" command.', isError: true };
  }

  // Resolve the file
  let resolvedPath = filePath;
  if (!resolvedPath.endsWith(".md")) resolvedPath += ".md";

  const file = app.vault.getAbstractFileByPath(resolvedPath) as TFile | null;
  if (!file) {
    // Try link resolution
    const resolved = app.metadataCache.getFirstLinkpathDest(filePath, "");
    if (!resolved) {
      return { content: `File not found: ${filePath}`, isError: true };
    }
    resolvedPath = resolved.path;
  }

  const cache = app.metadataCache.getFileCache(
    file || (app.vault.getAbstractFileByPath(resolvedPath) as TFile)
  );

  // Outgoing links
  const outgoing: string[] = [];
  if (cache?.links) {
    for (const link of cache.links) {
      const dest = app.metadataCache.getFirstLinkpathDest(link.link, resolvedPath);
      outgoing.push(dest ? dest.path : `${link.link} (unresolved)`);
    }
  }

  // Backlinks (notes that link to this file)
  const backlinks: string[] = [];
  const allFiles = app.vault.getMarkdownFiles();
  const targetBasename = resolvedPath.replace(/\.md$/, "");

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

// ─── Structure ─────────────────────────────────────────────────────────

function handleStructure(app: App, rootPath: string) {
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
      // Folders first, then files
      const aIsFolder = "children" in a ? 0 : 1;
      const bIsFolder = "children" in b ? 0 : 1;
      if (aIsFolder !== bIsFolder) return aIsFolder - bIsFolder;
      return a.name.localeCompare(b.name);
    });

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.name.startsWith(".")) continue; // Skip hidden
      if (fileCount > maxFiles) {
        lines.push(`${prefix}... (truncated, ${maxFiles}+ items)`);
        return;
      }

      const isLast = i === children.length - 1;
      const connector = isLast ? "└── " : "├── ";
      const childPrefix = isLast ? "    " : "│   ";

      if ("children" in child) {
        const folder = child as TFolder;
        const count = folder.children.length;
        lines.push(`${prefix}${connector}${folder.name}/ (${count})`);
        walk(folder, depth + 1, prefix + childPrefix);
      } else {
        lines.push(`${prefix}${connector}${child.name}`);
        fileCount++;
      }
    }
  }

  const displayRoot = rootPath || "/";
  lines.push(`Vault structure: ${displayRoot}`);
  lines.push("");

  if ("children" in root) {
    walk(root as TFolder, 0, "");
  } else {
    lines.push(`${root.name} (file)`);
  }

  return { content: lines.join("\n") };
}

// ─── Recent ────────────────────────────────────────────────────────────

function handleRecent(app: App, count: number) {
  const files = app.vault.getMarkdownFiles();

  const sorted = files
    .sort((a, b) => b.stat.mtime - a.stat.mtime)
    .slice(0, count);

  const lines = [
    `Recently modified notes (${sorted.length}):`,
    "",
  ];

  for (const file of sorted) {
    const date = new Date(file.stat.mtime);
    const dateStr = date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const size = file.stat.size < 1024
      ? `${file.stat.size}B`
      : `${(file.stat.size / 1024).toFixed(1)}KB`;
    lines.push(`- ${file.path}  (${dateStr}, ${size})`);
  }

  return { content: lines.join("\n") };
}
