// ── E2E Test Framework Types ────────────────────────────────────────
//
// Generic types for openclaw agent E2E testing.
// No plugin-specific DB schema here — plugins inject their own
// seed/clean/query logic via hooks.

// ── Scenario Definition (from YAML) ────────────────────────────────

export interface Scenario {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  /** If false, scenario is skipped by default (useful for flaky/WIP cases) */
  enabled?: boolean;

  setup: ScenarioSetup;
  turns: Turn[];
  graders: GraderDef[];
  cleanup?: ScenarioCleanup;
}

/**
 * Generic setup block.
 * `agent_id` and `clean_before` are framework-level concerns.
 * Everything else is plugin-specific and passed through to the
 * seed hook via the index-signature.
 */
export interface ScenarioSetup {
  agent_id: string;
  clean_before?: boolean;
  /** Plugin-specific seed data lives under arbitrary keys */
  [key: string]: unknown;
}

export interface Turn {
  role: "user";
  content: string;
  /** Path to media file (relative to fixtures/), not yet implemented */
  media?: string;
}

export interface ScenarioCleanup {
  clean_agent_data?: boolean;
}

// ── Grader Definitions ─────────────────────────────────────────────

export type GraderDef =
  | ToolCallsGraderDef
  | DbStateGraderDef
  | LlmRubricGraderDef;

export interface ToolCallsGraderDef {
  type: "tool_calls";
  assertions: ToolCallAssertion[];
}

export interface ToolCallAssertion {
  tool: string;
  /** Key-value pairs that must appear in the tool call arguments */
  params_contain?: Record<string, unknown>;
  /** If true, assert the tool was NOT called */
  absent?: boolean;
}

export interface DbStateGraderDef {
  type: "db_state";
  assertions: DbStateAssertion[];
}

export interface DbStateAssertion {
  table: string;
  where?: Record<string, string | number>;
  /** e.g. ">= 1", "== 0", "1" */
  count?: string;
  /** Check a specific column value */
  column_check?: { column: string; pattern: string };
}

export interface LlmRubricGraderDef {
  type: "llm_rubric";
  criteria: string[];
}

// ── Grader Results ─────────────────────────────────────────────────

export interface GraderResult {
  grader_type: string;
  pass: boolean;
  details: string;
}

// ── Transcript Types ───────────────────────────────────────────────

export interface TranscriptMessage {
  type: string;
  message?: {
    role: string;
    content: TranscriptContent[] | string;
  };
}

export type TranscriptContent =
  | { type: "text"; text: string }
  | { type: "toolCall"; name: string; arguments: Record<string, unknown>; toolCallId?: string }
  | { type: "toolResult"; toolCallId?: string; content: Array<{ type: string; text?: string }> };

export interface ExtractedToolCall {
  name: string;
  arguments: Record<string, unknown>;
  result?: string;
}

// ── Scenario Result ────────────────────────────────────────────────

export interface TrialResult {
  trial: number;
  sessionId: string;
  graderResults: GraderResult[];
  pass: boolean;
  error?: string;
  durationMs: number;
}

export interface ScenarioResult {
  scenarioId: string;
  scenarioName: string;
  trials: TrialResult[];
  passCount: number;
  totalTrials: number;
}

// ── Runner Options ─────────────────────────────────────────────────

export interface RunnerOptions {
  trials: number;
  verbose?: boolean;
}

// ── Plugin Hooks ───────────────────────────────────────────────────

/**
 * Hooks that plugins inject to provide domain-specific behaviour.
 *
 * - `seed`      — called after clean, receives the full setup block
 *                 so the plugin can read its custom keys (users, meals, …)
 * - `clean`     — wipe all data for a given agentId
 * - `countRows` — generic row-count query used by the db_state grader
 * - `teardown`  — called once after all scenarios are done (close DB, etc.)
 */
export interface E2EHooks {
  /** Seed the database with scenario-specific test data. */
  seed?: (setup: ScenarioSetup) => void | Promise<void>;
  /** Delete all data belonging to `agentId`. */
  clean?: (agentId: string) => void | Promise<void>;
  /** Count rows in `table` matching `where` for `agentId`. */
  countRows?: (
    table: string,
    where: Record<string, string | number> | undefined,
    agentId: string,
  ) => number;
  /** Called once after all scenarios complete (e.g. close DB connections). */
  teardown?: () => void | Promise<void>;
}

// ── Config for createE2ERunner ─────────────────────────────────────

export interface E2ERunnerConfig {
  /** Default agent id (can be overridden per-scenario via setup.agent_id) */
  agentId?: string;
  /** Directory containing *.yaml scenario files */
  scenariosDir: string;
  /** Plugin-provided hooks */
  hooks?: E2EHooks;
}
