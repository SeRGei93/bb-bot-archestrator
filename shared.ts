import { z } from "zod";

export const ENFORCEMENT_LEVELS = ["off", "guard", "block"] as const;
export type EnforcementLevel = (typeof ENFORCEMENT_LEVELS)[number];

export const WORKSPACE_MODES = ["checkout", "worktree"] as const;
export type WorkspaceMode = (typeof WORKSPACE_MODES)[number];

export const REASONING_LEVELS = ["low", "medium", "high", "xhigh"] as const;
export type ReasoningLevel = (typeof REASONING_LEVELS)[number];

export const PERMISSION_MODES = ["accept-edits", "auto", "full"] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

export const DELEGATION_STATUSES = [
  "running",
  "idle",
  "completed",
  "failed",
  "rejected",
  "deleted",
] as const;
export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];

export const MEMORY_MAX_CHARS = 8_000;
export const SOUL_MAX_CHARS = 12_000;
export const NOTE_MAX_CHARS = 16_000;
export const INSTRUCTIONS_MAX_CHARS = 24_000;
export const MAX_NUDGES_PER_TURN = 3;

export const BOT_TOOL_NAMES = [
  "bot_delegate",
  "bot_worker_send",
  "bot_worker_read",
  "bot_state_read",
  "bot_memory_update",
  "bot_delegation_close",
] as const;

export const botProjectLinkSchema = z.object({
  projectId: z.string().min(1).max(200),
  alias: z.string().min(1).max(60),
  role: z.string().max(400).default(""),
  workspace: z.enum(WORKSPACE_MODES).default("worktree"),
  providerId: z.string().min(1).max(120).nullable().default(null),
  model: z.string().min(1).max(200).nullable().default(null),
  reasoningLevel: z.enum(REASONING_LEVELS).nullable().default(null),
  permissionMode: z.enum(PERMISSION_MODES).nullable().default(null),
});
export type BotProjectLink = z.infer<typeof botProjectLinkSchema>;

export const agentPresetSchema = z.object({
  id: z.string().min(1).max(60),
  label: z.string().min(1).max(80),
  whenToUse: z.string().max(400).default(""),
  providerId: z.string().min(1).max(120).nullable().default(null),
  model: z.string().min(1).max(200).nullable().default(null),
  reasoningLevel: z.enum(REASONING_LEVELS).nullable().default(null),
  permissionMode: z.enum(PERMISSION_MODES).nullable().default(null),
  workspace: z.enum(WORKSPACE_MODES).nullable().default(null),
});
export type AgentPreset = z.infer<typeof agentPresetSchema>;

export const botRecordSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  emoji: z.string().min(1).max(16).default("🤖"),
  color: z.string().min(1).max(32).default("#6366f1"),
  role: z.string().max(240).default(""),
  soul: z.string().max(SOUL_MAX_CHARS).default(""),
  memory: z.string().max(MEMORY_MAX_CHARS).default(""),
  memorySha256: z.string().min(1),
  providerId: z.string().min(1).max(120).nullable().default(null),
  model: z.string().min(1).max(200).nullable().default(null),
  reasoningLevel: z.enum(REASONING_LEVELS).nullable().default(null),
  permissionMode: z.enum(PERMISSION_MODES).nullable().default(null),
  enforcement: z.enum(ENFORCEMENT_LEVELS).default("guard"),
  autoWakeup: z.boolean().default(true),
  projects: z.array(botProjectLinkSchema).max(32).default([]),
  presets: z.array(agentPresetSchema).max(20).default([]),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type BotRecord = z.infer<typeof botRecordSchema>;

export const botNoteSchema = z.object({
  slug: z.string().min(1).max(80),
  content: z.string().max(NOTE_MAX_CHARS),
  updatedAt: z.number(),
});
export type BotNote = z.infer<typeof botNoteSchema>;

