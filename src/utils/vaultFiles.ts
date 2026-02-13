/**
 * Vault file utilities for the @ file reference feature.
 *
 * Provides file listing and search for the autocomplete dropdown.
 */

import type { App, TFile } from "obsidian";

export interface VaultFileInfo {
  /** File name without extension */
  name: string;
  /** Full vault-relative path */
  path: string;
  /** File extension */
  extension: string;
  /** Last modification timestamp */
  mtime: number;
}

/**
 * Get all Markdown files from the vault, sorted by modification time (newest first).
 */
export function getVaultFiles(app: App): VaultFileInfo[] {
  const files = app.vault.getMarkdownFiles();
  return files
    .map((file: TFile) => ({
      name: file.basename,
      path: file.path,
      extension: file.extension,
      mtime: file.stat.mtime,
    }))
    .sort((a, b) => b.mtime - a.mtime);
}

/**
 * Get the active (currently focused) note, if any.
 */
export function getActiveNote(app: App): VaultFileInfo | null {
  const activeFile = app.workspace.getActiveFile();
  if (!activeFile || activeFile.extension !== "md") return null;
  return {
    name: activeFile.basename,
    path: activeFile.path,
    extension: activeFile.extension,
    mtime: activeFile.stat.mtime,
  };
}

/**
 * Simple fuzzy search: checks if query chars appear in order in the target.
 */
function fuzzyMatch(query: string, target: string): boolean {
  const lowerQuery = query.toLowerCase();
  const lowerTarget = target.toLowerCase();

  // Exact substring match first (fast path)
  if (lowerTarget.includes(lowerQuery)) return true;

  // Fuzzy: all query chars appear in order
  let qi = 0;
  for (let ti = 0; ti < lowerTarget.length && qi < lowerQuery.length; ti++) {
    if (lowerTarget[ti] === lowerQuery[qi]) qi++;
  }
  return qi === lowerQuery.length;
}

/**
 * Score a match for sorting (lower = better match).
 */
function matchScore(query: string, target: string): number {
  const lowerQuery = query.toLowerCase();
  const lowerTarget = target.toLowerCase();

  // Exact match = best
  if (lowerTarget === lowerQuery) return 0;
  // Starts with query = very good
  if (lowerTarget.startsWith(lowerQuery)) return 1;
  // Contains query as substring = good
  if (lowerTarget.includes(lowerQuery)) return 2;
  // Fuzzy match = ok
  return 3;
}

/**
 * Search vault files by query string with fuzzy matching.
 *
 * @param files All vault files
 * @param query Search query
 * @param limit Max results to return
 * @returns Filtered and sorted files
 */
export function searchVaultFiles(
  files: VaultFileInfo[],
  query: string,
  limit = 10
): VaultFileInfo[] {
  if (!query) {
    // No query — return most recent files
    return files.slice(0, limit);
  }

  return files
    .filter((f) => fuzzyMatch(query, f.name) || fuzzyMatch(query, f.path))
    .sort((a, b) => {
      const scoreA = matchScore(query, a.name);
      const scoreB = matchScore(query, b.name);
      if (scoreA !== scoreB) return scoreA - scoreB;
      return b.mtime - a.mtime; // Same score → most recent first
    })
    .slice(0, limit);
}

/**
 * Read a vault file's content by path.
 */
export async function readVaultFile(
  app: App,
  filePath: string
): Promise<string | null> {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (!file || !(file as TFile).stat) return null;
  try {
    return await app.vault.cachedRead(file as TFile);
  } catch {
    return null;
  }
}

/**
 * Expand all @[[filename]] references in a message text.
 *
 * Reads each referenced file and wraps its content in XML tags.
 *
 * @param text  Raw user message text
 * @param app   Obsidian App instance
 * @returns Expanded text with file contents prepended
 */
export async function expandFileReferences(
  text: string,
  app: App
): Promise<string> {
  // Match @[[filename]] or @[[path/to/filename]]
  const refPattern = /@\[\[([^\]]+)\]\]/g;
  const matches = [...text.matchAll(refPattern)];

  if (matches.length === 0) return text;

  const contextBlocks: string[] = [];
  let cleanedText = text;

  for (const match of matches) {
    const refName = match[1];

    // Try to find the file — multiple resolution strategies:
    // 1. Exact path (with or without .md)
    // 2. Basename match (for root-level short references)
    let filePath = refName;

    // If no extension, try adding .md
    if (!filePath.includes(".")) {
      filePath = filePath + ".md";
    }

    // Strategy 1: exact path match
    let file = app.vault.getAbstractFileByPath(filePath);

    // Strategy 2: try Obsidian's built-in link resolution (handles shortest-path matching)
    if (!file) {
      const resolved = app.metadataCache.getFirstLinkpathDest(refName, "");
      if (resolved) {
        file = resolved;
        filePath = resolved.path;
      }
    }

    // Strategy 3: fallback to basename search
    if (!file) {
      const allFiles = app.vault.getMarkdownFiles();
      const found = allFiles.find(
        (f: TFile) =>
          f.basename.toLowerCase() === refName.toLowerCase() ||
          f.path.toLowerCase() === filePath.toLowerCase()
      );
      if (found) {
        file = found;
        filePath = found.path;
      }
    }

    if (file && (file as TFile).stat) {
      try {
        const content = await app.vault.cachedRead(file as TFile);
        const MAX_CHARS = 50000; // ~50K chars limit per file
        const truncated = content.length > MAX_CHARS;
        const displayContent = truncated
          ? content.slice(0, MAX_CHARS) + `\n\n[... truncated, ${content.length - MAX_CHARS} more characters ...]`
          : content;

        contextBlocks.push(
          `<referenced_note title="${(file as TFile).basename}" path="${filePath}">\n${displayContent}\n</referenced_note>`
        );
      } catch {
        contextBlocks.push(
          `<referenced_note title="${refName}" path="${filePath}" error="Failed to read file" />`
        );
      }
    } else {
      contextBlocks.push(
        `<referenced_note title="${refName}" error="File not found in vault" />`
      );
    }

    // Remove the @[[...]] from the cleaned text
    cleanedText = cleanedText.replace(match[0], `[${refName}]`);
  }

  // Prepend context blocks before the cleaned message
  if (contextBlocks.length > 0) {
    return contextBlocks.join("\n\n") + "\n\n" + cleanedText;
  }

  return cleanedText;
}

/**
 * Expand @active reference to the currently active note.
 */
export async function expandActiveNoteReference(
  text: string,
  app: App
): Promise<string> {
  if (!text.includes("@active")) return text;

  const activeFile = app.workspace.getActiveFile();
  if (!activeFile || activeFile.extension !== "md") {
    return text.replace(/@active/g, "[no active note]");
  }

  try {
    const content = await app.vault.cachedRead(activeFile);
    const MAX_CHARS = 50000;
    const truncated = content.length > MAX_CHARS;
    const displayContent = truncated
      ? content.slice(0, MAX_CHARS) + `\n\n[... truncated ...]`
      : content;

    const contextBlock = `<active_note title="${activeFile.basename}" path="${activeFile.path}">\n${displayContent}\n</active_note>`;
    const cleanedText = text.replace(/@active/g, `[${activeFile.basename}]`);
    return contextBlock + "\n\n" + cleanedText;
  } catch {
    return text.replace(/@active/g, `[${activeFile.basename} — failed to read]`);
  }
}
