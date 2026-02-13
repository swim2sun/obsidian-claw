/**
 * Claw Meta-Tool — the AI's interface to manage the Claw plugin itself.
 *
 * Sub-commands:
 * - analytics: Query the SQLite analytics database
 * - skills: List, enable, disable skills
 * - triggers: List, create, enable, disable, run, delete triggers
 */

import type { ToolDefinition, ToolResult } from "./types";
import type { DatabaseService } from "@/services/DatabaseService";
import type { TriggerService } from "@/triggers/TriggerService";
import type { Skill } from "@/skills/types";
import type { TriggerAction, TriggerEvent } from "@/triggers/types";
import { EVENT_TYPE_LABELS } from "@/triggers/types";

/** Maximum rows from analytics queries */
const MAX_ROWS = 100;
const MAX_OUTPUT_CHARS = 10_000;

/** Forbidden SQL keywords */
const FORBIDDEN_SQL = ["INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "TRUNCATE", "REPLACE", "VACUUM", "ATTACH", "DETACH", "PRAGMA"];

export interface ClawToolDeps {
  db: DatabaseService | null;
  triggerService: TriggerService | null;
  /** Returns all loaded (active) skills */
  getSkills: () => Skill[];
  /** Returns names of disabled skills */
  getDisabledSkillNames: () => string[];
  /** Enable or disable a skill by name */
  setSkillEnabled: (name: string, enabled: boolean) => Promise<void>;
}

export function createClawTool(deps: ClawToolDeps): ToolDefinition {
  return {
    name: "claw",
    label: "Claw",
    description:
      "Manage the Claw plugin itself. Use `command` for the category and `action` for the operation.\n\n" +
      "Commands:\n" +
      "1. command=\"analytics\", action not needed. Pass `query` with a SQL SELECT statement.\n" +
      "   DB Schema: note_views(id,path,opened_at,closed_at,duration_ms), task_events(id,path,task_text,event_type,timestamp,line_number), trigger_runs(id,trigger_id,trigger_name,started_at,finished_at,status,tokens_used,error_message,result_summary), events(id,type,path,timestamp,metadata). Timestamps are Unix ms.\n" +
      '2. command="skills", action="list"|"enable"|"disable". For enable/disable, pass `name`.\n' +
      '3. command="triggers", action="list"|"create"|"enable"|"disable"|"run"|"delete"|"history". For create, pass trigger_name/event_type/action_type/action_param. For enable/disable/run/delete, pass `id`.',
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          enum: ["analytics", "skills", "triggers"],
          description: 'Category: "analytics", "skills", or "triggers"',
        },
        action: {
          type: "string",
          description: 'Operation within the category. For skills: "list", "enable", "disable". For triggers: "list", "create", "enable", "disable", "run", "delete", "history". Not needed for analytics.',
        },
        query: {
          type: "string",
          description: "SQL SELECT query (for analytics command only)",
        },
        name: {
          type: "string",
          description: "Skill name (for skills enable/disable)",
        },
        id: {
          type: "string",
          description: "Trigger ID (for triggers enable/disable/run/delete)",
        },
        trigger_name: {
          type: "string",
          description: "Name for a new trigger (for triggers create)",
        },
        event_type: {
          type: "string",
          description: 'Trigger event: "on-vault-open", "on-daily-note-create", "on-file-create", "on-file-modify", "on-interval", "on-cron"',
        },
        event_param: {
          type: "string",
          description: "Event parameter: glob pattern, minutes for interval, or cron expression",
        },
        action_type: {
          type: "string",
          description: 'Trigger action: "run-skill" or "run-prompt"',
        },
        action_param: {
          type: "string",
          description: "Skill name (for run-skill) or prompt text (for run-prompt)",
        },
        count: {
          type: "integer",
          description: "Max results (for triggers history, default: 20)",
        },
      },
      required: ["command"],
    },
    execute: async (params): Promise<ToolResult> => {
      const command = (params.command as string || "").trim().toLowerCase();
      const action = (params.action as string || "").trim().toLowerCase();

      if (!command) {
        return {
          content: 'Error: `command` is required. Use "analytics", "skills", or "triggers".',
          isError: true,
        };
      }

      // Route to sub-handler
      if (command === "analytics") {
        return handleAnalytics(deps.db, (params.query as string) || "");
      }

      if (command === "skills") {
        return handleSkills(deps, action, (params.name as string) || "");
      }

      if (command === "triggers") {
        return handleTriggers(deps, action, params);
      }

      return {
        content: `Unknown command "${command}". Use: "analytics", "skills", or "triggers".`,
        isError: true,
      };
    },
  };
}