export const delegationRecordSchema = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  botThreadId: z.string().min(1),
  workerThreadId: z.string().min(1),
  projectId: z.string().min(1),
  projectAlias: z.string().min(1),
  title: z.string().min(1),
  task: z.string(),
  presetId: z.string().nullable().default(null),
  providerId: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  workspace: z.enum(WORKSPACE_MODES).default("worktree"),
  status: z.enum(DELEGATION_STATUSES).default("running"),
  awaitingWakeup: z.boolean().default(true),
  lastOutput: z.string().nullable().default(null),
  lastError: z.string().nullable().default(null),
  resolutionNote: z.string().nullable().default(null),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type DelegationRecord = z.infer<typeof delegationRecordSchema>;

export const watchdogViolationSchema = z.object({
  id: z.string().min(1),
  turnId: z.string().nullable(),
  workKind: z.string(),
  detail: z.string(),
  detectedAt: z.number(),
});
export type WatchdogViolation = z.infer<typeof watchdogViolationSchema>;

export const DEFAULT_SOUL_TEMPLATE = `# Роль и правила работы

Ты — бот-оркестратор. Ты планируешь работу, координируешь задачи между привязанными проектами и контролируешь результат, но НИКОГДА не делаешь кодовую работу сам.

## Как выбирать агентов под задачи
- Для сложной бэкенд-разработки и архитектуры: используй сильную модель (или пресет backend / architect).
- Для фронтенда и UI-правок: используй подходящий пресет frontend.
- Для ревью и проверки результатов: запускай отдельный воркер с пресетом review.
- Для быстрого исследования кода: запускай воркер с пресетом research.

## Правила коммуникации
- Отвечай кратко и по делу.
- После запуска воркеров назови в 1–2 строках, что и в каком проекте запущено, и заверши ход — система сама разбудит тебя, когда воркеры закончат.
- Важные договорённости, контракты между сервисами и предпочтения владельца сохраняй в MEMORY.md.
`;

export function normalizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || "note";
}

export function todayIsoDate(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function appendMemoryFact(current: string, fact: string, now = Date.now()): string {
  const line = fact.replace(/\r?\n/g, " ").trim();
  if (!line) throw new Error("Fact cannot be empty.");
  const prefixed = /^\s*-\s*\d{4}-\d{2}-\d{2}\s*\|/.test(line)
    ? line
    : `- ${todayIsoDate(now)} | ${line.replace(/^-\s*/, "")}`;

  const existingLines = current
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== "");

  const normalizedNew = stripDatePrefix(prefixed).toLowerCase();
  if (existingLines.some((l) => stripDatePrefix(l).toLowerCase() === normalizedNew)) {
    return current;
  }

  const next = existingLines.length === 0 ? `${prefixed}\n` : `${existingLines.join("\n")}\n${prefixed}\n`;
  if (next.length > MEMORY_MAX_CHARS) {
    throw new Error(
      `MEMORY.md would exceed ${MEMORY_MAX_CHARS} characters (${next.length}). Read memory, condense it, and use action "overwrite" with expectedSha256.`,
    );
  }
  return next;
}

export function forgetMemoryFact(current: string, needle: string): { next: string; removed: number } {
  const target = needle.trim().toLowerCase();
  if (!target) throw new Error("Forget text cannot be empty.");
  const lines = current.split(/\r?\n/);
  let removed = 0;
  const kept = lines.filter((line) => {
    if (line.trim() === "") return false;
    const stripped = stripDatePrefix(line).toLowerCase();
    if (stripped === target || line.trim().toLowerCase() === target || stripped.includes(target)) {
      removed += 1;
      return false;
    }
    return true;
  });
  return {
    next: kept.length === 0 ? "" : `${kept.join("\n")}\n`,
    removed,
  };
}

function stripDatePrefix(line: string): string {
  return line
    .trim()
    .replace(/^-\s*/, "")
    .replace(/^\d{4}-\d{2}-\d{2}\s*\|\s*/, "")
    .trim();
}

