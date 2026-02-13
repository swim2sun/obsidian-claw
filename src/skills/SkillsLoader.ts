/**
 * SkillsLoader — loads, validates, and formats skills from the vault.
 *
 * Ported from pi-mono/packages/coding-agent/src/core/skills.ts
 * Simplified for Obsidian:
 * - Only project-level skills (<vault>/.pi/skills/)
 * - No .gitignore support (vault skills dirs are small & user-curated)
 * - Uses Node.js fs (same as other tools — we're desktop-only for this)
 */

import type {
  Skill,
  SkillFrontmatter,
  SkillDiagnostic,
  LoadSkillsResult,
} from "./types";

// ─── Constants ────────────────────────────────────────────────────────────

/** Skills directory relative to vault root */
export const SKILLS_DIR = ".pi/skills";

/** Max name length per Agent Skills spec */
const MAX_NAME_LENGTH = 64;

/** Max description length per Agent Skills spec */
const MAX_DESCRIPTION_LENGTH = 1024;

// ─── Frontmatter Parsing ──────────────────────────────────────────────────

/**
 * Parse YAML frontmatter from a Markdown string.
 * Minimal implementation — no external yaml dependency needed.
 * Handles the simple key: value format used in skill files.
 */
function parseFrontmatter(content: string): {
  frontmatter: SkillFrontmatter;
  body: string;
} {
  const normalized = content.replace(/\r\n/g, "\n");

  if (!normalized.startsWith("---")) {
    return { frontmatter: {}, body: normalized };
  }

  const endIndex = normalized.indexOf("\n---", 3);
  if (endIndex === -1) {
    return { frontmatter: {}, body: normalized };
  }

  const yamlString = normalized.slice(4, endIndex);
  const body = normalized.slice(endIndex + 4).trim();

  // Parse simple YAML (key: value pairs)
  const frontmatter: SkillFrontmatter = {};
  for (const line of yamlString.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;

    const key = trimmed.slice(0, colonIdx).trim();
    let value: string | boolean = trimmed.slice(colonIdx + 1).trim();

    // Remove surrounding quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    // Parse booleans
    if (value === "true") {
      frontmatter[key] = true;
    } else if (value === "false") {
      frontmatter[key] = false;
    } else {
      frontmatter[key] = value;
    }
  }

  return { frontmatter, body };
}

/**
 * Strip frontmatter from content, returning only the body.
 */
export function stripFrontmatter(content: string): string {
  return parseFrontmatter(content).body;
}

// ─── Validation ───────────────────────────────────────────────────────────

/**
 * Validate skill name per Agent Skills spec.
 */
function validateName(name: string, parentDirName: string): string[] {
  const errors: string[] = [];

  if (name !== parentDirName) {
    errors.push(
      `name "${name}" does not match parent directory "${parentDirName}"`
    );
  }

  if (name.length > MAX_NAME_LENGTH) {
    errors.push(
      `name exceeds ${MAX_NAME_LENGTH} characters (${name.length})`
    );
  }

  if (!/^[a-z0-9-]+$/.test(name)) {
    errors.push(
      `name contains invalid characters (must be lowercase a-z, 0-9, hyphens only)`
    );
  }

  if (name.startsWith("-") || name.endsWith("-")) {
    errors.push(`name must not start or end with a hyphen`);
  }

  if (name.includes("--")) {
    errors.push(`name must not contain consecutive hyphens`);
  }

  return errors;
}

/**
 * Validate description per Agent Skills spec.
 */
function validateDescription(description: string | undefined): string[] {
  const errors: string[] = [];

  if (!description || description.trim() === "") {
    errors.push("description is required");
  } else if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.push(
      `description exceeds ${MAX_DESCRIPTION_LENGTH} characters (${description.length})`
    );
  }

  return errors;
}

// ─── Loading ──────────────────────────────────────────────────────────────

/**
 * Load a single skill from a Markdown file.
 */
