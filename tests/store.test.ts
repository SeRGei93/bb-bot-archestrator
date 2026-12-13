import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Database from "better-sqlite3";
import { BotOrchestratorStore, MemoryConflictError, STORE_MIGRATIONS } from "../store.ts";

function makeStore() {
  const db = new Database(":memory:");
  for (const sql of STORE_MIGRATIONS) {
    db.exec(sql);
  }
  return new BotOrchestratorStore(db);
}

describe("BotOrchestratorStore", () => {
  it("creates, updates, and deletes bots with multi-project links and presets", () => {
    const store = makeStore();
    const bot = store.saveBot({
      name: "Fullstack Lead",
      projects: [
        {
          projectId: "p1",
          alias: "backend",
          role: "API",
          workspace: "worktree",
          providerId: null,
          model: null,
          reasoningLevel: null,
          permissionMode: null,
        },
        {
          projectId: "p2",
          alias: "frontend",
          role: "Web",
          workspace: "checkout",
          providerId: null,
          model: null,
          reasoningLevel: null,
          permissionMode: null,
        },
      ],
      presets: [
        {
          id: "review",
          label: "Review",
          whenToUse: "PR check",
          providerId: "codex",
          model: "gpt-5",
          reasoningLevel: "high",
          permissionMode: null,
          workspace: null,
        },
      ],
    });

    assert.equal(bot.projects.length, 2);
    assert.equal(bot.presets.length, 1);
    assert.equal(store.listBots().length, 1);

    const updated = store.setBotEnforcement(bot.id, "block");
    assert.equal(updated.enforcement, "block");

    assert.equal(store.deleteBot(bot.id), true);
    assert.equal(store.listBots().length, 0);
  });

  it("enforces sha256 optimistic locking on memory overwrite and tracks notes", () => {
    const store = makeStore();
    const bot = store.saveBot({ name: "Lead" });

    const r1 = store.appendMemory(bot.id, "Use strict TypeScript");
    assert.equal(r1.changed, true);

    assert.throws(
      () => store.overwriteMemory(bot.id, "stale", bot.memorySha256),
      MemoryConflictError,
    );

    const r2 = store.overwriteMemory(bot.id, "- 2026-12-13 | Condensed", r1.bot.memorySha256);
    assert.equal(r2.changed, true);

    const note = store.saveNote(bot.id, "API Contract", "# Orders v2");
    assert.equal(note.slug, "api-contract");
    assert.equal(store.getNote(bot.id, "api-contract")?.content, "# Orders v2");
    assert.equal(store.deleteNote(bot.id, "api-contract"), true);
  });

  it("tracks bot threads and cross-project delegations independently", () => {
    const store = makeStore();
    const bot = store.saveBot({ name: "Lead" });
    store.registerBotThread(bot.id, "th_bot_1", true);
    assert.equal(store.getBotIdForThread("th_bot_1"), bot.id);

    const del = store.createDelegation({
      botId: bot.id,
      botThreadId: "th_bot_1",
      workerThreadId: "th_worker_be",
      projectId: "proj_be",
      projectAlias: "backend",
      title: "Add endpoint",
      task: "Implement GET /orders",
      presetId: null,
      providerId: "codex",
      model: "gpt-5",
      workspace: "worktree",
      awaitingWakeup: true,
    });

    assert.equal(store.getDelegationByWorkerThread("th_worker_be")?.id, del.id);
    assert.equal(store.listActiveDelegations(bot.id).length, 1);

    store.updateDelegation(del.id, { status: "completed", awaitingWakeup: false });
    assert.equal(store.listActiveDelegations(bot.id).length, 0);
  });
});
