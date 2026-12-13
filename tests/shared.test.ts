import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  appendMemoryFact,
  buildBotInstructions,
  buildWatchdogNudge,
  classifyBotRow,
  forgetMemoryFact,
  formatWorkerInteractionRelayMessage,
  formatWorkerWakeupMessage,
  parseAifGateResults,
  type BotRecord,
  type DelegationRecord,
} from "../shared.ts";
import { sha256Text } from "../store.ts";

function makeBot(overrides: Partial<BotRecord> = {}): BotRecord {
  const memory = overrides.memory ?? "";
  return {
    id: "bot_test",
    name: "TechLead",
    emoji: "🧭",
    color: "#6366f1",
    role: "Координатор бэка и фронта",
    soul: "Для backend бери codex, для frontend — claude sonnet.",
    memory,
    memorySha256: sha256Text(memory),
    providerId: null,
    model: null,
    reasoningLevel: null,
    permissionMode: null,
    enforcement: "guard",
    autoWakeup: true,
    projects: [
      {
        projectId: "proj_be",
        alias: "backend",
        role: "Go API",
        workspace: "worktree",
        providerId: "codex",
        model: "gpt-5",
        reasoningLevel: "high",
        permissionMode: null,
      },
      {
        projectId: "proj_fe",
        alias: "frontend",
        role: "React UI",
        workspace: "worktree",
        providerId: "claude-code",
        model: "claude-sonnet-4-6",
        reasoningLevel: null,
        permissionMode: null,
      },
    ],
    presets: [
      {
        id: "review",
        label: "Code Review",
        whenToUse: "Для ревью PR",
        providerId: "codex",
        model: "gpt-5",
        reasoningLevel: "high",
        permissionMode: null,
        workspace: "checkout",
      },
    ],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("memory helpers", () => {
  it("appends dated facts and deduplicates case-insensitively", () => {
    const now = Date.UTC(2026, 11, 13);
    const first = appendMemoryFact("", "API использует snake_case", now);
    assert.equal(first, "- 2026-12-13 | API использует snake_case\n");
    const dup = appendMemoryFact(first, "api использует snake_case", now);
    assert.equal(dup, first);
  });

  it("forgets matching facts cleanly", () => {
    const mem = "- 2026-12-13 | API использует snake_case\n- 2026-12-13 | UI на Tailwind\n";
    const { next, removed } = forgetMemoryFact(mem, "snake_case");
    assert.equal(removed, 1);
    assert.equal(next, "- 2026-12-13 | UI на Tailwind\n");
  });
});

describe("buildBotInstructions", () => {
  it("includes linked projects, presets, SOUL.md, and MEMORY.md", () => {
    const bot = makeBot({ memory: "- 2026-12-13 | Контракт v2" });
    const text = buildBotInstructions({
      bot,
      projectNames: new Map([
        ["proj_be", "Order API"],
        ["proj_fe", "Order Web"],
      ]),
      activeDelegations: [],
      noteSlugs: ["api-contract"],
    });
    assert.match(text, /# Orchestrator Bot: 🧭 TechLead/);
    assert.match(text, /alias: `backend` \| BB project: "Order API"/);
    assert.match(text, /alias: `frontend` \| BB project: "Order Web"/);
    assert.match(text, /preset `review` \(Code Review\)/);
    assert.match(text, /Контракт v2/);
    assert.match(text, /api-contract/);
  });
});

describe("watchdog classifier", () => {
  it("allows bot_* orchestrator tools", () => {
    assert.equal(
      classifyBotRow({ id: "r1", kind: "work", workKind: "tool", toolName: "bot_delegate" }),
      null,
    );
    assert.equal(
      classifyBotRow({
        id: "r2",
        kind: "work",
        workKind: "tool",
        toolName: "mcp__bot-orchestrator__bot_memory_update",
      }),
      null,
    );
  });

  it("flags direct file edits, shell commands, and native subagents", () => {
    const edit = classifyBotRow({
      id: "r3",
      kind: "work",
      workKind: "file-change",
      change: { path: "src/index.ts" },
    });
    assert.ok(edit);
    assert.match(edit.detail, /src\/index\.ts/);

    const cmd = classifyBotRow({
      id: "r4",
      kind: "work",
      workKind: "command",
      command: "npm test",
    });
    assert.ok(cmd);
    assert.match(cmd.detail, /npm test/);

    const sub = classifyBotRow({
      id: "r5",
      kind: "work",
      workKind: "delegation",
      subagentType: "Explore",
    });
    assert.ok(sub);
    assert.match(sub.detail, /Explore/);

    const nudge = buildWatchdogNudge({
      botName: "TechLead",
      violation: edit,
      stopped: true,
      linkedAliases: ["backend", "frontend"],
    });
    assert.match(nudge, /`backend`, `frontend`/);
    assert.match(nudge, /`block`/);
  });
});

describe("worker wakeup formatting", () => {
  it("formats completed and failed worker reports", () => {
    const del: DelegationRecord = {
      id: "del_1234",
      botId: "bot_test",
      botThreadId: "th_bot",
      workerThreadId: "th_worker",
      projectId: "proj_be",
      projectAlias: "backend",
      title: "Add /orders filter",
      task: "Add date filter",
      presetId: null,
      providerId: "codex",
      model: "gpt-5",
      workspace: "worktree",
      status: "idle",
      awaitingWakeup: false,
      lastOutput: "Added query param from/to.",
      lastError: null,
      resolutionNote: null,
      createdAt: 1,
      updatedAt: 2,
    };
    const msg = formatWorkerWakeupMessage({
      delegation: del,
      outcome: "idle",
      output: del.lastOutput,
      error: null,
    });
    assert.match(msg, /ЗАВЕРШЁН/);
    assert.match(msg, /backend/);
    assert.match(msg, /Added query param/);
    assert.doesNotMatch(msg, /AIF Gate Summary/);
  });

  it("parses valid multi-gate aif-gate-result blocks and flags contract errors", () => {
    const multiOutput = [
      "Проверил план и дифф.",
      "```aif-gate-result",
      JSON.stringify({ schema_version: 1, gate: "verify", status: "pass", blocking: false, blockers: [] }),
      "```",
      "```aif-gate-result",
      JSON.stringify({
        schema_version: 1,
        gate: "review",
        status: "fail",
        blocking: true,
        blockers: [{ id: "REV-1", severity: "error", file: "src/api.ts", summary: "Missing null guard" }],
      }),
      "```",
    ].join("\n");

    const parsed = parseAifGateResults(multiOutput);
    assert.equal(parsed.found, true);
    assert.equal(parsed.gates.length, 2);
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.trailingTextWarning, false);
    assert.equal(parsed.gates[0]?.gate, "verify");
    assert.equal(parsed.gates[0]?.status, "pass");
    assert.equal(parsed.gates[1]?.gate, "review");
    assert.equal(parsed.gates[1]?.blocking, true);
    assert.equal(parsed.gates[1]?.blockers[0]?.file, "src/api.ts");

    const del: DelegationRecord = {
      id: "del_gate",
      botId: "bot_test",
      botThreadId: "th_bot",
      workerThreadId: "th_worker",
      projectId: "proj_be",
      projectAlias: "backend",
      title: "Verify + Review",
      task: "Run gates",
      presetId: "plan-gates",
      providerId: "antigravity-plus",
      model: "gemini-4-neon",
      workspace: "checkout",
      status: "idle",
      awaitingWakeup: false,
      lastOutput: multiOutput,
      lastError: null,
      resolutionNote: null,
      createdAt: 1,
      updatedAt: 2,
    };
    const msg = formatWorkerWakeupMessage({
      delegation: del,
      outcome: "idle",
      output: multiOutput,
      error: null,
    });
    assert.match(msg, /\[AIF Gate Summary/);
    assert.match(msg, /verify: PASS/);
    assert.match(msg, /review: FAIL \[BLOCKING\]/);
    assert.match(msg, /REV-1 @ src\/api\.ts/);

    const badOutput = [
      "```aif-gate-result",
      JSON.stringify({ schema_version: 1, gate: "security", status: "fail", blocking: true, blockers: [] }),
      "```",
      "Лишний текст после финального блока!",
    ].join("\n");
    const bad = parseAifGateResults(badOutput);
    assert.equal(bad.found, true);
    assert.equal(bad.trailingTextWarning, true);
    assert.equal(bad.errors.length, 1);
  });

  it("formats intercepted worker questions for relay to bot", () => {
    const del: DelegationRecord = {
      id: "del_q",
      botId: "bot_test",
      botThreadId: "th_bot",
      workerThreadId: "th_worker",
      projectId: "proj_fe",
      projectAlias: "frontend",
      title: "Update PDP",
      task: "Fix spacing",
      presetId: "work",
      providerId: "antigravity-plus",
      model: "gemini-4-hydrogen",
      workspace: "checkout",
      status: "idle",
      awaitingWakeup: false,
      lastOutput: null,
      lastError: null,
      resolutionNote: null,
      createdAt: 1,
      updatedAt: 2,
    };
    const relay = formatWorkerInteractionRelayMessage({
      delegation: del,
      kind: "user_question",
      questions: [
        {
          id: "q1",
          prompt: "Какой отступ ставить?",
          options: [{ label: "16px" }, { label: "20px" }],
        },
      ],
    });
    assert.match(relay, /Перехваченный запрос воркера/);
    assert.match(relay, /Какой отступ ставить/);
    assert.match(relay, /16px \| 20px/);
    assert.match(relay, /bot_worker_send/);
  });
});