function loadSkillFromFile(
  filePath: string,
  fs: typeof import("node:fs"),
  path: typeof import("node:path")
): { skill: Skill | null; diagnostics: SkillDiagnostic[] } {
  const diagnostics: SkillDiagnostic[] = [];

  try {
    const rawContent = fs.readFileSync(filePath, "utf-8");
    const { frontmatter } = parseFrontmatter(rawContent);
    const skillDir = path.dirname(filePath);
    const parentDirName = path.basename(skillDir);

    // Validate description
    const descErrors = validateDescription(frontmatter.description);
    for (const error of descErrors) {
      diagnostics.push({ type: "warning", message: error, path: filePath });
    }

    // Use name from frontmatter, or fall back to parent directory name
    const name = (frontmatter.name as string) || parentDirName;

    // Validate name
    const nameErrors = validateName(name, parentDirName);
    for (const error of nameErrors) {
      diagnostics.push({ type: "warning", message: error, path: filePath });
    }

    // Skip if description is completely missing
    if (!frontmatter.description || frontmatter.description.trim() === "") {
      return { skill: null, diagnostics };
    }

    return {
      skill: {
        name,
        description: frontmatter.description as string,
        filePath,
        baseDir: skillDir,
        source: "project",
        disableModelInvocation:
          frontmatter["disable-model-invocation"] === true,
      },
      diagnostics,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "failed to parse skill file";
    diagnostics.push({ type: "warning", message, path: filePath });
    return { skill: null, diagnostics };
  }
}

/**
 * Load skills from a directory.
 *
 * Discovery rules (same as pi-mono):
 * - Root level: any .md file
 * - Subdirectories (recursive): only SKILL.md files
 */
function loadSkillsFromDirInternal(
  dir: string,
  includeRootFiles: boolean,
  fs: typeof import("node:fs"),
  path: typeof import("node:path")
): LoadSkillsResult {
  const skills: Skill[] = [];
  const diagnostics: SkillDiagnostic[] = [];

  if (!fs.existsSync(dir)) {
    return { skills, diagnostics };
  }

  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      // Skip hidden files/dirs
      if (entry.name.startsWith(".")) continue;
      // Skip node_modules
      if (entry.name === "node_modules") continue;

      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        // Recurse into subdirectories (only look for SKILL.md)
        const subResult = loadSkillsFromDirInternal(
          fullPath,
          false,
          fs,
          path
        );
        skills.push(...subResult.skills);
        diagnostics.push(...subResult.diagnostics);
        continue;
      }

      if (!entry.isFile()) continue;

      const isRootMd = includeRootFiles && entry.name.endsWith(".md");
      const isSkillMd = !includeRootFiles && entry.name === "SKILL.md";
      if (!isRootMd && !isSkillMd) continue;

      const result = loadSkillFromFile(fullPath, fs, path);
      if (result.skill) {
        skills.push(result.skill);
      }
      diagnostics.push(...result.diagnostics);
    }
  } catch {
    // Directory not readable — silently skip
  }

  return { skills, diagnostics };
}

/**
 * Load all skills from a vault's .pi/skills/ directory.
 *
 * @param vaultPath Absolute path to the vault root
 * @param disabledSkills Names of skills to exclude
 * @returns Loaded skills and diagnostics
 */
export function loadSkills(
  vaultPath: string,
  disabledSkills: string[] = []
): LoadSkillsResult {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");

  const skillsDir = path.join(vaultPath, SKILLS_DIR);
  const result = loadSkillsFromDirInternal(skillsDir, true, fs, path);

  // Deduplicate by name (first wins)
  const skillMap = new Map<string, Skill>();
  const collisionDiagnostics: SkillDiagnostic[] = [];

  for (const skill of result.skills) {
    const existing = skillMap.get(skill.name);
    if (existing) {
      collisionDiagnostics.push({
        type: "collision",
        message: `name "${skill.name}" collision — keeping ${existing.filePath}, ignoring ${skill.filePath}`,
        path: skill.filePath,
      });
    } else {
      skillMap.set(skill.name, skill);
    }
  }

  // Filter out disabled skills
  const disabledSet = new Set(disabledSkills);
  const activeSkills = Array.from(skillMap.values()).filter(
    (s) => !disabledSet.has(s.name)
  );

  return {
    skills: activeSkills,
    diagnostics: [...result.diagnostics, ...collisionDiagnostics],
  };
}