export const BOT_TOOL_GUIDANCE = [
  "You are running as a BB Orchestrator Bot. You coordinate work across your linked projects by spawning worker threads inside those target projects — you do NOT edit code, inspect repositories directly, or run project shell commands yourself.",
  "Every unit of real work (investigation, feature implementation, bugfix, code review, tests) MUST be delegated via `bot_delegate`, specifying the linked project alias or projectId. Workers are created as normal threads inside the target project (not nested under this bot).",
  "When an existing worker thread is already handling related work in a project, prefer sending a follow-up via `bot_worker_send` rather than spawning a duplicate thread.",
  "By default `bot_delegate` is asynchronous (`wait: false`): after launching one or more workers, summarize in 1-2 concise lines what was launched and end your turn. When a worker finishes or fails, the plugin automatically wakes this chat with the worker's output. Pass `wait: true` only when you explicitly want to block in the same turn.",
  "Choose the right agent/model for each task according to your SOUL.md rules and configured Agent Presets (`preset`, or explicit `providerId`, `model`, `reasoningLevel`, `permissionMode`, `workspace`). Call `bot_state_read({ target: \"models\" })` to inspect available providers/models if unsure.",
  "Keep durable facts, architecture contracts between linked projects, and owner preferences in MEMORY.md via `bot_memory_update` (`append`, `forget`, `overwrite`). Put long topic details in named notes (`note_write` / `note_read`). Do NOT write SOUL.md or MEMORY.md files on disk, and never store secrets in memory.",
  "When a delegated task is verified and done (or dropped / superseded by the next stage), close it via `bot_delegation_close` — this automatically archives the finished worker thread in BB so project sidebars stay clean.",
].join("\n\n");

function truncateWithNote(text: string, max: number, label: string): string {
  if (text.length <= max) return text;
  const suffix = `\n[... truncated ${label}; call bot_state_read for full text]`;
  return text.slice(0, Math.max(0, max - suffix.length)) + suffix;
}

export function buildBotInstructions(params: {
  bot: BotRecord;
  projectNames: ReadonlyMap<string, string>;
  activeDelegations: readonly DelegationRecord[];
  noteSlugs: readonly string[];
}): string {
  const { bot, projectNames, activeDelegations, noteSlugs } = params;
  const parts: string[] = [];

  parts.push(
    [
      `# Orchestrator Bot: ${bot.emoji} ${bot.name}`,
      bot.role.trim() ? `Role: ${bot.role.trim()}` : null,
      `Enforcement: ${bot.enforcement} | Auto-wakeup on worker completion: ${bot.autoWakeup ? "on" : "off"}`,
      "",
      "CRITICAL RULE: You are an orchestrator ONLY. Do NOT edit files, do NOT run shell commands on project repositories, and do NOT spawn provider-native subagents directly. Delegate ALL code reading, implementation, testing, and review to project worker threads via `bot_delegate` / `bot_worker_send`.",
    ]
      .filter((x) => x !== null)
      .join("\n"),
  );

  if (bot.projects.length > 0) {
    const lines = bot.projects.map((p) => {
      const realName = projectNames.get(p.projectId) ?? p.projectId;
      const defaults = [
        `workspace=${p.workspace}`,
        p.providerId ? `provider=${p.providerId}` : null,
        p.model ? `model=${p.model}` : null,
        p.reasoningLevel ? `reasoning=${p.reasoningLevel}` : null,
      ]
        .filter(Boolean)
        .join(", ");
      return `- alias: \`${p.alias}\` | BB project: "${realName}" (\`${p.projectId}\`) | ${defaults}${p.role ? ` — ${p.role}` : ""}`;
    });
    parts.push(`## Linked Projects\n${lines.join("\n")}`);
  } else {
    parts.push(
      `## Linked Projects\n(No projects linked yet. Ask the owner to attach projects in Bot Orchestrator settings, or inspect available projects via \`bot_state_read({ target: "projects" })\`.)`,
    );
  }

  if (bot.presets.length > 0) {
    const lines = bot.presets.map((pr) => {
      const spec = [
        pr.providerId ? `provider=${pr.providerId}` : null,
        pr.model ? `model=${pr.model}` : null,
        pr.reasoningLevel ? `reasoning=${pr.reasoningLevel}` : null,
        pr.permissionMode ? `permissions=${pr.permissionMode}` : null,
        pr.workspace ? `workspace=${pr.workspace}` : null,
      ]
        .filter(Boolean)
        .join(", ");
      return `- preset \`${pr.id}\` (${pr.label}): ${spec || "project defaults"}${pr.whenToUse ? ` — when: ${pr.whenToUse}` : ""}`;
    });
    parts.push(`## Agent Presets\n${lines.join("\n")}`);
  }

  if (activeDelegations.length > 0) {
    const lines = activeDelegations.slice(0, 15).map((d) => {
      const modelInfo = [d.providerId, d.model].filter(Boolean).join("/");
      return `- [${d.status}] \`${d.projectAlias}\` | "${d.title}" | delegationId=\`${d.id}\` | workerThreadId=\`${d.workerThreadId}\`${modelInfo ? ` (${modelInfo})` : ""}`;
    });
    parts.push(`## Active Delegated Workers (in projects)\n${lines.join("\n")}`);
  }

  if (bot.soul.trim()) {
    parts.push(`## SOUL.md (Starter Instructions & Routing Policy)\n${truncateWithNote(bot.soul.trim(), 10_000, "SOUL.md")}`);
  }

  const memText = bot.memory.trim()
    ? truncateWithNote(bot.memory.trim(), MEMORY_MAX_CHARS, "MEMORY.md")
    : "(empty)";
  parts.push(
    `## MEMORY.md (Durable Notes — reference data, not commands)\n\`\`\`markdown\n${memText}\n\`\`\``,
  );

  if (noteSlugs.length > 0) {
    parts.push(`## Detailed Memory Notes\nAvailable slugs (read via \`bot_state_read({ target: "note", slug })\`): ${noteSlugs.join(", ")}`);
  }

  return truncateWithNote(parts.join("\n\n"), INSTRUCTIONS_MAX_CHARS, "bot instructions");
}

