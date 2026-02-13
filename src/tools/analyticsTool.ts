/**
 * Analytics Tool — allows the AI to query the Claw SQLite database.
 *
 * Read-only: only SELECT statements are allowed.
 * Auto-limits results to prevent huge outputs.
 * Schema is embedded in the tool description so the AI can write queries.
 */

import type { ToolDefinition, ToolResult } from "./types";
import type { DatabaseService } from "@/services/DatabaseService";

/** Maximum number of rows to return */
const MAX_ROWS = 100;

/** Maximum output size in characters */
const MAX_OUTPUT_CHARS = 10_000;

/** Forbidden SQL keywords (case-insensitive check) */
const FORBIDDEN_KEYWORDS = [
  "INSERT",
  "UPDATE",
  "DELETE",
  "DROP",
  "ALTER",
  "CREATE",
  "TRUNCATE",
  "REPLACE",
  "VACUUM",
  "ATTACH",
  "DETACH",
  "PRAGMA",
];

const SCHEMA_DESCRIPTION = `
DATABASE SCHEMA:

1. note_views — Tracks when notes are opened/closed and view duration.
   Columns: id (INTEGER PK), path (TEXT), opened_at (INTEGER ms), closed_at (INTEGER ms NULL), duration_ms (INTEGER NULL)
   Indexes: path, opened_at

2. task_events — Tracks TODO checkbox state changes.
   Columns: id (INTEGER PK), path (TEXT), task_text (TEXT), event_type (TEXT: 'created'|'completed'|'uncompleted'|'deleted'), timestamp (INTEGER ms), line_number (INTEGER NULL)
   Indexes: event_type, timestamp

3. trigger_runs — Logs trigger execution history (Phase 8).
   Columns: id (INTEGER PK), trigger_id (TEXT), trigger_name (TEXT), started_at (INTEGER ms), finished_at (INTEGER ms NULL), status (TEXT: 'running'|'success'|'error'|'cancelled'|'timeout'), tokens_used (INTEGER), error_message (TEXT NULL), result_summary (TEXT NULL)
   Indexes: trigger_id

4. events — Generic event log.
   Columns: id (INTEGER PK), type (TEXT), path (TEXT NULL), timestamp (INTEGER ms), metadata (TEXT JSON NULL)
   Indexes: type, timestamp

NOTES:
- All timestamps are Unix milliseconds (e.g., 1707868800000 for Feb 14, 2024).
- Use datetime(timestamp/1000, 'unixepoch', 'localtime') to format timestamps.
- Use strftime('%Y-%m-%d', timestamp/1000, 'unixepoch', 'localtime') for date grouping.
- Results are automatically limited to ${MAX_ROWS} rows. Add your own LIMIT if you need fewer.
`.trim();

export function createAnalyticsTool(db: DatabaseService): ToolDefinition {
  return {
    name: "query_analytics",
    label: "Query Analytics",
    description:
      `Query the Claw analytics database using SQL (SELECT only). ` +
      `Use this to answer questions about the user's note viewing habits, TODO completion stats, and activity patterns.\n\n` +
      SCHEMA_DESCRIPTION,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "SQL SELECT query to execute against the analytics database. Only SELECT statements are allowed. Example: SELECT path, opened_at FROM note_views ORDER BY opened_at DESC LIMIT 10",
        },
      },
      required: ["query"],
    },
    execute: async (params): Promise<ToolResult> => {
      const sql = (params.query as string || "").trim();

      if (!sql) {
        return { content: "Error: No SQL query provided.", isError: true };
      }

      // Security: only allow SELECT
      const upperSql = sql.toUpperCase();
      if (!upperSql.startsWith("SELECT")) {
        return {
          content: "Error: Only SELECT queries are allowed. The analytics database is read-only.",
          isError: true,
        };
      }

      // Check for forbidden keywords
      for (const keyword of FORBIDDEN_KEYWORDS) {
        // Match whole word to avoid false positives (e.g. "UPDATED" in a string)
        const regex = new RegExp(`\\b${keyword}\\b`, "i");
        if (regex.test(sql)) {
          return {
            content: `Error: Forbidden SQL keyword "${keyword}" detected. Only SELECT queries are allowed.`,
            isError: true,
          };
        }
      }

      // Auto-add LIMIT if not present
      let querySql = sql;
      if (!upperSql.includes("LIMIT")) {
        querySql = `${sql} LIMIT ${MAX_ROWS}`;
      }

      try {
        const rows = db.query(querySql);

        if (rows.length === 0) {
          return { content: "Query returned 0 rows." };
        }

        // Format as a table
        const columns = Object.keys(rows[0]);
        const header = columns.join(" | ");
        const separator = columns.map(() => "---").join(" | ");
        const dataRows = rows.map((row) =>
          columns
            .map((col) => {
              const val = (row as Record<string, unknown>)[col];
              if (val === null || val === undefined) return "NULL";
              return String(val);
            })
            .join(" | ")
        );

        let output = `${rows.length} row(s) returned:\n\n${header}\n${separator}\n${dataRows.join("\n")}`;

        // Truncate if too long
        if (output.length > MAX_OUTPUT_CHARS) {
          output = output.slice(0, MAX_OUTPUT_CHARS) + "\n\n[Output truncated]";
        }

        return { content: output };
      } catch (err: any) {
        return {
          content: `SQL Error: ${err.message || String(err)}`,
          isError: true,
        };
      }
    },
  };
}