// ─── Analytics ──────────────────────────────────────────────────────────

function handleAnalytics(db: DatabaseService | null, sql: string): ToolResult {
  if (!db) {
    return { content: "Error: Database not initialized.", isError: true };
  }

  const trimmed = sql.trim();
  if (!trimmed) {
    return { content: "Error: No SQL query provided.", isError: true };
  }

  const upperSql = trimmed.toUpperCase();
  if (!upperSql.startsWith("SELECT")) {
    return { content: "Error: Only SELECT queries are allowed.", isError: true };
  }

  for (const keyword of FORBIDDEN_SQL) {
    if (new RegExp(`\\b${keyword}\\b`, "i").test(trimmed)) {
      return { content: `Error: Forbidden keyword "${keyword}".`, isError: true };
    }
  }

  let querySql = trimmed;
  if (!upperSql.includes("LIMIT")) {
    querySql = `${trimmed} LIMIT ${MAX_ROWS}`;
  }

  try {
    const rows = db.query(querySql);
    if (rows.length === 0) {
      return { content: "Query returned 0 rows." };
    }

    const columns = Object.keys(rows[0]);
    const header = columns.join(" | ");
    const separator = columns.map(() => "---").join(" | ");
    const dataRows = rows.map((row) =>
      columns.map((col) => {
        const val = (row as Record<string, unknown>)[col];
        return val === null || val === undefined ? "NULL" : String(val);
      }).join(" | ")
    );

    let output = `${rows.length} row(s) returned:\n\n${header}\n${separator}\n${dataRows.join("\n")}`;
    if (output.length > MAX_OUTPUT_CHARS) {
      output = output.slice(0, MAX_OUTPUT_CHARS) + "\n\n[Output truncated]";
    }

    return { content: output };
  } catch (err: any) {
    return { content: `SQL Error: ${err.message || String(err)}`, isError: true };
  }
}

// ─── Skills ─────────────────────────────────────────────────────────────

async function handleSkills(deps: ClawToolDeps, action: string, name: string): Promise<ToolResult> {
  if (!action || action === "list") {
    const activeSkills = deps.getSkills();
    const disabledNames = deps.getDisabledSkillNames();

    if (activeSkills.length === 0 && disabledNames.length === 0) {
      return { content: "No skills found. Create skills in .claw/skills/" };
    }

    const lines: string[] = [];
    for (const s of activeSkills) {
      lines.push(`- **${s.name}** — ${s.description}`);
    }
    for (const name of disabledNames) {
      lines.push(`- **${name}** (disabled)`);
    }
    return { content: `${activeSkills.length + disabledNames.length} skill(s) (${activeSkills.length} active, ${disabledNames.length} disabled):\n\n${lines.join("\n")}` };
  }

  if (action === "enable" || action === "disable") {
    if (!name) {
      return { content: `Error: \`name\` is required. Usage: command="skills", action="${action}", name="skill-name"`, isError: true };
    }
    try {
      await deps.setSkillEnabled(name, action === "enable");
      return { content: `Skill "${name}" ${action}d.` };
    } catch (err: any) {
      return { content: `Error: ${err.message}`, isError: true };
    }
  }

  return { content: `Unknown skills action "${action}". Use: "list", "enable", or "disable".`, isError: true };
}

// ─── Triggers ───────────────────────────────────────────────────────────