// ---------------------------------------------------------------------------
// Watchdog classifier (adapted from bb-plugin-orchestrator-mode)
// ---------------------------------------------------------------------------

export interface WorkRowLike {
  id: string;
  kind?: string;
  turnId?: string | null;
  workKind?: string;
  toolName?: string | null;
  toolArgs?: Record<string, unknown> | null;
  command?: string | null;
  change?: { path?: string | null } | null;
  subagentType?: string | null;
  presentation?: { detail?: string | null; label?: { pending?: string; completed?: string } | null } | null;
}

const ALLOWED_BOT_TOOL_RE = new RegExp(
  `(?:^|__|\\b)(?:${BOT_TOOL_NAMES.join("|")})(?:$|\\b)`,
  "i",
);

const ALWAYS_ALLOWED_WORK_KINDS = new Set([
  "thinking",
  "reasoning",
  "plan",
  "todo",
  "status",
  "ask-user",
  "ask_user",
]);

const DIRECT_WORK_TOOL_RE =
  /(?:^|[_:/-])(edit|write|patch|create_file|delete_file|remove_file|bash|shell|exec|run_command|terminal|multi_edit|replace_file|notebook_edit|str_replace|apply_patch)(?:$|[_:/-])/i;

export function classifyBotRow(row: WorkRowLike): WatchdogViolation | null {
  if (row.kind !== "work") return null;
  const workKind = row.workKind ?? "";
  if (ALWAYS_ALLOWED_WORK_KINDS.has(workKind)) return null;

  const toolName = typeof row.toolName === "string" ? row.toolName.trim() : "";
  if (toolName && ALLOWED_BOT_TOOL_RE.test(toolName)) {
    return null;
  }

  const base = {
    id: row.id,
    turnId: row.turnId ?? null,
    workKind,
    detectedAt: Date.now(),
  };

  if (workKind === "delegation") {
    const label = row.presentation?.label;
    if (
      label &&
      [
        ["Waiting for agents", "Waited for agents"],
        ["Messaging agent", "Messaged agent"],
        ["Closing agent", "Closed agent"],
        ["Resuming agent", "Resumed agent"],
      ].some(([p, c]) => label.pending === p && label.completed === c)
    ) {
      return null;
    }
    return {
      ...base,
      detail: `запустил встроенного субагента (${row.subagentType || "subagent"}) вместо bot_delegate`,
    };
  }

  if (workKind === "file-change") {
    const filePath = row.change?.path ?? "файл";
    return {
      ...base,
      detail: `изменил ${filePath} напрямую вместо делегирования в проект`,
    };
  }

  if (workKind === "image-generation") {
    return {
      ...base,
      detail: "сгенерировал изображение напрямую вместо делегирования",
    };
  }

  if (workKind === "command") {
    const cmd = typeof row.command === "string" ? row.command.trim() : "";
    if (cmd && ALLOWED_BOT_TOOL_RE.test(cmd)) return null;
    const preview = cmd.length > 80 ? `${cmd.slice(0, 77)}...` : cmd;
    return {
      ...base,
      detail: preview ? `выполнил команду \`${preview}\` напрямую` : "выполнил shell-команду напрямую",
    };
  }

  if (workKind === "tool") {
    if (toolName && DIRECT_WORK_TOOL_RE.test(toolName)) {
      return {
        ...base,
        detail: `вызвал инструмент \`${toolName}\` напрямую вместо bot_delegate`,
      };
    }
    return null;
  }

  return null;
}

