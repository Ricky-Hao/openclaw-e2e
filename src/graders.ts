// ── Graders — deterministic checks on tool calls and DB state ───────
//
// All graders are generic.  The db_state grader delegates actual DB
// queries to a `countRows` function supplied by the plugin via hooks.

import type {
  GraderDef,
  GraderResult,
  ToolCallsGraderDef,
  ToolCallAssertion,
  DbStateGraderDef,
  LlmRubricGraderDef,
  ExtractedToolCall,
} from "./types.js";

// ── Grader Context ─────────────────────────────────────────────────

export interface GraderContext {
  agentId: string;
  toolCalls: ExtractedToolCall[];
  assistantReply: string | null;
  /** Plugin-provided row-count function for db_state grader */
  countRows?: (
    table: string,
    where: Record<string, string | number> | undefined,
    agentId: string,
  ) => number;
}

// ── Public API ─────────────────────────────────────────────────────

/**
 * Run a single grader definition against collected data.
 */
export function runGrader(
  def: GraderDef,
  ctx: GraderContext,
): GraderResult {
  switch (def.type) {
    case "tool_calls":
      return gradeToolCalls(ctx.toolCalls, def);
    case "db_state":
      return gradeDbState(ctx.agentId, def, ctx.countRows);
    case "llm_rubric":
      return gradeLlmRubric(def);
  }
}

// ── Tool Calls Grader ──────────────────────────────────────────────

export function gradeToolCalls(
  toolCalls: ExtractedToolCall[],
  def: ToolCallsGraderDef,
): GraderResult {
  const failures: string[] = [];

  for (const assertion of def.assertions) {
    const matching = toolCalls.filter((tc) => tc.name === assertion.tool);

    if (assertion.absent) {
      if (matching.length > 0) {
        failures.push(
          `Expected tool "${assertion.tool}" NOT to be called, but it was called ${matching.length} time(s)`,
        );
      }
      continue;
    }

    if (matching.length === 0) {
      failures.push(
        `Expected tool "${assertion.tool}" to be called, but it was not`,
      );
      continue;
    }

    // Check params_contain
    if (assertion.params_contain) {
      const found = matching.some((tc) =>
        paramsContain(tc.arguments, assertion.params_contain!),
      );
      if (!found) {
        failures.push(
          `Tool "${assertion.tool}" was called but no call matched params: ${JSON.stringify(assertion.params_contain)}. ` +
            `Actual calls: ${matching.map((tc) => JSON.stringify(tc.arguments)).join("; ")}`,
        );
      }
    }
  }

  return {
    grader_type: "tool_calls",
    pass: failures.length === 0,
    details:
      failures.length === 0
        ? "All tool call assertions passed"
        : failures.join("\n"),
  };
}

/**
 * Check that `actual` contains all key-value pairs from `expected`.
 * Values are compared with loose equality (string coercion for numbers).
 */
function paramsContain(
  actual: Record<string, unknown>,
  expected: Record<string, unknown>,
): boolean {
  for (const [key, expectedVal] of Object.entries(expected)) {
    const actualVal = actual[key];
    if (actualVal === undefined) return false;

    // Loose comparison: stringify both sides
    if (String(actualVal) !== String(expectedVal)) return false;
  }
  return true;
}

// ── DB State Grader ────────────────────────────────────────────────

export type CountRowsFn = (
  table: string,
  where: Record<string, string | number> | undefined,
  agentId: string,
) => number;

export function gradeDbState(
  agentId: string,
  def: DbStateGraderDef,
  countRows?: CountRowsFn,
): GraderResult {
  if (!countRows) {
    return {
      grader_type: "db_state",
      pass: false,
      details:
        "db_state grader requires a countRows hook but none was provided",
    };
  }

  const failures: string[] = [];

  for (const assertion of def.assertions) {
    const actual = countRows(assertion.table, assertion.where, agentId);

    if (assertion.count) {
      const ok = evaluateCountExpr(actual, assertion.count);
      if (!ok) {
        failures.push(
          `Table "${assertion.table}" where ${JSON.stringify(assertion.where ?? {})}: ` +
            `expected count ${assertion.count}, got ${actual}`,
        );
      }
    }

    // column_check is not implemented yet — placeholder
    if (assertion.column_check) {
      failures.push(
        `column_check is not yet implemented (table: ${assertion.table}, column: ${assertion.column_check.column})`,
      );
    }
  }

  return {
    grader_type: "db_state",
    pass: failures.length === 0,
    details:
      failures.length === 0
        ? "All DB state assertions passed"
        : failures.join("\n"),
  };
}

/**
 * Evaluate a count expression like ">= 1", "== 0", "1", "> 3".
 */
function evaluateCountExpr(actual: number, expr: string): boolean {
  const trimmed = expr.trim();

  // Try operator + number: ">= 1", "== 0", "> 3", "< 5"
  const match = trimmed.match(/^(>=|<=|==|!=|>|<)\s*(\d+)$/);
  if (match) {
    const op = match[1];
    const num = parseInt(match[2], 10);
    switch (op) {
      case ">=":
        return actual >= num;
      case "<=":
        return actual <= num;
      case "==":
        return actual === num;
      case "!=":
        return actual !== num;
      case ">":
        return actual > num;
      case "<":
        return actual < num;
    }
  }

  // Plain number: exact match
  const plain = parseInt(trimmed, 10);
  if (!isNaN(plain)) {
    return actual === plain;
  }

  // Unknown expression — fail
  return false;
}

// ── LLM Rubric Grader (stub) ───────────────────────────────────────

export function gradeLlmRubric(_def: LlmRubricGraderDef): GraderResult {
  // Not yet implemented — auto-pass with warning
  console.warn(
    "[grader] ⚠️ llm_rubric grader NOT YET IMPLEMENTED — auto-pass",
  );
  return {
    grader_type: "llm_rubric",
    pass: true,
    details: "⚠️ NOT YET IMPLEMENTED — auto-pass",
  };
}
