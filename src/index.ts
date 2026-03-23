// ── @ricky/openclaw-e2e — Public API ────────────────────────────────

// Types
export type {
  Scenario,
  ScenarioSetup,
  Turn,
  ScenarioCleanup,
  GraderDef,
  ToolCallsGraderDef,
  ToolCallAssertion,
  DbStateGraderDef,
  DbStateAssertion,
  LlmRubricGraderDef,
  GraderResult,
  TranscriptMessage,
  TranscriptContent,
  ExtractedToolCall,
  TrialResult,
  ScenarioResult,
  RunnerOptions,
  E2EHooks,
  E2ERunnerConfig,
} from "./types.js";

// Runner
export { runScenario } from "./runner.js";

// Transcript
export {
  parseTranscript,
  extractToolCalls,
  getAssistantReply,
} from "./transcript.js";

// Graders
export type { GraderContext, CountRowsFn } from "./graders.js";
export {
  runGrader,
  gradeToolCalls,
  gradeDbState,
  gradeLlmRubric,
} from "./graders.js";

// CLI runner factory
export type { E2ERunner } from "./cli.js";
export { createCliRunner } from "./cli.js";

// ── Convenience: createE2ERunner ───────────────────────────────────

import type { E2ERunnerConfig } from "./types.js";
import type { E2ERunner } from "./cli.js";
import { createCliRunner } from "./cli.js";

/**
 * Create an E2E test runner with plugin-specific hooks.
 *
 * @example
 * ```ts
 * import { createE2ERunner } from "@ricky/openclaw-e2e";
 *
 * const runner = createE2ERunner({
 *   agentId: "test-bot",
 *   scenariosDir: "./scenarios",
 *   hooks: {
 *     seed: (setup) => { ... },
 *     clean: (agentId) => { ... },
 *     countRows: (table, where, agentId) => { ... },
 *   },
 * });
 *
 * runner.run();
 * ```
 */
export function createE2ERunner(config: E2ERunnerConfig): E2ERunner {
  return createCliRunner(config);
}