// ─── System Prompt Formatting ─────────────────────────────────────────────

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Format skills for inclusion in a system prompt.
 * Uses XML format per Agent Skills standard.
 *
 * Skills with disableModelInvocation=true are excluded from the prompt
 * (they can only be invoked explicitly via /skill:name commands).
 *
 * Ported directly from pi-mono/packages/coding-agent/src/core/skills.ts
 */
export function formatSkillsForPrompt(skills: Skill[]): string {
  const visibleSkills = skills.filter((s) => !s.disableModelInvocation);

  if (visibleSkills.length === 0) {
    return "";
  }

  const lines = [
    "\n\nThe following skills provide specialized instructions for specific tasks.",
    "Use the read tool to load a skill's file when the task matches its description.",
    "When a skill file references a relative path, resolve it against the skill directory (parent of SKILL.md / dirname of the path) and use that absolute path in tool commands.",
    "",
    "<available_skills>",
  ];

  for (const skill of visibleSkills) {
    lines.push("  <skill>");
    lines.push(`    <name>${escapeXml(skill.name)}</name>`);
    lines.push(
      `    <description>${escapeXml(skill.description)}</description>`
    );
    lines.push(`    <location>${escapeXml(skill.filePath)}</location>`);
    lines.push("  </skill>");
  }

  lines.push("</available_skills>");

  return lines.join("\n");
}

// ─── Skill Command Expansion ──────────────────────────────────────────────

/**
 * Expand a `/skill:name args` command into full skill content wrapped in XML.
 *
 * Ported from pi-mono/packages/coding-agent/src/core/agent-session.ts
 * (_expandSkillCommand method).
 *
 * @param text  The raw user input text
 * @param skills  Available skills
 * @returns Expanded text, or original text if not a skill command
 */
export function expandSkillCommand(text: string, skills: Skill[]): string {
  if (!text.startsWith("/skill:")) return text;

  const spaceIndex = text.indexOf(" ");
  const skillName =
    spaceIndex === -1 ? text.slice(7) : text.slice(7, spaceIndex);
  const args = spaceIndex === -1 ? "" : text.slice(spaceIndex + 1).trim();

  const skill = skills.find((s) => s.name === skillName);
  if (!skill) return text; // Unknown skill, pass through

  try {
    const fs = require("node:fs") as typeof import("node:fs");
    const content = fs.readFileSync(skill.filePath, "utf-8");
    const body = stripFrontmatter(content).trim();
    const skillBlock = `<skill name="${skill.name}" location="${skill.filePath}">\nReferences are relative to ${skill.baseDir}.\n\n${body}\n</skill>`;
    return args ? `${skillBlock}\n\n${args}` : skillBlock;
  } catch {
    // File read failed — return original text
    return text;
  }
}

/**
 * Create a skill template file at the given path.
 *
 * @param skillDir  Absolute path to the skill directory (e.g., <vault>/.pi/skills/my-skill/)
 * @param name      Skill name
 * @param description  Skill description
 */
export function createSkillTemplate(
  skillDir: string,
  name: string,
  description: string
): void {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");

  // Ensure directory exists
  fs.mkdirSync(skillDir, { recursive: true });

  const filePath = path.join(skillDir, "SKILL.md");
  const content = `---
name: ${name}
description: ${description}
---

# ${name}

Add your skill instructions here. The agent will read this file when the task
matches the description above.

## Guidelines

- Use relative paths (resolved against this skill's directory)
- Be specific about the steps the agent should follow
- Include any relevant context or constraints
`;

  fs.writeFileSync(filePath, content, "utf-8");
}
