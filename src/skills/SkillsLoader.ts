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
 * @param body      Optional body content (if not provided, uses a generic template)
 */
export function createSkillTemplate(
  skillDir: string,
  name: string,
  description: string,
  body?: string
): void {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");

  // Ensure directory exists
  fs.mkdirSync(skillDir, { recursive: true });

  const filePath = path.join(skillDir, "SKILL.md");

  const defaultBody = `# ${name}

Add your skill instructions here. The agent will read this file when the task
matches the description above.

## Guidelines

- Use relative paths (resolved against this skill's directory)
- Be specific about the steps the agent should follow
- Include any relevant context or constraints`;

  const content = `---
name: ${name}
description: ${description}
---

${body || defaultBody}
`;

  fs.writeFileSync(filePath, content, "utf-8");
}

// ─── Default Skills ───────────────────────────────────────────────────────

interface DefaultSkillDef {
  name: string;
  description: string;
  body: string;
}

const DEFAULT_SKILLS: DefaultSkillDef[] = [
  {
    name: "refactor",
    description:
      "Refactor code for improved readability, maintainability, and performance.",
    body: `# Refactor

When refactoring code, follow these steps:

1. **Read** the target file(s) first to understand the current implementation.
2. **Identify code smells**: duplication, overly long functions, unclear names, deep nesting, tight coupling.
3. **Plan changes**: decide on the approach before editing. Prefer small, incremental transformations.
4. **Apply changes** using the edit tool for surgical replacements.
5. **Verify** the refactored code preserves the original behavior.

## Principles

- Prefer pure functions and clear data flow
- Extract repeated logic into named helpers
- Use descriptive variable and function names
- Keep functions short (< 30 lines is a good target)
- Reduce nesting depth — use early returns or guard clauses
- Move magic numbers and strings into named constants
- Ensure no regressions: behavior must remain the same`,
  },
  {
    name: "review",
    description:
      "Review code and provide actionable feedback on quality, bugs, and improvements.",
    body: `# Code Review

When reviewing code, provide structured, actionable feedback:

## Process

1. **Read** the file(s) to review in full.
2. **Summarize** what the code does in 1-2 sentences.
3. **Analyze** the following dimensions:
   - **Correctness**: Are there logic errors, off-by-one bugs, unhandled edge cases?
   - **Readability**: Is the code clear? Are names descriptive? Is the structure easy to follow?
   - **Performance**: Any unnecessary allocations, O(n^2) loops, or blocking calls?
   - **Security**: Input validation? SQL injection? XSS? Secret exposure?
   - **Maintainability**: Is it easy to modify? Are there hard-coded values?
4. **List issues** as bullet points with severity (critical / warning / nit).
5. **Suggest fixes** — provide concrete code snippets when possible.

## Output Format

\`\`\`
## Summary
<what the code does>

## Issues
- [critical] <description> → <suggested fix>
- [warning] <description> → <suggested fix>
- [nit] <description> → <suggested fix>

## Overall
<brief verdict and next steps>
\`\`\``,
  },
  {
    name: "create-note",
    description:
      "Create well-structured Obsidian Markdown notes with frontmatter and links.",
    body: `# Create Note

When creating Obsidian notes, follow these conventions:

## Structure

1. **YAML frontmatter** at the top:
   \`\`\`yaml
   ---
   title: Note Title
   date: YYYY-MM-DD
   tags: [tag1, tag2]
   ---
   \`\`\`

2. **Heading hierarchy**: Use \`# H1\` for the title (matching frontmatter), \`## H2\` for sections, \`### H3\` for subsections.

3. **Internal links**: Use \`[[Other Note]]\` to link to other notes in the vault. Use \`[[Note|display text]]\` for custom link text.

4. **Tags**: Use \`#tag\` inline or in frontmatter array. Prefer frontmatter for primary tags, inline for contextual.

5. **Code blocks**: Always specify the language for syntax highlighting.

6. **Lists**: Use \`-\` for unordered lists, \`1.\` for ordered lists. Nest with 2 or 4 spaces.

## Guidelines

- Keep notes atomic — one concept per note (Zettelkasten-style)
- Use clear, searchable titles
- Add a brief summary at the top of longer notes
- Link to related notes at the bottom in a "See also" section
- Write in the vault's working directory unless a specific path is requested`,
  },
  {
    name: "explain",
    description:
      "Explain code, concepts, or errors step by step with clear examples.",
    body: `# Explain

When explaining something, follow this approach:

## Process

1. **Read** the relevant code or context first.
2. **Start with the big picture** — what does this code/concept do at a high level?
3. **Break it down** step by step:
   - Walk through the execution flow
   - Explain key decisions and trade-offs
   - Highlight important patterns or idioms used
4. **Use analogies** when explaining abstract concepts.
5. **Provide examples** — show inputs and expected outputs.
6. **Summarize** the key takeaway.

## For Error Explanations

1. Quote the exact error message
2. Explain what the error means in plain language
3. Identify the root cause in the code
4. Provide a fix with a code snippet
5. Explain how to prevent it in the future

## Style

- Use clear, concise language
- Avoid jargon unless explaining it
- Use code blocks with comments for code walkthroughs
- Keep paragraphs short (2-3 sentences max)`,
  },
  {
    name: "debug",
    description:
      "Systematically debug issues by analyzing code, errors, and runtime behavior.",
    body: `# Debug

When debugging an issue, follow this systematic approach:

## Process

1. **Reproduce**: Understand the expected vs. actual behavior. Read relevant files.
2. **Gather evidence**:
   - Read error messages and stack traces
   - Check logs using bash (\`grep\`, \`tail\`, etc.)
   - Read the code around the suspected area
3. **Form hypotheses**: List 2-3 possible causes ranked by likelihood.
4. **Test hypotheses** one at a time:
   - Add targeted logging via edit if needed
   - Run specific commands to verify state
   - Check edge cases and boundary conditions
5. **Fix**: Apply the minimal change that addresses the root cause.
6. **Verify**: Confirm the fix resolves the issue and doesn't introduce regressions.

## Common Checks

- Are all variables initialized before use?
- Are async operations properly awaited?
- Are error cases handled (null, undefined, empty array)?
- Are types correct (string vs number, etc.)?
- Are file paths correct (relative vs absolute)?
- Are environment variables set?
- Are dependencies installed and at the right version?

## Anti-Patterns to Avoid

- Don't guess — gather evidence first
- Don't change multiple things at once — isolate variables
- Don't ignore warnings or deprecation notices
- Don't assume — verify every assumption`,
  },
];

/**
 * Install default skills into a vault's .pi/skills/ directory.
 * Only creates skills that don't already exist.
 *
 * @param vaultPath  Absolute path to the vault root
 * @returns Number of skills created
 */
export function installDefaultSkills(vaultPath: string): number {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");

  const skillsDir = path.join(vaultPath, SKILLS_DIR);
  let created = 0;

  for (const def of DEFAULT_SKILLS) {
    const skillDir = path.join(skillsDir, def.name);
    const skillFile = path.join(skillDir, "SKILL.md");

    // Skip if skill already exists
    if (fs.existsSync(skillFile)) continue;

    createSkillTemplate(skillDir, def.name, def.description, def.body);
    created++;
  }

  return created;
}