async function handleTriggers(
  deps: ClawToolDeps,
  action: string,
  params: Record<string, unknown>
): Promise<ToolResult> {
  const ts = deps.triggerService;
  if (!ts) {
    return { content: "Error: Trigger service not initialized.", isError: true };
  }

  const store = ts.getStore();

  if (!action || action === "list") {
    const triggers = store.getAll();
    if (triggers.length === 0) {
      return { content: "No triggers configured." };
    }
    const lines = triggers.map((t) => {
      const eventLabel = EVENT_TYPE_LABELS[t.event.type] || t.event.type;
      const actionLabel = t.action.type === "run-skill"
        ? `Skill: ${t.action.skillName}`
        : `Prompt: ${t.action.prompt.slice(0, 50)}`;
      return `- **${t.name}** (${t.id})\n  ${t.enabled ? "✅ Enabled" : "⏸ Disabled"} | ${eventLabel} → ${actionLabel} | Ran ${t.runCount}x`;
    });
    return { content: `${triggers.length} trigger(s):\n\n${lines.join("\n\n")}` };
  }

  if (action === "create") {
    const name = (params.trigger_name as string || "").trim();
    const eventType = (params.event_type as string || "").trim();
    const eventParam = (params.event_param as string || "").trim();
    const actionType = (params.action_type as string || "").trim();
    const actionParam = (params.action_param as string || "").trim();

    if (!name) return { content: "Error: trigger_name is required.", isError: true };
    if (!eventType) return { content: "Error: event_type is required.", isError: true };
    if (!actionType) return { content: "Error: action_type is required.", isError: true };
    if (!actionParam) return { content: "Error: action_param is required.", isError: true };

    // Build event
    let event: TriggerEvent;
    switch (eventType) {
      case "on-vault-open":
      case "on-daily-note-create":
        event = { type: eventType } as TriggerEvent;
        break;
      case "on-file-create":
        event = { type: "on-file-create", pattern: eventParam || undefined };
        break;
      case "on-file-modify":
        event = { type: "on-file-modify", pattern: eventParam || undefined };
        break;
      case "on-interval":
        event = { type: "on-interval", minutes: parseInt(eventParam, 10) || 30 };
        break;
      case "on-cron":
        if (!eventParam) return { content: "Error: event_param (cron expression) is required for on-cron.", isError: true };
        event = { type: "on-cron", expression: eventParam };
        break;
      default:
        return { content: `Error: Unknown event_type "${eventType}".`, isError: true };
    }

    // Build action
    let triggerAction: TriggerAction;
    if (actionType === "run-skill") {
      triggerAction = { type: "run-skill", skillName: actionParam };
    } else if (actionType === "run-prompt") {
      triggerAction = { type: "run-prompt", prompt: actionParam };
    } else {
      return { content: `Error: Unknown action_type "${actionType}". Use "run-skill" or "run-prompt".`, isError: true };
    }

    const trigger = await ts.createTrigger({ name, enabled: true, event, action: triggerAction });
    return { content: `Created trigger "${trigger.name}" (${trigger.id}).` };
  }

  if (action === "enable" || action === "disable") {
    const id = (params.id as string || "").trim();
    if (!id) return { content: `Error: \`id\` is required. Usage: command="triggers", action="${action}", id="trigger-id"`, isError: true };
    const trigger = store.get(id);
    if (!trigger) return { content: `Error: Trigger not found: ${id}`, isError: true };
    await ts.updateTrigger(id, { enabled: action === "enable" });
    return { content: `Trigger "${trigger.name}" ${action}d.` };
  }

  if (action === "run") {
    const id = (params.id as string || "").trim();
    if (!id) return { content: `Error: \`id\` is required. Usage: command="triggers", action="run", id="trigger-id"`, isError: true };
    await ts.runTriggerNow(id);
    return { content: `Trigger run started. Check notifications for results.` };
  }

  if (action === "delete") {
    const id = (params.id as string || "").trim();
    if (!id) return { content: `Error: \`id\` is required. Usage: command="triggers", action="delete", id="trigger-id"`, isError: true };
    const trigger = store.get(id);
    if (!trigger) return { content: `Error: Trigger not found: ${id}`, isError: true };
    await ts.deleteTrigger(id);
    return { content: `Deleted trigger "${trigger.name}".` };
  }

  if (action === "history") {
    if (!deps.db) return { content: "Error: Database not initialized.", isError: true };
    const count = Math.min((params.count as number) || 20, 50);
    const rows = deps.db.query<Record<string, unknown>>(
      `SELECT trigger_name, status,
              datetime(started_at/1000, 'unixepoch', 'localtime') as started,
              CASE WHEN finished_at IS NOT NULL
                THEN ROUND((finished_at - started_at) / 1000.0, 1)
                ELSE NULL END as duration_s,
              COALESCE(result_summary, error_message, '') as result
       FROM trigger_runs ORDER BY started_at DESC LIMIT ?`,
      [count]
    );

    if (rows.length === 0) {
      return { content: "No trigger execution history found." };
    }

    const lines = rows.map((r) =>
      `- **${r.trigger_name}** [${r.status}] at ${r.started}${r.duration_s ? ` (${r.duration_s}s)` : ""}${r.result ? `\n  ${String(r.result).slice(0, 100)}` : ""}`
    );
    return { content: `Trigger history (${rows.length} runs):\n\n${lines.join("\n")}` };
  }

  return { content: `Unknown triggers command "${action}".`, isError: true };
}
