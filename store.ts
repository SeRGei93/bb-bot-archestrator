import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type Database from "better-sqlite3";
import type { BotSaveInput, BotThreadSummary } from "./contract.ts";
import {
  agentPresetSchema,
  appendMemoryFact,
  botProjectLinkSchema,
  DEFAULT_SOUL_TEMPLATE,
  forgetMemoryFact,
  MEMORY_MAX_CHARS,
  normalizeSlug,
  NOTE_MAX_CHARS,
  SOUL_MAX_CHARS,
  watchdogViolationSchema,
  type AgentPreset,
  type BotNote,
  type BotProjectLink,
  type BotRecord,
  type DelegationRecord,
  type DelegationStatus,
  type EnforcementLevel,
  type WatchdogViolation,
  type WorkspaceMode,
} from "./shared.ts";

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export const STORE_MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS bots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '🤖',
    color TEXT NOT NULL DEFAULT '#6366f1',
    role TEXT NOT NULL DEFAULT '',
    soul TEXT NOT NULL DEFAULT '',
    memory TEXT NOT NULL DEFAULT '',
    memory_sha256 TEXT NOT NULL,
    provider_id TEXT,
    model TEXT,
    reasoning_level TEXT,
    permission_mode TEXT,
    enforcement TEXT NOT NULL DEFAULT 'guard',
    auto_wakeup INTEGER NOT NULL DEFAULT 1,
    projects_json TEXT NOT NULL DEFAULT '[]',
    presets_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bot_threads (
    thread_id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    is_main INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bot_threads_bot ON bot_threads(bot_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS delegations (
    id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    bot_thread_id TEXT NOT NULL,
    worker_thread_id TEXT NOT NULL UNIQUE,
    project_id TEXT NOT NULL,
    project_alias TEXT NOT NULL,
    title TEXT NOT NULL,
    task TEXT NOT NULL,
    preset_id TEXT,
    provider_id TEXT,
    model TEXT,
    workspace TEXT NOT NULL DEFAULT 'worktree',
    status TEXT NOT NULL DEFAULT 'running',
    awaiting_wakeup INTEGER NOT NULL DEFAULT 1,
    last_output TEXT,
    last_error TEXT,
    resolution_note TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_delegations_bot ON delegations(bot_id, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_delegations_worker ON delegations(worker_thread_id)`,
  `CREATE TABLE IF NOT EXISTS bot_notes (
    bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    content TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (bot_id, slug)
  )`,
  `CREATE TABLE IF NOT EXISTS watchdog_threads (
    thread_id TEXT PRIMARY KEY,
    last_seq INTEGER NOT NULL DEFAULT 0,
    seen_ids_json TEXT NOT NULL DEFAULT '[]',
    violations_json TEXT NOT NULL DEFAULT '[]',
    nudged_turns_json TEXT NOT NULL DEFAULT '{}',
    stopped_turns_json TEXT NOT NULL DEFAULT '[]'
  )`,
];

export interface WatchdogThreadState {
  threadId: string;
  lastSeq: number;
  seenIds: string[];
  violations: WatchdogViolation[];
  nudgedTurns: Record<string, number>;
  stoppedTurns: string[];
}

export class MemoryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryConflictError";
  }
}

interface BotDbRow {
  id: string;
  name: string;
  emoji: string;
  color: string;
  role: string;
  soul: string;
  memory: string;
  memory_sha256: string;
  provider_id: string | null;
  model: string | null;
  reasoning_level: string | null;
  permission_mode: string | null;
  enforcement: string;
  auto_wakeup: number;
  projects_json: string;
  presets_json: string;
  created_at: number;
  updated_at: number;
}

interface DelegationDbRow {
  id: string;
  bot_id: string;
  bot_thread_id: string;
  worker_thread_id: string;
  project_id: string;
  project_alias: string;
  title: string;
  task: string;
  preset_id: string | null;
  provider_id: string | null;
  model: string | null;
  workspace: string;
  status: string;
  awaiting_wakeup: number;
  last_output: string | null;
  last_error: string | null;
  resolution_note: string | null;
  created_at: number;
  updated_at: number;
}

interface WatchdogDbRow {
  thread_id: string;
  last_seq: number;
  seen_ids_json: string;
  violations_json: string;
  nudged_turns_json: string;
  stopped_turns_json: string;
}

function safeJsonArray<T>(raw: string, parse: (item: unknown) => T | null): T[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: T[] = [];
    for (const item of parsed) {
      const value = parse(item);
      if (value !== null) out.push(value);
    }
    return out;
  } catch {
    return [];
  }
}

function rowToBot(row: BotDbRow): BotRecord {
  const projects = safeJsonArray<BotProjectLink>(row.projects_json, (item) => {
    const res = botProjectLinkSchema.safeParse(item);
    return res.success ? res.data : null;
  });
  const presets = safeJsonArray<AgentPreset>(row.presets_json, (item) => {
    const res = agentPresetSchema.safeParse(item);
    return res.success ? res.data : null;
  });
  const enforcement =
    row.enforcement === "off" || row.enforcement === "guard" || row.enforcement === "block"
      ? row.enforcement
      : "guard";
  const reasoningLevel =
    row.reasoning_level === "low" ||
    row.reasoning_level === "medium" ||
    row.reasoning_level === "high" ||
    row.reasoning_level === "xhigh"
      ? row.reasoning_level
      : null;
  const permissionMode =
    row.permission_mode === "accept-edits" ||
    row.permission_mode === "auto" ||
    row.permission_mode === "full"
      ? row.permission_mode
      : null;

  return {
    id: row.id,
    name: row.name,
    emoji: row.emoji,
    color: row.color,
    role: row.role,
    soul: row.soul,
    memory: row.memory,
    memorySha256: row.memory_sha256,
    providerId: row.provider_id,
    model: row.model,
    reasoningLevel,
    permissionMode,
    enforcement,
    autoWakeup: row.auto_wakeup === 1,
    projects,
    presets,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToDelegation(row: DelegationDbRow): DelegationRecord {
  const workspace: WorkspaceMode = row.workspace === "checkout" ? "checkout" : "worktree";
  const validStatuses: ReadonlySet<string> = new Set([
    "running",
    "idle",
    "completed",
    "failed",
    "rejected",
    "deleted",
  ]);
  const status = (validStatuses.has(row.status) ? row.status : "running") as DelegationStatus;
  return {
    id: row.id,
    botId: row.bot_id,
    botThreadId: row.bot_thread_id,
    workerThreadId: row.worker_thread_id,
    projectId: row.project_id,
    projectAlias: row.project_alias,
    title: row.title,
    task: row.task,
    presetId: row.preset_id,
    providerId: row.provider_id,
    model: row.model,
    workspace,
    status,
    awaitingWakeup: row.awaiting_wakeup === 1,
    lastOutput: row.last_output,
    lastError: row.last_error,
    resolutionNote: row.resolution_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class BotOrchestratorStore {
  private readonly db: Database.Database;
  private readonly exportRoot: (() => string | null) | undefined;

  constructor(db: Database.Database, exportRoot?: () => string | null) {
    this.db = db;
    this.exportRoot = exportRoot;
    this.db.pragma("foreign_keys = ON");
  }

  listBots(): BotRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM bots ORDER BY created_at ASC, name ASC")
      .all() as BotDbRow[];
    return rows.map(rowToBot);
  }

  getBot(botId: string): BotRecord | null {
    const row = this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId) as BotDbRow | undefined;
    return row ? rowToBot(row) : null;
  }

  requireBot(botId: string): BotRecord {
    const bot = this.getBot(botId);
    if (!bot) throw new Error(`Bot not found: ${botId}`);
    return bot;
  }

  saveBot(input: BotSaveInput, now = Date.now()): BotRecord {
    const existing = input.id ? this.getBot(input.id) : null;
    const id = existing ? existing.id : input.id ?? `bot_${randomUUID().slice(0, 8)}`;
    const name = input.name.trim();
    const emoji = input.emoji?.trim() || existing?.emoji || "🤖";
    const color = input.color?.trim() || existing?.color || "#6366f1";
    const role = input.role !== undefined ? input.role.trim() : (existing?.role ?? "");
    const soul =
      input.soul !== undefined
        ? input.soul.slice(0, SOUL_MAX_CHARS)
        : (existing?.soul ?? DEFAULT_SOUL_TEMPLATE);
    const memory =
      input.memory !== undefined
        ? input.memory.slice(0, MEMORY_MAX_CHARS)
        : (existing?.memory ?? "");
    const memorySha256 = sha256Text(memory);
    const providerId =
      input.providerId !== undefined ? input.providerId : (existing?.providerId ?? null);
    const model = input.model !== undefined ? input.model : (existing?.model ?? null);
    const reasoningLevel =
      input.reasoningLevel !== undefined
        ? input.reasoningLevel
        : (existing?.reasoningLevel ?? null);
    const permissionMode =
      input.permissionMode !== undefined
        ? input.permissionMode
        : (existing?.permissionMode ?? null);
    const enforcement = input.enforcement ?? existing?.enforcement ?? "guard";
    const autoWakeup = input.autoWakeup ?? existing?.autoWakeup ?? true;
    const projects = dedupeProjects(input.projects ?? existing?.projects ?? []);
    const presets = dedupePresets(input.presets ?? existing?.presets ?? []);
    const createdAt = existing?.createdAt ?? now;

    if (existing) {
      this.db
        .prepare(
          `UPDATE bots SET
            name = ?, emoji = ?, color = ?, role = ?, soul = ?, memory = ?, memory_sha256 = ?,
            provider_id = ?, model = ?, reasoning_level = ?, permission_mode = ?,
            enforcement = ?, auto_wakeup = ?, projects_json = ?, presets_json = ?, updated_at = ?
          WHERE id = ?`,
        )
        .run(
          name,
          emoji,
          color,
          role,
          soul,
          memory,
          memorySha256,
          providerId,
          model,
          reasoningLevel,
          permissionMode,
          enforcement,
          autoWakeup ? 1 : 0,
          JSON.stringify(projects),
          JSON.stringify(presets),
          now,
          id,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO bots (
            id, name, emoji, color, role, soul, memory, memory_sha256,
            provider_id, model, reasoning_level, permission_mode,
            enforcement, auto_wakeup, projects_json, presets_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          name,
          emoji,
          color,
          role,
          soul,
          memory,
          memorySha256,
          providerId,
          model,
          reasoningLevel,
          permissionMode,
          enforcement,
          autoWakeup ? 1 : 0,
          JSON.stringify(projects),
          JSON.stringify(presets),
          createdAt,
          now,
        );
    }

    const saved = this.requireBot(id);
    this.mirrorBotFiles(saved);
    return saved;
  }

  setBotEnforcement(botId: string, enforcement: EnforcementLevel, now = Date.now()): BotRecord {
    const bot = this.requireBot(botId);
    this.db
      .prepare("UPDATE bots SET enforcement = ?, updated_at = ? WHERE id = ?")
      .run(enforcement, now, bot.id);
    const saved = this.requireBot(bot.id);
    this.mirrorBotFiles(saved);
    return saved;
  }

  deleteBot(botId: string): boolean {
    const res = this.db.prepare("DELETE FROM bots WHERE id = ?").run(botId);
    if (res.changes > 0) {
      this.removeBotMirror(botId);
      return true;
    }
    return false;
  }

  // --- Memory & Notes ---

  appendMemory(botId: string, fact: string, now = Date.now()): { bot: BotRecord; changed: boolean } {
    const bot = this.requireBot(botId);
    const next = appendMemoryFact(bot.memory, fact, now);
    if (next === bot.memory) return { bot, changed: false };
    const sha = sha256Text(next);
    this.db
      .prepare("UPDATE bots SET memory = ?, memory_sha256 = ?, updated_at = ? WHERE id = ?")
      .run(next, sha, now, botId);
    const updated = this.requireBot(botId);
    this.mirrorBotFiles(updated);
    return { bot: updated, changed: true };
  }

  forgetMemory(botId: string, text: string, now = Date.now()): { bot: BotRecord; removed: number } {
    const bot = this.requireBot(botId);
    const { next, removed } = forgetMemoryFact(bot.memory, text);
    if (removed === 0) return { bot, removed: 0 };
    const sha = sha256Text(next);
    this.db
      .prepare("UPDATE bots SET memory = ?, memory_sha256 = ?, updated_at = ? WHERE id = ?")
      .run(next, sha, now, botId);
    const updated = this.requireBot(botId);
    this.mirrorBotFiles(updated);
    return { bot: updated, removed };
  }

  overwriteMemory(
    botId: string,
    content: string,
    expectedSha256: string,
    now = Date.now(),
  ): { bot: BotRecord; changed: boolean } {
    const bot = this.requireBot(botId);
    if (bot.memorySha256 !== expectedSha256) {
      throw new MemoryConflictError(
        "MEMORY.md changed since your last read. Call bot_state_read({ target: \"memory\" }), merge the latest facts, and retry with the fresh sha256.",
      );
    }
    if (content.length > MEMORY_MAX_CHARS) {
      throw new Error(`MEMORY.md exceeds maximum length (${MEMORY_MAX_CHARS} chars).`);
    }
    if (content === bot.memory) return { bot, changed: false };
    const sha = sha256Text(content);
    this.db
      .prepare("UPDATE bots SET memory = ?, memory_sha256 = ?, updated_at = ? WHERE id = ?")
      .run(content, sha, now, botId);
    const updated = this.requireBot(botId);
    this.mirrorBotFiles(updated);
    return { bot: updated, changed: true };
  }

  listNotes(botId: string): BotNote[] {
    const rows = this.db
      .prepare("SELECT slug, content, updated_at FROM bot_notes WHERE bot_id = ? ORDER BY slug ASC")
      .all(botId) as Array<{ slug: string; content: string; updated_at: number }>;
    return rows.map((r) => ({ slug: r.slug, content: r.content, updatedAt: r.updated_at }));
  }

  getNote(botId: string, rawSlug: string): BotNote | null {
    const slug = normalizeSlug(rawSlug);
    const row = this.db
      .prepare("SELECT slug, content, updated_at FROM bot_notes WHERE bot_id = ? AND slug = ?")
      .get(botId, slug) as { slug: string; content: string; updated_at: number } | undefined;
    return row ? { slug: row.slug, content: row.content, updatedAt: row.updated_at } : null;
  }

  saveNote(botId: string, rawSlug: string, content: string, now = Date.now()): BotNote {
    this.requireBot(botId);
    const slug = normalizeSlug(rawSlug);
    if (content.length > NOTE_MAX_CHARS) {
      throw new Error(`Note exceeds maximum length (${NOTE_MAX_CHARS} chars).`);
    }
    this.db
      .prepare(
        `INSERT INTO bot_notes (bot_id, slug, content, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(bot_id, slug) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`,
      )
      .run(botId, slug, content, now);
    this.mirrorNoteFile(botId, slug, content);
    return { slug, content, updatedAt: now };
  }

  deleteNote(botId: string, rawSlug: string): boolean {
    const slug = normalizeSlug(rawSlug);
    const res = this.db
      .prepare("DELETE FROM bot_notes WHERE bot_id = ? AND slug = ?")
      .run(botId, slug);
    if (res.changes > 0) {
      this.removeNoteMirror(botId, slug);
      return true;
    }
    return false;
  }

  // --- Bot Threads ---

  listBotThreads(botId?: string): BotThreadSummary[] {
    const rows = (
      botId
        ? this.db
            .prepare(
              "SELECT thread_id, bot_id, is_main, created_at FROM bot_threads WHERE bot_id = ? ORDER BY is_main DESC, created_at DESC",
            )
            .all(botId)
        : this.db
            .prepare(
              "SELECT thread_id, bot_id, is_main, created_at FROM bot_threads ORDER BY is_main DESC, created_at DESC",
            )
            .all()
    ) as Array<{ thread_id: string; bot_id: string; is_main: number; created_at: number }>;
    return rows.map((r) => ({
      threadId: r.thread_id,
      botId: r.bot_id,
      isMain: r.is_main === 1,
      createdAt: r.created_at,
    }));
  }

  getBotIdForThread(threadId: string): string | null {
    const row = this.db
      .prepare("SELECT bot_id FROM bot_threads WHERE thread_id = ?")
      .get(threadId) as { bot_id: string } | undefined;
    return row?.bot_id ?? null;
  }

  registerBotThread(botId: string, threadId: string, makeMain = true, now = Date.now()): void {
    this.requireBot(botId);
    const tx = this.db.transaction(() => {
      if (makeMain) {
        this.db.prepare("UPDATE bot_threads SET is_main = 0 WHERE bot_id = ?").run(botId);
      }
      this.db
        .prepare(
          `INSERT INTO bot_threads (thread_id, bot_id, is_main, created_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(thread_id) DO UPDATE SET bot_id = excluded.bot_id, is_main = excluded.is_main`,
        )
        .run(threadId, botId, makeMain ? 1 : 0, now);
    });
    tx();
  }

  removeBotThread(threadId: string): void {
    this.db.prepare("DELETE FROM bot_threads WHERE thread_id = ?").run(threadId);
    this.db.prepare("DELETE FROM watchdog_threads WHERE thread_id = ?").run(threadId);
  }

  // --- Delegations ---

  createDelegation(params: {
    botId: string;
    botThreadId: string;
    workerThreadId: string;
    projectId: string;
    projectAlias: string;
    title: string;
    task: string;
    presetId: string | null;
    providerId: string | null;
    model: string | null;
    workspace: WorkspaceMode;
    awaitingWakeup: boolean;
    now?: number;
  }): DelegationRecord {
    const now = params.now ?? Date.now();
    const id = `del_${randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        `INSERT INTO delegations (
          id, bot_id, bot_thread_id, worker_thread_id, project_id, project_alias,
          title, task, preset_id, provider_id, model, workspace,
          status, awaiting_wakeup, last_output, last_error, resolution_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        params.botId,
        params.botThreadId,
        params.workerThreadId,
        params.projectId,
        params.projectAlias,
        params.title,
        params.task,
        params.presetId,
        params.providerId,
        params.model,
        params.workspace,
        params.awaitingWakeup ? 1 : 0,
        now,
        now,
      );
    return this.requireDelegation(id);
  }

  getDelegation(id: string): DelegationRecord | null {
    const row = this.db.prepare("SELECT * FROM delegations WHERE id = ?").get(id) as
      | DelegationDbRow
      | undefined;
    return row ? rowToDelegation(row) : null;
  }

  requireDelegation(id: string): DelegationRecord {
    const found = this.getDelegation(id);
    if (!found) throw new Error(`Delegation not found: ${id}`);
    return found;
  }

  getDelegationByWorkerThread(workerThreadId: string): DelegationRecord | null {
    const row = this.db
      .prepare("SELECT * FROM delegations WHERE worker_thread_id = ?")
      .get(workerThreadId) as DelegationDbRow | undefined;
    return row ? rowToDelegation(row) : null;
  }

  listDelegations(filter?: { botId?: string; limit?: number }): DelegationRecord[] {
    const limit = Math.max(1, Math.min(filter?.limit ?? 150, 500));
    const rows = (
      filter?.botId
        ? this.db
            .prepare(
              "SELECT * FROM delegations WHERE bot_id = ? ORDER BY updated_at DESC LIMIT ?",
            )
            .all(filter.botId, limit)
        : this.db
            .prepare("SELECT * FROM delegations ORDER BY updated_at DESC LIMIT ?")
            .all(limit)
    ) as DelegationDbRow[];
    return rows.map(rowToDelegation);
  }

  listActiveDelegations(botId: string): DelegationRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM delegations WHERE bot_id = ? AND status IN ('running', 'idle', 'failed') ORDER BY updated_at DESC LIMIT 50",
      )
      .all(botId) as DelegationDbRow[];
    return rows.map(rowToDelegation);
  }

  updateDelegation(
    id: string,
    patch: Partial<{
      status: DelegationStatus;
      awaitingWakeup: boolean;
      lastOutput: string | null;
      lastError: string | null;
      resolutionNote: string | null;
    }>,
    now = Date.now(),
  ): DelegationRecord {
    const cur = this.requireDelegation(id);
    this.db
      .prepare(
        `UPDATE delegations SET
          status = ?, awaiting_wakeup = ?, last_output = ?, last_error = ?, resolution_note = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? cur.status,
        (patch.awaitingWakeup ?? cur.awaitingWakeup) ? 1 : 0,
        patch.lastOutput !== undefined ? patch.lastOutput : cur.lastOutput,
        patch.lastError !== undefined ? patch.lastError : cur.lastError,
        patch.resolutionNote !== undefined ? patch.resolutionNote : cur.resolutionNote,
        now,
        id,
      );
    return this.requireDelegation(id);
  }

  // --- Watchdog state ---

  getWatchdogState(threadId: string): WatchdogThreadState {
    const row = this.db
      .prepare("SELECT * FROM watchdog_threads WHERE thread_id = ?")
      .get(threadId) as WatchdogDbRow | undefined;
    if (!row) {
      return {
        threadId,
        lastSeq: 0,
        seenIds: [],
        violations: [],
        nudgedTurns: {},
        stoppedTurns: [],
      };
    }
    const seenIds = safeJsonArray<string>(row.seen_ids_json, (x) =>
      typeof x === "string" ? x : null,
    );
    const violations = safeJsonArray<WatchdogViolation>(row.violations_json, (x) => {
      const parsed = watchdogViolationSchema.safeParse(x);
      return parsed.success ? parsed.data : null;
    });
    let nudgedTurns: Record<string, number> = {};
    try {
      const raw = JSON.parse(row.nudged_turns_json);
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        nudgedTurns = Object.fromEntries(
          Object.entries(raw as Record<string, unknown>).filter(([, v]) => typeof v === "number"),
        ) as Record<string, number>;
      }
    } catch {
      nudgedTurns = {};
    }
    const stoppedTurns = safeJsonArray<string>(row.stopped_turns_json, (x) =>
      typeof x === "string" ? x : null,
    );
    return {
      threadId,
      lastSeq: row.last_seq,
      seenIds,
      violations,
      nudgedTurns,
      stoppedTurns,
    };
  }

  saveWatchdogState(state: WatchdogThreadState): void {
    const seen = state.seenIds.slice(-300);
    const violations = state.violations.slice(-50);
    const stopped = state.stoppedTurns.slice(-50);
    const turnEntries = Object.entries(state.nudgedTurns).slice(-50);
    this.db
      .prepare(
        `INSERT INTO watchdog_threads (thread_id, last_seq, seen_ids_json, violations_json, nudged_turns_json, stopped_turns_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET
           last_seq = excluded.last_seq,
           seen_ids_json = excluded.seen_ids_json,
           violations_json = excluded.violations_json,
           nudged_turns_json = excluded.nudged_turns_json,
           stopped_turns_json = excluded.stopped_turns_json`,
      )
      .run(
        state.threadId,
        state.lastSeq,
        JSON.stringify(seen),
        JSON.stringify(violations),
        JSON.stringify(Object.fromEntries(turnEntries)),
        JSON.stringify(stopped),
      );
  }

  // --- Best-effort file mirrors ---

  private mirrorBotFiles(bot: BotRecord): void {
    const root = this.exportRoot?.();
    if (!root) return;
    const dir = path.join(root, "bots", bot.id);
    void (async () => {
      try {
        await mkdir(path.join(dir, "notes"), { recursive: true });
        await Promise.all([
          writeFile(path.join(dir, "SOUL.md"), bot.soul, "utf8"),
          writeFile(path.join(dir, "MEMORY.md"), bot.memory, "utf8"),
          writeFile(
            path.join(dir, "bot.json"),
            JSON.stringify(
              {
                id: bot.id,
                name: bot.name,
                emoji: bot.emoji,
                role: bot.role,
                enforcement: bot.enforcement,
                autoWakeup: bot.autoWakeup,
                projects: bot.projects,
                presets: bot.presets,
              },
              null,
              2,
            ),
            "utf8",
          ),
        ]);
      } catch {
        // Mirror is advisory; SQLite is authoritative.
      }
    })();
  }

  private mirrorNoteFile(botId: string, slug: string, content: string): void {
    const root = this.exportRoot?.();
    if (!root) return;
    const dir = path.join(root, "bots", botId, "notes");
    void (async () => {
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, `${slug}.md`), content, "utf8");
      } catch {
        // Ignore mirror failures.
      }
    })();
  }

  private removeNoteMirror(botId: string, slug: string): void {
    const root = this.exportRoot?.();
    if (!root) return;
    void rm(path.join(root, "bots", botId, "notes", `${slug}.md`), { force: true }).catch(() => {});
  }

  private removeBotMirror(botId: string): void {
    const root = this.exportRoot?.();
    if (!root) return;
    void rm(path.join(root, "bots", botId), { recursive: true, force: true }).catch(() => {});
  }
}

function dedupeProjects(items: readonly BotProjectLink[]): BotProjectLink[] {
  const seenProjects = new Set<string>();
  const seenAliases = new Set<string>();
  const out: BotProjectLink[] = [];
  for (const item of items) {
    const projectId = item.projectId.trim();
    if (!projectId || seenProjects.has(projectId)) continue;
    let alias = item.alias.trim() || projectId;
    let suffix = 2;
    while (seenAliases.has(alias.toLowerCase())) {
      alias = `${item.alias.trim() || "project"}-${suffix++}`;
    }
    seenProjects.add(projectId);
    seenAliases.add(alias.toLowerCase());
    out.push({ ...item, projectId, alias });
  }
  return out;
}

function dedupePresets(items: readonly AgentPreset[]): AgentPreset[] {
  const seen = new Set<string>();
  const out: AgentPreset[] = [];
  for (const item of items) {
    const id = normalizeSlug(item.id || item.label);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...item, id, label: item.label.trim() || id });
  }
  return out;
}