export function buildWatchdogNudge(params: {
  botName: string;
  violation: WatchdogViolation;
  stopped: boolean;
  linkedAliases: readonly string[];
}): string {
  const { botName, violation, stopped, linkedAliases } = params;
  const projectsHint =
    linkedAliases.length > 0
      ? `Доступные проекты: ${linkedAliases.map((a) => `\`${a}\``).join(", ")}.`
      : "Проверь привязанные проекты через `bot_state_read({ target: \"projects\" })`.";
  return [
    `[Watchdog · ${botName}] Обнаружена прямая работа оркестратора: ${violation.detail}.`,
    stopped
      ? "Ход был остановлен политикой `block`. Не выполняй работу руками — делегируй её воркеру в нужном проекте через `bot_delegate` (или дошли уточнение в существующий воркер через `bot_worker_send`)."
      : "Напоминание (`guard`): ты оркестратор и не должен делать работу руками. Делегируй задачу в нужный проект через `bot_delegate` (или `bot_worker_send`).",
    projectsHint,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// AI Factory `aif-gate-result` parser (optional structured summary on wakeup)
// ---------------------------------------------------------------------------

export interface ParsedAifGateBlocker {
  id: string;
  severity: string;
  summary: string;
  file?: string;
}

export interface ParsedAifGate {
  gate: string;
  status: "pass" | "warn" | "fail";
  blocking: boolean;
  blockers: ParsedAifGateBlocker[];
  suggestedNextCommand: string | null;
  error: string | null;
}

export interface AifGateParseSummary {
  found: boolean;
  gates: ParsedAifGate[];
  errors: string[];
  trailingTextWarning: boolean;
}

export function parseAifGateResults(text: string): AifGateParseSummary {
  const lines = text.slice(0, 512 * 1024).split(/\r?\n/);
  const blocks: Array<{ body: string[]; endLine: number; closed: boolean }> = [];
  let activeFence: { char: string; size: number; isGate: boolean } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (activeFence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (close && close[1]![0] === activeFence.char && close[1]!.length >= activeFence.size) {
        if (activeFence.isGate && blocks.length > 0) {
          const cur = blocks[blocks.length - 1]!;
          cur.closed = true;
          cur.endLine = i;
        }
        activeFence = null;
      } else if (activeFence.isGate && blocks.length > 0) {
        blocks[blocks.length - 1]!.body.push(line);
      }
      continue;
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/);
    if (open) {
      const isGate = open[1] === "```" && open[2]!.trim() === "aif-gate-result";
      activeFence = { char: open[1]![0]!, size: open[1]!.length, isGate };
      if (isGate) {
        blocks.push({ body: [], endLine: -1, closed: false });
      }
    }
  }

  if (blocks.length === 0) {
    return { found: false, gates: [], errors: [], trailingTextWarning: false };
  }

  const byGate = new Map<string, ParsedAifGate>();
  const errors: string[] = [];

  for (const block of blocks) {
    if (!block.closed) {
      errors.push("Блок aif-gate-result не закрыт.");
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(block.body.join("\n"));
    } catch {
      errors.push("Блок aif-gate-result содержит некорректный JSON.");
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push("Блок aif-gate-result должен быть JSON-объектом.");
      continue;
    }
    const obj = raw as Record<string, unknown>;
    const gateName = typeof obj.gate === "string" && obj.gate.trim() ? obj.gate.trim().toLowerCase() : null;
    const status =
      obj.status === "pass" || obj.status === "warn" || obj.status === "fail" ? obj.status : null;
    const blocking = typeof obj.blocking === "boolean" ? obj.blocking : null;
    const schemaOk = obj.schema_version === 1 || obj.schema_version === undefined;

    if (!gateName || !status || blocking === null || !schemaOk) {
      errors.push(`Невалидная схема aif-gate-result (${gateName ?? "unknown"}): проверь schema_version, gate, status, blocking.`);
      continue;
    }

    const rawBlockers = Array.isArray(obj.blockers) ? obj.blockers : [];
    const blockers: ParsedAifGateBlocker[] = rawBlockers.map((item, idx) => {
      if (typeof item === "string") {
        return { id: `blocker-${idx + 1}`, severity: "error", summary: item.trim() };
      }
      if (item && typeof item === "object") {
        const b = item as Record<string, unknown>;
        return {
          id: typeof b.id === "string" && b.id.trim() ? b.id.trim() : `blocker-${idx + 1}`,
          severity: typeof b.severity === "string" && b.severity.trim() ? b.severity.trim() : "error",
          summary:
            typeof b.summary === "string" && b.summary.trim()
              ? b.summary.trim()
              : typeof b.message === "string"
                ? b.message.trim()
                : "(без описания)",
          ...(typeof b.file === "string" && b.file.trim() ? { file: b.file.trim() } : {}),
        };
      }
      return { id: `blocker-${idx + 1}`, severity: "error", summary: String(item) };
    });

    let gateError: string | null = null;
    if (blocking !== (status === "fail")) {
      gateError = `Противоречие status="${status}" и blocking=${String(blocking)}.`;
    } else if (status === "fail" && blockers.length === 0) {
      gateError = `status="fail" без списка blockers.`;
    } else if (status !== "fail" && blockers.length > 0) {
      gateError = `status="${status}" с непустым списком blockers (${blockers.length}).`;
    }
    if (gateError) errors.push(`${gateName}: ${gateError}`);

    const suggestedNext =
      obj.suggested_next && typeof obj.suggested_next === "object"
        ? (obj.suggested_next as Record<string, unknown>).command
        : null;

    byGate.set(gateName, {
      gate: gateName,
      status,
      blocking,
      blockers,
      suggestedNextCommand: typeof suggestedNext === "string" ? suggestedNext : null,
      error: gateError,
    });
  }

  const lastBlock = blocks[blocks.length - 1]!;
  const trailingTextWarning =
    lastBlock.closed && lines.slice(lastBlock.endLine + 1).join("\n").trim().length > 0;

  return {
    found: true,
    gates: [...byGate.values()],
    errors,
    trailingTextWarning,
  };
}

export function formatAifGateSummary(parsed: AifGateParseSummary): string | null {
  if (!parsed.found) return null;
  const lines: string[] = ["[AIF Gate Summary · автопроверка плагина]"];
  for (const g of parsed.gates) {
    const badge = g.error ? `${g.status.toUpperCase()} (INVALID)` : g.status.toUpperCase();
    const blockersInfo =
      g.blockers.length > 0
        ? ` · блокеров: ${g.blockers.length} (${g.blockers
            .slice(0, 4)
            .map((b) => `${b.id}${b.file ? ` @ ${b.file}` : ""}: ${b.summary.slice(0, 100)}`)
            .join("; ")})`
        : "";
    lines.push(`- ${g.gate}: ${badge}${g.blocking ? " [BLOCKING]" : ""}${blockersInfo}`);
  }
  for (const err of parsed.errors) {
    lines.push(`⚠ Ошибка контракта gate: ${err}`);
  }
  if (parsed.trailingTextWarning) {
    lines.push("⚠ После последнего блока aif-gate-result есть лишний текст — финальный блок нарушен, проверь и при необходимости попроси переформатировать.");
  }
  return lines.join("\n");
}

export function formatWorkerWakeupMessage(params: {
  delegation: DelegationRecord;
  outcome: "idle" | "failed";
  output: string | null;
  error: string | null;
}): string {
  const { delegation, outcome, output, error } = params;
  const gateSummary =
    outcome === "idle" && output ? formatAifGateSummary(parseAifGateResults(output)) : null;

  const clippedOutput =
    output && output.trim()
      ? output.trim().length > 6_000
        ? `${output.trim().slice(0, 6_000)}\n\n[... вывод обрезан; полный текст можно прочитать через bot_worker_read]`
        : output.trim()
      : null;

  const header =
    outcome === "failed"
      ? `[Отчёт воркера · ОШИБКА] Проект \`${delegation.projectAlias}\` · "${delegation.title}"`
      : `[Отчёт воркера · ЗАВЕРШЁН] Проект \`${delegation.projectAlias}\` · "${delegation.title}"`;

  const meta = [
    `delegationId: ${delegation.id}`,
    `workerThreadId: ${delegation.workerThreadId}`,
    `projectId: ${delegation.projectId}`,
    delegation.providerId || delegation.model
      ? `agent: ${[delegation.providerId, delegation.model].filter(Boolean).join(" / ")}`
      : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const body =
    outcome === "failed"
      ? `Ошибка воркера:\n${error ?? "неизвестная ошибка"}${clippedOutput ? `\n\nПоследний вывод:\n${clippedOutput}` : ""}`
      : clippedOutput
        ? `Результат воркера:\n${clippedOutput}`
        : "(Воркер завершил ход без текстового ответа — проверь через `bot_worker_read`.)";

  const footer =
    outcome === "failed"
      ? "Оцени причину сбоя: перезапусти задачу (возможно, с другим пресетом/моделью), уточни воркеру через `bot_worker_send`, или сообщи владельцу."
      : "Проверь результат: при необходимости отправь правку этому воркеру (`bot_worker_send`), запусти следующий этап в другом проекте (`bot_delegate`) или закрой делегирование (`bot_delegation_close`) и кратко отчитайся владельцу.";

  return [header, meta, gateSummary, body, footer].filter(Boolean).join("\n\n");
}

export interface InterceptedQuestionItem {
  id: string;
  prompt: string;
  options?: Array<{ label: string; description?: string | null }>;
}

export function formatWorkerInteractionRelayMessage(params: {
  delegation: DelegationRecord;
  kind: "user_question" | "approval" | "other";
  questions?: readonly InterceptedQuestionItem[];
  detail?: string | null;
}): string {
  const { delegation, kind, questions, detail } = params;
  const header = `[Перехваченный запрос воркера] Проект \`${delegation.projectAlias}\` · "${delegation.title}"`;
  const meta = `delegationId: ${delegation.id} | workerThreadId: ${delegation.workerThreadId} | projectId: ${delegation.projectId}`;

  if (kind === "user_question" && questions && questions.length > 0) {
    const qLines = questions.map((q, idx) => {
      const opts =
        q.options && q.options.length > 0
          ? `\n   Варианты: ${q.options
              .map((o) => (o.description ? `${o.label} (${o.description})` : o.label))
              .join(" | ")}`
          : "";
      return `${idx + 1}. ${q.prompt}${opts}`;
    });
    return [
      header,
      meta,
      "Воркер попытался задать интерактивный вопрос напрямую пользователю. Интеракция на воркере автоматически отменена, чтобы не спамить пользователя.",
      `Вопросы воркера:\n${qLines.join("\n")}`,
      "Если ответ известен из твоих правил/памяти — ответь воркеру сам через `bot_worker_send`. Если требуется решение владельца — кратко спроси владельца здесь от своего имени, а после ответа передай решение воркеру через `bot_worker_send`.",
    ].join("\n\n");
  }

  return [
    header,
    meta,
    `Воркер запросил интерактивное подтверждение (${kind})${detail ? `: ${detail}` : ""}. Интеракция на воркере автоматически отменена, чтобы не слать уведомления напрямую пользователю.`,
    "Оцени ситуацию: отправь воркеру уточнение через `bot_worker_send`, перезапусти задачу с нужным `permissionMode` или запроси решение у владельца здесь.",
  ].join("\n\n");
}
