#!/usr/bin/env node
// ── E2E Test Runner — CLI entry point ───────────────────────────────
//
// This module is used by plugins that call `createE2ERunner(config).run()`.
// It handles CLI argument parsing, YAML scenario loading, and result output.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import YAML from "js-yaml";
import type {
  Scenario,
  ScenarioResult,
  E2ERunnerConfig,
} from "./types.js";
import { runScenario } from "./runner.js";

// ── Argument Parsing ───────────────────────────────────────────────

interface Args {
  scenario?: string;
  tag?: string;
  trials: number;
  verbose: boolean;
}

function parseArgs(): Args {
  const args = process.argv.slice(2);
  const parsed: Args = { trials: 1, verbose: false };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case "--scenario":
        parsed.scenario = args[++i];
        break;
      case "--tag":
        parsed.tag = args[++i];
        break;
      case "--trials":
        parsed.trials = parseInt(args[++i], 10) || 1;
        break;
      case "--verbose":
      case "-v":
        parsed.verbose = true;
        break;
      case "--help":
      case "-h":
        printUsage();
        process.exit(0);
    }
  }
  return parsed;
}

function printUsage(): void {
  console.log(`
Usage: openclaw-e2e [options]

Options:
  --scenario <id>    Run a single scenario by ID
  --tag <tag>        Run scenarios matching a tag
  --trials <n>       Number of trials per scenario (default: 1)
  --verbose, -v      Verbose output
  --help, -h         Show this help
  `);
}

// ── Load Scenarios ─────────────────────────────────────────────────

function loadScenarios(scenariosDir: string, args: Args): Scenario[] {
  const absDir = resolve(scenariosDir);
  let files: string[];
  try {
    files = readdirSync(absDir).filter(
      (f) => f.endsWith(".yaml") || f.endsWith(".yml"),
    );
  } catch {
    console.error(`Could not read scenarios directory: ${absDir}`);
    return [];
  }

  const scenarios: Scenario[] = [];

  for (const file of files) {
    const raw = readFileSync(join(absDir, file), "utf-8");
    const scenario = YAML.load(raw) as Scenario;

    // Validate required fields
    if (
      !scenario.id ||
      !scenario.name ||
      !scenario.turns ||
      !scenario.graders
    ) {
      console.warn(
        `⚠️  Skipping ${file}: missing required fields (id, name, turns, graders)`,
      );
      continue;
    }

    // Skip disabled scenarios by default
    if (scenario.enabled === false) {
      continue;
    }

    // Filter by scenario id
    if (args.scenario && scenario.id !== args.scenario) continue;

    // Filter by tag
    if (args.tag && !(scenario.tags ?? []).includes(args.tag)) continue;

    scenarios.push(scenario);
  }

  return scenarios;
}

// ── Output Formatting ──────────────────────────────────────────────

function printResults(results: ScenarioResult[], trials: number): void {
  console.log("");
  console.log(
    `🧪 E2E Test Results${trials > 1 ? ` (${trials} trials each)` : ""}`,
  );
  console.log("=".repeat(60));
  console.log("");

  let totalPass = 0;
  let totalScenarios = 0;
  const failures: {
    scenarioId: string;
    trial: number;
    details: string;
  }[] = [];

  for (const result of results) {
    totalScenarios++;
    const passed = result.passCount === result.totalTrials;
    if (passed) totalPass++;

    const icon = passed ? "✅" : result.passCount > 0 ? "⚠️" : "❌";
    const pct =
      trials > 1
        ? ` (${Math.round((result.passCount / result.totalTrials) * 100)}%)`
        : "";
    const passStr =
      trials > 1
        ? `${result.passCount}/${result.totalTrials} pass${pct}`
        : result.passCount > 0
          ? "pass"
          : "FAIL";

    console.log(
      `${icon} ${result.scenarioId.padEnd(25)} "${result.scenarioName}" — ${passStr}`,
    );

    // Collect failures
    for (const trial of result.trials) {
      if (trial.pass) continue;
      if (trial.error) {
        failures.push({
          scenarioId: result.scenarioId,
          trial: trial.trial,
          details: `Error: ${trial.error}`,
        });
      }
      for (const gr of trial.graderResults) {
        if (!gr.pass) {
          failures.push({
            scenarioId: result.scenarioId,
            trial: trial.trial,
            details: `[${gr.grader_type}] ${gr.details}`,
          });
        }
      }
    }
  }

  if (failures.length > 0) {
    console.log("");
    console.log("Failed assertions:");
    for (const f of failures) {
      const trialStr = trials > 1 ? ` trial ${f.trial}` : "";
      console.log(`  ${f.scenarioId}${trialStr}:`);
      console.log(`    ❌ ${f.details}`);
    }
  }

  console.log("");
  console.log(
    `Overall: ${totalPass}/${totalScenarios} scenarios passed (${Math.round((totalPass / Math.max(totalScenarios, 1)) * 100)}%)`,
  );
  console.log("");
}

// ── CLI Runner Factory ─────────────────────────────────────────────

export interface E2ERunner {
  /** Parse CLI args, load scenarios, run, print results, exit. */
  run(): Promise<void>;
}

export function createCliRunner(config: E2ERunnerConfig): E2ERunner {
  return {
    async run() {
      const args = parseArgs();
      const scenarios = loadScenarios(config.scenariosDir, args);

      if (scenarios.length === 0) {
        console.log("No scenarios found matching the criteria.");
        if (args.scenario) console.log(`  --scenario: ${args.scenario}`);
        if (args.tag) console.log(`  --tag: ${args.tag}`);
        process.exit(1);
      }

      console.log(
        `Found ${scenarios.length} scenario(s), running ${args.trials} trial(s) each...\n`,
      );

      const results: ScenarioResult[] = [];

      for (const scenario of scenarios) {
        // Use scenario-level agent_id, fall back to config default
        if (!scenario.setup.agent_id && config.agentId) {
          scenario.setup.agent_id = config.agentId;
        }

        console.log(
          `▶ Running: ${scenario.id} — "${scenario.name}"`,
        );
        const result = await runScenario(
          scenario,
          { trials: args.trials, verbose: args.verbose },
          config.hooks,
        );
        results.push(result);
      }

      printResults(results, args.trials);

      // Teardown
      if (config.hooks?.teardown) {
        await config.hooks.teardown();
      }

      // Exit code
      const allPassed = results.every(
        (r) => r.passCount === r.totalTrials,
      );
      process.exit(allPassed ? 0 : 1);
    },
  };
}
