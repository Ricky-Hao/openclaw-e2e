# @ricky/openclaw-e2e

Generic E2E test framework for [openclaw](https://github.com/nicepkg/openclaw) agent plugins.

## What it does

- Loads scenario definitions from YAML files
- Executes turns against an openclaw agent via CLI
- Parses JSONL transcripts to extract tool calls and assistant replies
- Grades results using deterministic checkers (tool\_calls, db\_state) and LLM rubric (stub)
- Reports pass/fail with detailed output

## Design

The framework is **plugin-agnostic**. It knows nothing about any specific DB schema (users, meals, tasks, etc.). All domain-specific operations are injected via **hooks**:

| Hook | Purpose |
|------|---------|
| `seed(setup)` | Populate the database with test data from the scenario YAML |
| `clean(agentId)` | Wipe all data for a given agent |
| `countRows(table, where, agentId)` | Count rows matching conditions (used by `db_state` grader) |
| `teardown()` | Called once after all scenarios (close connections, etc.) |

## Usage

```ts
// tests/e2e/run.ts
import { createE2ERunner } from "@ricky/openclaw-e2e";
import Database from "better-sqlite3";

const db = new Database("path/to/your.db");

const runner = createE2ERunner({
  agentId: "test-bot",
  scenariosDir: "./scenarios",
  hooks: {
    seed: (setup) => {
      // Read setup.users, setup.meals, etc. and insert into DB
    },
    clean: (agentId) => {
      db.prepare("DELETE FROM users WHERE agent_id = ?").run(agentId);
      // ...
    },
    countRows: (table, where, agentId) => {
      // Build and run a COUNT(*) query
      return 0;
    },
    teardown: () => {
      db.close();
    },
  },
});

runner.run();
```

## CLI

```bash
npx tsx tests/e2e/run.ts [options]

Options:
  --scenario <id>    Run a single scenario by ID
  --tag <tag>        Run scenarios matching a tag
  --trials <n>       Number of trials per scenario (default: 1)
  --verbose, -v      Verbose output
  --help, -h         Show help
```

## Scenario YAML format

```yaml
id: user-create
name: Create a new user
tags: [user]

setup:
  agent_id: test-bot
  clean_before: true
  # Plugin-specific seed data — any keys you want:
  users:
    - name: Alice
      notes: test user

turns:
  - role: user
    content: "帮我添加一个用户叫 Bob"

graders:
  - type: tool_calls
    assertions:
      - tool: user_add
        params_contain:
          name: Bob

  - type: db_state
    assertions:
      - table: users
        where: { name: Bob }
        count: ">= 1"

cleanup:
  clean_agent_data: true
```

## Project structure

```
src/
  index.ts        — Public API exports + createE2ERunner
  types.ts        — All TypeScript types
  runner.ts       — Scenario execution orchestrator
  transcript.ts   — JSONL transcript parser
  graders.ts      — tool_calls, db_state, llm_rubric graders
  cli.ts          — CLI argument parsing and result output
```

## License

MIT
