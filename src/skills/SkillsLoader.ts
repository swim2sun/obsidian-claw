/**
 * SkillsLoader — loads, validates, and formats skills from the vault.
 *
 * Ported from pi-mono/packages/coding-agent/src/core/skills.ts
 * Simplified for Obsidian:
 * - Only project-level skills (<vault>/.claw/skills/)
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
export const SKILLS_DIR = ".claw/skills";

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
 * Load all skills from a vault's .claw/skills/ directory.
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
 * @param skillDir  Absolute path to the skill directory (e.g., <vault>/.claw/skills/my-skill/)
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
    name: "create-note",
    description:
      "Create well-structured Obsidian Markdown notes with frontmatter, links, and tags.",
    body: `# Create Note

When creating Obsidian notes, follow these conventions:

## Structure

1. **YAML frontmatter** at the top:
   \`\`\`yaml
   ---
   title: Note Title
   date: YYYY-MM-DD
   tags: [tag1, tag2]
   aliases: [alternate name]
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
- Write in the vault's working directory unless a specific path is requested
- If creating multiple related notes, link them to each other`,
  },
  {
    name: "summarize",
    description:
      "Summarize long notes, documents, or multiple notes into concise, structured summaries.",
    body: `# Summarize

When summarizing notes or documents, follow this approach:

## Process

1. **Read** the source material in full using the read tool.
2. **Identify** the key themes, arguments, and takeaways.
3. **Create a structured summary** with:
   - A one-sentence TL;DR at the top
   - Key points as bullet points (5-10 items)
   - Important quotes or data points (if any)
   - Connections to other notes in the vault (use \`[[links]]\`)

## Output Format

\`\`\`markdown
---
title: "Summary: <Original Title>"
date: <today>
tags: [summary, <topic-tags>]
source: "[[Original Note]]"
---

## TL;DR
<One sentence summary>

## Key Points
- Point 1
- Point 2
- ...

## Important Details
<Quotes, data, or specifics worth remembering>

## Connections
- Related to [[Note A]] because...
- See also [[Note B]]
\`\`\`

## Guidelines

- Preserve the original meaning — don't add interpretation
- Aim for 20-30% of the original length
- Use the author's key terms and phrases
- If summarizing multiple notes, group by theme
- Always link back to the source note(s)`,
  },
  {
    name: "organize",
    description:
      "Organize vault notes by adding tags, links, restructuring content, and improving discoverability.",
    body: `# Organize

When organizing notes in the vault, follow this systematic approach:

## Process

1. **Survey** the target area — read the notes that need organizing.
2. **Assess** the current state:
   - Are there missing tags or inconsistent tagging?
   - Are notes properly linked to related notes?
   - Are there duplicate or overlapping notes that should be merged?
   - Is the folder structure logical?
3. **Plan** the changes before making them.
4. **Execute** using the edit tool for small changes, write for new index/MOC notes.

## Common Tasks

### Add Missing Frontmatter
Ensure every note has:
- \`title\` — clear, searchable name
- \`date\` — creation or last-updated date
- \`tags\` — relevant topic tags
- \`aliases\` — alternate names for easier linking

### Create Index / MOC (Map of Content)
For a collection of related notes, create an index note:
\`\`\`markdown
# Topic Name

## Overview
Brief description of this topic area.

## Notes
- [[Note 1]] — brief description
- [[Note 2]] — brief description
- [[Note 3]] — brief description

## Related Topics
- [[Other MOC]]
\`\`\`

### Link Related Notes
- Add \`[[wikilinks]]\` where concepts are mentioned
- Add "See also" sections at the end of notes
- Use \`[[note|display text]]\` for natural reading flow

### Tag Conventions
- Use lowercase, hyphenated tags: \`#project-management\`
- Use nested tags for hierarchies: \`#dev/python\`, \`#dev/rust\`
- Common top-level tags: \`#project\`, \`#reference\`, \`#idea\`, \`#person\`, \`#meeting\`

## Guidelines

- Don't move files without explaining the new structure
- Prefer links over folders for organization (links are more flexible)
- Keep tag vocabulary small and consistent
- Ask before merging or deleting notes`,
  },
  {
    name: "research",
    description:
      "Research a topic by reading vault notes, synthesizing information, and creating a structured research note.",
    body: `# Research

When researching a topic within the vault, follow this approach:

## Process

1. **Search the vault** — use bash to find relevant notes:
   \`\`\`
   grep -rl "keyword" . --include="*.md"
   \`\`\`
2. **Read** the most relevant notes found.
3. **Identify gaps** — what's covered vs. what's missing?
4. **Synthesize** the information into a research note.
5. **Link** to all source notes for traceability.

## Output Format

Create a research note:
\`\`\`markdown
---
title: "Research: <Topic>"
date: <today>
tags: [research, <topic-tags>]
status: draft | in-progress | complete
---

## Question / Goal
<What are we trying to understand or answer?>

## What We Know
<Synthesized findings from vault notes>
- From [[Note A]]: <key finding>
- From [[Note B]]: <key finding>

## Key Insights
1. <Insight synthesized across multiple notes>
2. <Insight>

## Open Questions
- <What's still unclear or needs more investigation?>

## Sources
- [[Note A]]
- [[Note B]]
- [[Note C]]
\`\`\`

## Guidelines

- Always cite which note information came from
- Distinguish between facts and interpretations
- Note contradictions between different sources
- Suggest concrete next steps for further research
- Create links bidirectionally (source notes should link back to research)`,
  },
  {
    name: "daily-review",
    description:
      "Review recent daily notes, extract action items, and create a weekly or periodic summary.",
    body: `# Daily Review

When reviewing daily notes and creating summaries:

## Process

1. **Find recent daily notes** — search the vault for daily notes from the target period:
   \`\`\`
   ls -la <daily-notes-folder>/
   \`\`\`
2. **Read** each daily note from the period.
3. **Extract and categorize**:
   - Completed tasks (checked items)
   - Open/pending tasks (unchecked items)
   - Key events or meetings
   - Ideas or insights worth following up
   - Mood/energy patterns (if tracked)
4. **Create a review note** with the summary.

## Output Format

\`\`\`markdown
---
title: "Review: <period>"
date: <today>
tags: [review, weekly]
---

## Period: <start date> — <end date>

## Accomplishments
- <What was completed this period>
- <Key outcomes or milestones>

## Pending / Carried Forward
- [ ] <Task that still needs attention>
- [ ] <Another pending item>

## Key Events & Meetings
- <Date>: <Event summary>

## Ideas & Insights
- <Interesting thought from [[Daily Note]]>

## Patterns & Reflections
<Any observations about productivity, focus, themes of the week>

## Next Week Focus
- [ ] <Priority 1>
- [ ] <Priority 2>
- [ ] <Priority 3>
\`\`\`

## Guidelines

- Don't just copy — synthesize and consolidate
- Carry forward incomplete tasks with context
- Highlight recurring themes or blockers
- Link back to specific daily notes for detail
- Keep the review actionable — end with clear next steps`,
  },
  {
    name: "analytics",
    description:
      "Query and analyze the user's note viewing habits, TODO completion stats, and activity patterns using the analytics database.",
    body: `# Analytics & Activity Insights

Use the \`claw\` tool with command "analytics" to answer questions about the user's Obsidian usage patterns. The tool accepts SQL SELECT queries (parameter name: \`query\`) against the Claw analytics database.

## Common Queries

### Note Viewing

**Recently viewed notes:**
\`\`\`sql
SELECT path, datetime(opened_at/1000, 'unixepoch', 'localtime') as opened,
       COALESCE(duration_ms/1000, 0) as seconds
FROM note_views ORDER BY opened_at DESC LIMIT 10
\`\`\`

**Most viewed notes (last 7 days):**
\`\`\`sql
SELECT path, COUNT(*) as views, SUM(COALESCE(duration_ms,0))/1000 as total_seconds
FROM note_views WHERE opened_at > (strftime('%s','now','-7 days')*1000)
GROUP BY path ORDER BY views DESC LIMIT 10
\`\`\`

**Notes not viewed in 30+ days (stale notes):**
\`\`\`sql
SELECT path, datetime(MAX(opened_at)/1000, 'unixepoch', 'localtime') as last_viewed
FROM note_views GROUP BY path
HAVING MAX(opened_at) < (strftime('%s','now','-30 days')*1000)
ORDER BY last_viewed ASC LIMIT 20
\`\`\`

**Daily activity pattern (views per hour):**
\`\`\`sql
SELECT strftime('%H', opened_at/1000, 'unixepoch', 'localtime') as hour,
       COUNT(*) as views
FROM note_views GROUP BY hour ORDER BY hour
\`\`\`

### TODO Tracking

**Today's completed TODOs:**
\`\`\`sql
SELECT path, task_text, datetime(timestamp/1000, 'unixepoch', 'localtime') as completed_at
FROM task_events WHERE event_type = 'completed'
  AND timestamp > (strftime('%s','now','start of day','localtime')*1000)
ORDER BY timestamp DESC
\`\`\`

**This week's TODO stats:**
\`\`\`sql
SELECT event_type, COUNT(*) as count
FROM task_events WHERE timestamp > (strftime('%s','now','-7 days')*1000)
GROUP BY event_type
\`\`\`

**Completion rate trend (last 7 days):**
\`\`\`sql
SELECT strftime('%Y-%m-%d', timestamp/1000, 'unixepoch', 'localtime') as day,
       SUM(CASE WHEN event_type='completed' THEN 1 ELSE 0 END) as completed,
       SUM(CASE WHEN event_type='created' THEN 1 ELSE 0 END) as created
FROM task_events WHERE timestamp > (strftime('%s','now','-7 days')*1000)
GROUP BY day ORDER BY day
\`\`\`

### General Activity

**Activity overview (events per day):**
\`\`\`sql
SELECT strftime('%Y-%m-%d', timestamp/1000, 'unixepoch', 'localtime') as day,
       type, COUNT(*) as count
FROM events WHERE timestamp > (strftime('%s','now','-7 days')*1000)
GROUP BY day, type ORDER BY day DESC
\`\`\`

## Guidelines

- Always use \`datetime(timestamp/1000, 'unixepoch', 'localtime')\` to display human-readable timestamps
- Use \`strftime('%s','now','-N days')*1000\` for date arithmetic (timestamps are in milliseconds)
- Present results in a clear, human-friendly format — not raw SQL output
- Proactively offer insights (e.g., "You've been focusing heavily on project X this week")
- When asked about productivity, combine note_views and task_events data
- For "what did I do today/this week" questions, query both tables and synthesize`,
  },
];

/**
 * Install default skills into a vault's .claw/skills/ directory.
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
