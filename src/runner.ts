// ── Scenario Runner ─────────────────────────────────────────────────
//
// Orchestrates: clean → seed → run turns → parse transcript → grade → cleanup
//
// All plugin-specific operations (DB seed, clean, countRows) are
// delegated to hooks provided via E2EHooks.

import { spawnSync } from "node:child_process";
import type {
  Scenario,
  ScenarioResult,
  TrialResult,
  RunnerOptions,
  ExtractedToolCall,
  GraderResult,
  E2EHooks,
} from "./types.js";
import {
  parseTranscript,
  extractToolCalls,
  getAssistantReply,
} from "./transcript.js";
import { runGrader } from "./graders.js";

// ── Public API ─────────────────────────────────────────────────────

export async function runScenario(
  scenario: Scenario,
  opts: RunnerOptions,
  hooks?: E2EHooks,
): Promise<ScenarioResult> {
  const trials: TrialResult[] = [];

  for (let t = 1; t <= opts.trials; t++) {
    const trial = await runSingleTrial(scenario, t, opts, hooks);
    trials.push(trial);
  }

  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    trials,
    passCount: trials.filter((t) => t.pass).length,
    totalTrials: opts.trials,
  };
}

// ── Single Trial ───────────────────────────────────────────────────

async function runSingleTrial(
  scenario: Scenario,
  trialNum: number,
  opts: RunnerOptions,
  hooks?: E2EHooks,
): Promise<TrialResult> {
  const startTime = Date.now();
  const agentId = scenario.setup.agent_id;
  let sessionId: string | null = null;

  try {
    // ── 1. Setup ──────────────────────────────────────────────────
    if (scenario.setup.clean_before && hooks?.clean) {
      if (opts.verbose)
        console.log(`  [trial ${trialNum}] Cleaning agent data...`);
      await hooks.clean(agentId);
    }

    // Reset session to get a clean context
    if (opts.verbose)
      console.log(`  [trial ${trialNum}] Resetting session...`);
    resetSession(agentId);

    // Run plugin seed hook with the full setup block
    if (hooks?.seed) {
      if (opts.verbose)
        console.log(`  [trial ${trialNum}] Running seed hook...`);
      await hooks.seed(scenario.setup);
    }

    // ── 2. Execute turns ──────────────────────────────────────────
    for (let i = 0; i < scenario.turns.length; i++) {
      const turn = scenario.turns[i];
      if (opts.verbose)
        console.log(
          `  [trial ${trialNum}] Turn ${i + 1}: "${turn.content.slice(0, 60)}..."`,
        );

      const cliResult = runAgentCli(agentId, turn.content);
      if (cliResult.error) {
        throw new Error(`CLI error on turn ${i + 1}: ${cliResult.error}`);
      }

      // Extract sessionId from CLI output
      if (!sessionId && cliResult.sessionId) {
        sessionId = cliResult.sessionId;
        if (opts.verbose)
          console.log(`  [trial ${trialNum}] Session: ${sessionId}`);
      }
    }

    // ── 3. Parse transcript ───────────────────────────────────────
    let toolCalls: ExtractedToolCall[] = [];
    let assistantReply: string | null = null;

    if (sessionId) {
      try {
        const messages = parseTranscript(sessionId, agentId);
        toolCalls = extractToolCalls(messages);
        assistantReply = getAssistantReply(messages);
        if (opts.verbose) {
          console.log(
            `  [trial ${trialNum}] Tool calls: ${toolCalls.map((t) => t.name).join(", ") || "(none)"}`,
          );
        }
      } catch (err) {
        if (opts.verbose) {
          console.log(
            `  [trial ${trialNum}] Warning: could not parse transcript: ${err}`,
          );
        }
      }
    } else if (opts.verbose) {
      console.log(
        `  [trial ${trialNum}] Warning: no sessionId extracted from CLI output`,
      );
    }

    // ── 4. Grade ──────────────────────────────────────────────────
    const graderResults: GraderResult[] = [];
    for (const graderDef of scenario.graders) {
      const result = runGrader(graderDef, {
        agentId,
        toolCalls,
        assistantReply,
        countRows: hooks?.countRows,
      });
      graderResults.push(result);
    }

    const allPassed = graderResults.every((r) => r.pass);

    // ── 5. Cleanup ────────────────────────────────────────────────
    if (scenario.cleanup?.clean_agent_data && hooks?.clean) {
      await hooks.clean(agentId);
    }

    return {
      trial: trialNum,
      sessionId: sessionId ?? "unknown",
      graderResults,
      pass: allPassed,
      durationMs: Date.now() - startTime,
    };
  } catch (err) {
    if (scenario.cleanup?.clean_agent_data && hooks?.clean) {
      try {
        await hooks.clean(agentId);
      } catch {
        /* ignore */
      }
    }

    return {
      trial: trialNum,
      sessionId: sessionId ?? "unknown",
      graderResults: [],
      pass: false,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - startTime,
    };
  }
}

// ── Session Reset ──────────────────────────────────────────────────

function resetSession(agentId: string): void {
  // Send /new command to create a fresh session
  const result = spawnSync(
    "openclaw",
    [
      "agent",
      "--agent",
      agentId,
      "--message",
      "/new",
      "--json",
      "--timeout",
      "15",
    ],
    {
      encoding: "utf-8",
      timeout: 25_000,
      env: { ...process.env },
    },
  );

  if (result.error) {
    console.warn(
      `[resetSession] spawn error for agent "${agentId}": ${result.error.message}`,
    );
  } else if (result.status !== null && result.status !== 0) {
    console.warn(
      `[resetSession] non-zero exit (${result.status}) for agent "${agentId}": ${(result.stderr ?? "").slice(0, 300)}`,
    );
  }
}

// ── CLI Invocation ─────────────────────────────────────────────────

interface CliResult {
  stdout: string;
  stderr: string;
  sessionId?: string;
  error?: string;
}

function runAgentCli(agentId: string, message: string): CliResult {
  const args = [
    "agent",
    "--agent",
    agentId,
    "--message",
    message,
    "--json",
    "--timeout",
    "180",
  ];

  const result = spawnSync("openclaw", args, {
    encoding: "utf-8",
    timeout: 240_000,
    env: { ...process.env },
  });

  if (result.error) {
    return {
      stdout: "",
      stderr: "",
      error: `spawn error: ${result.error.message}`,
    };
  }

  if (result.status !== 0) {
    return {
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      error: `exit code ${result.status}: ${(result.stderr ?? "").slice(0, 500)}`,
    };
  }

  const stdout = result.stdout ?? "";

  // Extract sessionId from JSON output
  const sessionId = extractSessionIdFromOutput(stdout);

  return { stdout, stderr: result.stderr ?? "", sessionId };
}

// ── Parse CLI JSON Output ──────────────────────────────────────────

function extractSessionIdFromOutput(stdout: string): string | undefined {
  // stdout may contain non-JSON lines (e.g. [plugins] ...) before the JSON block
  const jsonStart = stdout.indexOf("{");
  if (jsonStart < 0) return undefined;

  try {
    const jsonText = stdout.slice(jsonStart);
    const data = JSON.parse(jsonText);
    return data?.result?.meta?.agentMeta?.sessionId;
  } catch {
    return undefined;
  }
}
