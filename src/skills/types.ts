/**
 * Skills types — ported from pi-mono/packages/coding-agent/src/core/skills.ts
 *
 * Skills are Markdown files with YAML frontmatter that provide specialized
 * instructions for specific tasks. The LLM sees skill metadata in the system
 * prompt and can use the `read` tool to load the full skill file when relevant.
 */

/** Parsed YAML frontmatter from a skill Markdown file */
export interface SkillFrontmatter {
  name?: string;
  description?: string;
  "disable-model-invocation"?: boolean;
  [key: string]: unknown;
}

/** A loaded and validated skill */
export interface Skill {
  /** Unique skill name (lowercase, hyphens, a-z0-9) */
  name: string;
  /** Human-readable description shown in system prompt and UI */
  description: string;
  /** Absolute path to the skill Markdown file */
  filePath: string;
  /** Base directory for resolving relative paths in the skill */
  baseDir: string;
  /** Where the skill was loaded from */
  source: "project";
  /** If true, skill is excluded from system prompt (only available via /skill:name) */
  disableModelInvocation: boolean;
}

/** Diagnostic message from skill loading */
export interface SkillDiagnostic {
  type: "warning" | "collision";
  message: string;
  path: string;
}

/** Result from loading skills */
export interface LoadSkillsResult {
  skills: Skill[];
  diagnostics: SkillDiagnostic[];
}
