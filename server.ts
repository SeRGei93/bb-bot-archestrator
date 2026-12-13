import {
  cliCommand,
  defineCli,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  rpcContract,
  type ProjectSummary,
  type ProviderSummary,
} from "./contract";
import {
  BOT_TOOL_GUIDANCE,
  BOT_TOOL_NAMES,
  buildBotInstructions,
  buildWatchdogNudge,
  classifyBotRow,
  formatWorkerInteractionRelayMessage,
  formatWorkerWakeupMessage,
  MAX_NUDGES_PER_TURN,
  PERMISSION_MODES,
  REASONING_LEVELS,
  WORKSPACE_MODES,
  type BotProjectLink,
  type BotRecord,
  type PermissionMode,
  type ReasoningLevel,
  type WorkRowLike,
  type WorkspaceMode,
} from "./shared";
import { BotOrchestratorStore, STORE_MIGRATIONS } from "./store";

const CHANGED_CHANNEL = "bots-changed";
const WORKER_WAIT_DEFAULT_MS = 180_000;

interface ExecutionFields {
  providerId?: string;
  model?: string;
  reasoningLevel?: ReasoningLevel;
  permissionMode?: PermissionMode;
}

function buildExecutionInputSources(exec: ExecutionFields) {
  const sources: Record<string, "explicit"> = {};
  if (exec.providerId) sources.providerId = "explicit";
  if (exec.model) sources.model = "explicit";
  if (exec.reasoningLevel) sources.reasoningLevel = "explicit";
  if (exec.permissionMode) sources.permissionMode = "explicit";
  return Object.keys(sources).length > 0 ? sources : undefined;
}

export default async function plugin(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, STORE_MIGRATIONS);

  const store = new BotOrchestratorStore(db, () => {
    try {
      return bb.storage.experimental_directory();
    } catch {
      return null;
    }
  });

  const projectNames = new Map<string, string>();
  const watchdogLocks = new Map<string, Promise<void>>();
  const wakeupInFlight = new Set<string>();

  function publish() {
    bb.realtime.publish(CHANGED_CHANNEL, { ts: Date.now() });
  }

  async function refreshProjectNames(): Promise<ProjectSummary[]> {
    try {
      const raw = await bb.sdk.projects.list({ includePersonal: true });
      projectNames.clear();
      const summaries: ProjectSummary[] = [];
      for (const p of raw) {
        projectNames.set(p.id, p.name);
        summaries.push({
          id: p.id,
          name: p.name,
          isPersonal: p.kind === "personal",
        });
      }
      return summaries;
    } catch (err) {
      bb.log.warn(`Failed to list projects: ${String(err)}`);
      return [];
    }
  }

  async function loadProviders(): Promise<ProviderSummary[]> {
    try {
      const system = (await bb.sdk.providers.models()) as unknown as {
        providers?: Array<{ id: string; name?: string; displayName?: string }>;
        models?: Array<{ id: string; name?: string; displayName?: string; providerId?: string; routeProviderId?: string }>;
      };
      const providersRaw = system.providers ?? [];
      const modelsRaw = system.models ?? [];

      const byProvider = new Map<string, ProviderSummary>();
      for (const p of providersRaw) {
        byProvider.set(p.id, {
          id: p.id,
          name: p.displayName || p.name || p.id,
          models: [],
        });
      }
      for (const m of modelsRaw) {
        const pid = m.providerId ?? m.routeProviderId;
        if (!pid) continue;
        let entry = byProvider.get(pid);
        if (!entry) {
          entry = { id: pid, name: pid, models: [] };
          byProvider.set(pid, entry);
        }
        entry.models.push({
          id: m.id,
          name: m.displayName || m.name || m.id,
          providerId: pid,
        });
      }

      // Fetch per-provider models when global list returned none for a provider
      for (const entry of byProvider.values()) {
        if (entry.models.length > 0) continue;
        try {
          const per = (await bb.sdk.providers.models({ providerId: entry.id })) as unknown as {
            models?: Array<{ id: string; name?: string; displayName?: string; providerId?: string }>;
          };
          const list = per.models ?? [];
          for (const m of list) {
            entry.models.push({
              id: m.id,
              name: m.displayName || m.name || m.id,
              providerId: m.providerId ?? entry.id,
            });
          }
        } catch {
          // Ignore individual provider lookup errors.
        }
      }

      return [...byProvider.values()].sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
      bb.log.warn(`Failed to load providers: ${String(err)}`);
      return [];
    }
  }

  async function findPersonalProjectId(): Promise<string> {
    const projects = await refreshProjectNames();
    const personal = projects.find((p) => p.isPersonal);
    if (personal) return personal.id;
    if (projects.length > 0) return projects[0]!.id;
    throw new Error("No BB projects available to create a bot chat.");
  }

  function resolveBotForThread(threadId: string, pluginMetadata?: Readonly<Record<string, unknown>>): BotRecord | null {
    const mappedId = store.getBotIdForThread(threadId);
    if (mappedId) return store.getBot(mappedId);
    const metaBotId =
      pluginMetadata && typeof pluginMetadata.botId === "string" ? pluginMetadata.botId : null;
    if (metaBotId) {
      const bot = store.getBot(metaBotId);
      if (bot) {
        // Persist late-discovered binding so future sync calls see it.
        try {
          store.registerBotThread(bot.id, threadId, false);
        } catch {
          // Ignore race.
        }
        return bot;
      }
    }
    return null;
  }

  function buildInstructionsForBot(bot: BotRecord): string {
    const activeDelegations = store.listActiveDelegations(bot.id);
    const noteSlugs = store.listNotes(bot.id).map((n) => n.slug);
    return buildBotInstructions({
      bot,
      projectNames,
      activeDelegations,
      noteSlugs,
    });
  }

  async function resolveProjectLink(bot: BotRecord, ref: string): Promise<BotProjectLink> {
    const trimmed = ref.trim();
    const lower = trimmed.toLowerCase();
    const byAlias = bot.projects.find((p) => p.alias.toLowerCase() === lower);
    if (byAlias) return byAlias;
    const byId = bot.projects.find((p) => p.projectId === trimmed);
    if (byId) return byId;

    await refreshProjectNames();
    const byName = bot.projects.find(
      (p) => (projectNames.get(p.projectId) ?? "").toLowerCase() === lower,
    );
    if (byName) return byName;

    const available = bot.projects.map((p) => `${p.alias} (${projectNames.get(p.projectId) ?? p.projectId})`).join(", ");
    throw new Error(
      `Project "${ref}" is not linked to bot "${bot.name}". Linked projects: ${available || "(none)"}.`,
    );
  }

  async function waitForWorkerOutput(workerThreadId: string, timeoutMs: number): Promise<{
    status: string;
    output: string | null;
    timedOut: boolean;
  }> {
    const deadline = Date.now() + timeoutMs;
    try {
      await bb.sdk.threads.wait({ threadId: workerThreadId, status: "idle", timeoutMs });
    } catch {
      // Wait rejects on timeout or error status — read actual status below.
    }
    const thread = await bb.sdk.threads.get({ threadId: workerThreadId });
    const status = thread.status;
    if (Date.now() >= deadline && status !== "idle" && status !== "error") {
      return { status, output: null, timedOut: true };
    }
    let output: string | null = null;
    try {
      const res = await bb.sdk.threads.output({ threadId: workerThreadId });
      output = (res as { output?: string | null }).output ?? null;
    } catch {
      output = null;
    }
    return { status, output, timedOut: false };
  }

  async function readWorkerOutputSafe(workerThreadId: string, fallback: string | null = null): Promise<string | null> {
    if (fallback && fallback.trim()) return fallback;
    try {
      const res = await bb.sdk.threads.output({ threadId: workerThreadId });
      return (res as { output?: string | null }).output ?? null;
    } catch {
      return fallback;
    }
  }

  async function spawnBotChat(bot: BotRecord, initialPrompt: string): Promise<string> {
    const prompt = initialPrompt.trim();
    if (!prompt) {
      throw new Error("Initial prompt is required to spawn a bot chat.");
    }
    const personalProjectId = await findPersonalProjectId();
    const exec: ExecutionFields = {
      ...(bot.providerId ? { providerId: bot.providerId } : {}),
      ...(bot.model ? { model: bot.model } : {}),
      ...(bot.reasoningLevel ? { reasoningLevel: bot.reasoningLevel } : {}),
      ...(bot.permissionMode ? { permissionMode: bot.permissionMode } : {}),
    };
    const sources = buildExecutionInputSources(exec);

    const spawned = await bb.sdk.threads.spawn({
      projectId: personalProjectId,
      environment: { type: "project-default" },
      title: `${bot.emoji} ${bot.name}`,
      prompt,
      ...exec,
      ...(sources ? { executionInputSources: sources } : {}),
      pluginMetadata: {
        role: "bot",
        botId: bot.id,
      },
    });
    store.registerBotThread(bot.id, spawned.id, true);
    publish();
    return spawned.id;
  }

  // Warm up project names cache on load (non-blocking)
  void refreshProjectNames();

  // -------------------------------------------------------------------------
  // 1. Agent configuration (injects SOUL, MEMORY, Projects, Presets, Tools)
  // -------------------------------------------------------------------------
  bb.agents.configure((ctx) => {
    const bot = resolveBotForThread(ctx.thread.id, ctx.pluginMetadata);
    if (!bot) {
      return { tools: [], skills: [] };
    }
    return {
      tools: [...BOT_TOOL_NAMES],
      skills: ["bot-orchestrator"],
      instructions: buildInstructionsForBot(bot),
    };
  });

  // -------------------------------------------------------------------------
  // 2. Agent tools for Bot Orchestrator threads
  // -------------------------------------------------------------------------
  bb.agents.registerTool({
    name: "bot_delegate",
    description:
      "Delegate a task by launching a normal worker thread directly inside one of this bot's linked projects (appears in that project, NOT under the bot). Supports agent presets, explicit provider/model/reasoning overrides, checkout/worktree choice, and async auto-wakeup (default) or sync wait.",
    instructions: BOT_TOOL_GUIDANCE,
    parameters: z.object({
      project: z
        .string()
        .min(1)
        .describe("Linked project alias (e.g. 'backend', 'frontend'), project name, or BB projectId."),
      title: z.string().min(1).max(140).describe("Short clear title for the worker thread in the project."),
      task: z
        .string()
        .min(1)
        .max(24_000)
        .describe(
          "Self-contained brief for the worker: goal, relevant context/contracts, constraints, and what to return in the final answer.",
        ),
      preset: z
        .string()
        .min(1)
        .max(60)
        .optional()
        .describe("Optional agent preset id configured on this bot (e.g. 'backend', 'frontend', 'review')."),
      providerId: z.string().min(1).max(120).optional().describe("Optional explicit BB providerId override."),
      model: z.string().min(1).max(200).optional().describe("Optional explicit model id override."),
      reasoningLevel: z.enum(REASONING_LEVELS).optional().describe("Optional reasoning level override."),
      permissionMode: z.enum(PERMISSION_MODES).optional().describe("Optional permission mode override."),
      workspace: z
        .enum(WORKSPACE_MODES)
        .optional()
        .describe("Where to run in the target project: 'worktree' (isolated git worktree) or 'checkout' (project default)."),
      hostId: z
        .string()
        .min(1)
        .max(120)
        .optional()
        .describe("Optional BB machine/host ID (e.g. 'host_p7ai4m5zce' or 'host_ned9in4i2z') when a project exists on multiple machines."),
      workspacePath: z
        .string()
        .min(1)
        .max(400)
        .optional()
        .describe("Optional checkout directory path on the target host (used with workspace='checkout')."),
      wait: z
        .boolean()
        .optional()
        .describe("Default false (async: ends immediately and wakes this bot automatically when worker finishes). Set true to block and return the worker output in this turn."),
      timeoutMs: z.number().int().min(5_000).max(600_000).optional(),
    }),
    execute: async (input, ctx) => {
      const bot = resolveBotForThread(ctx.threadId);
      if (!bot) throw new Error("This thread is not bound to an Orchestrator Bot.");

      const projectLink = await resolveProjectLink(bot, input.project);
      const preset = input.preset
        ? bot.presets.find((p) => p.id.toLowerCase() === input.preset!.trim().toLowerCase())
        : undefined;
      if (input.preset && !preset) {
        const available = bot.presets.map((p) => p.id).join(", ");
        throw new Error(
          `Unknown preset "${input.preset}". Available presets: ${available || "(none)"}.`,
        );
      }

      // Precedence: explicit tool args > preset > project link defaults
      const providerId = input.providerId ?? preset?.providerId ?? projectLink.providerId ?? undefined;
      const model = input.model ?? preset?.model ?? projectLink.model ?? undefined;
      const reasoningLevel =
        input.reasoningLevel ?? preset?.reasoningLevel ?? projectLink.reasoningLevel ?? undefined;
      const permissionMode =
        input.permissionMode ?? preset?.permissionMode ?? projectLink.permissionMode ?? undefined;
      const workspace: WorkspaceMode =
        input.workspace ?? preset?.workspace ?? projectLink.workspace ?? "worktree";

      const exec: ExecutionFields = {
        ...(providerId ? { providerId } : {}),
        ...(model ? { model } : {}),
        ...(reasoningLevel ? { reasoningLevel } : {}),
        ...(permissionMode ? { permissionMode } : {}),
      };
      const sources = buildExecutionInputSources(exec);

      const environment =
        workspace === "worktree"
          ? {
              type: "host" as const,
              ...(input.hostId ? { hostId: input.hostId.trim() } : {}),
              workspace: {
                type: "managed-worktree" as const,
                baseBranch: { kind: "default" as const },
              },
            }
          : input.hostId || input.workspacePath
            ? {
                type: "host" as const,
                ...(input.hostId ? { hostId: input.hostId.trim() } : {}),
                workspace: {
                  type: "unmanaged" as const,
                  path: input.workspacePath?.trim() ?? null,
                },
              }
            : { type: "project-default" as const };

      const workerPrompt = [
        `[Делегированная задача от оркестратора «${bot.name}»]`,
        "",
        input.task.trim(),
        "",
        "---",
        "Выполни задачу самостоятельно в этом проекте. ВАЖНО: ты автономный воркер — НИКОГДА не вызывай интерактивные инструменты вопросов пользователю (AskUserQuestion / ask_question / интерактивные формы) и не жди прямого ответа пользователя. Если не хватает бизнес-решения или подтверждения — остановись и верни вопросы текстом в блоке OPEN_QUESTIONS, чтобы бот-оркестратор сам решил их или спросил владельца. В финальном ответе кратко и структурированно укажи: что сделано, какие файлы/контракты изменены, результаты проверок и есть ли открытые вопросы или блокеры.",
      ].join("\n");

      // Attach parentThreadId + parentNotifications: "off" so BB treats the
      // worker as a silent child thread (no direct user app/push notifications).
      // Our BotOrchestratorSidebar still renders every worker directly inside
      // its target project (projectLink.projectId), NOT nested under the bot.
      const spawned = await bb.sdk.threads.spawn({
        projectId: projectLink.projectId,
        environment,
        title: input.title.trim(),
        prompt: workerPrompt,
        parentThreadId: ctx.threadId,
        parentNotifications: "off",
        senderThreadId: ctx.threadId,
        ...exec,
        ...(sources ? { executionInputSources: sources } : {}),
        pluginMetadata: {
          role: "worker",
          orchestratedByBotId: bot.id,
          orchestratedByBotName: bot.name,
          orchestratorThreadId: ctx.threadId,
          projectAlias: projectLink.alias,
        },
      });

      const shouldWait = input.wait === true;
      const delegation = store.createDelegation({
        botId: bot.id,
        botThreadId: ctx.threadId,
        workerThreadId: spawned.id,
        projectId: projectLink.projectId,
        projectAlias: projectLink.alias,
        title: input.title.trim(),
        task: input.task.trim().slice(0, 2_000),
        presetId: preset?.id ?? null,
        providerId: providerId ?? null,
        model: model ?? null,
        workspace,
        awaitingWakeup: !shouldWait && bot.autoWakeup,
      });
      publish();

      if (!shouldWait) {
        return JSON.stringify({
          ok: true,
          mode: "async",
          delegationId: delegation.id,
          workerThreadId: delegation.workerThreadId,
          projectAlias: delegation.projectAlias,
          projectId: delegation.projectId,
          projectName: projectNames.get(delegation.projectId) ?? delegation.projectId,
          workspace,
          providerId: delegation.providerId,
          model: delegation.model,
          autoWakeup: bot.autoWakeup,
          note: bot.autoWakeup
            ? "Worker launched in target project. Reply concisely to the user and end your turn — you will be woken automatically when it finishes."
            : "Worker launched in target project. Auto-wakeup is off; check status later with bot_worker_read.",
        });
      }

      const settled = await waitForWorkerOutput(
        delegation.workerThreadId,
        input.timeoutMs ?? WORKER_WAIT_DEFAULT_MS,
      );
      if (settled.timedOut) {
        store.updateDelegation(delegation.id, {
          status: "running",
          awaitingWakeup: bot.autoWakeup,
        });
        publish();
        return JSON.stringify({
          ok: true,
          mode: "wait-timed-out",
          delegationId: delegation.id,
          workerThreadId: delegation.workerThreadId,
          status: settled.status,
          note: "Worker is still running; switched to async auto-wakeup.",
        });
      }

      const nextStatus = settled.status === "error" ? "failed" : "idle";
      store.updateDelegation(delegation.id, {
        status: nextStatus,
        awaitingWakeup: false,
        lastOutput: settled.output,
      });
      publish();
      return JSON.stringify({
        ok: true,
        mode: "sync",
        delegationId: delegation.id,
        workerThreadId: delegation.workerThreadId,
        status: nextStatus,
        output: settled.output,
      });
    },
  });

  bb.agents.registerTool({
    name: "bot_worker_send",
    description:
      "Send a follow-up message or correction to an existing delegated worker thread inside its project instead of spawning a duplicate thread.",
    parameters: z.object({
      delegationId: z.string().min(1).optional().describe("Delegation id (del_...)."),
      workerThreadId: z.string().min(1).optional().describe("Worker thread id."),
      message: z.string().min(1).max(16_000).describe("Follow-up instructions for the worker."),
      wait: z.boolean().optional().describe("Default false (async auto-wakeup). Set true to wait."),
      timeoutMs: z.number().int().min(5_000).max(600_000).optional(),
    }),
    execute: async (input, ctx) => {
      const bot = resolveBotForThread(ctx.threadId);
      if (!bot) throw new Error("This thread is not bound to an Orchestrator Bot.");

      const delegation = input.delegationId
        ? store.getDelegation(input.delegationId)
        : input.workerThreadId
          ? store.getDelegationByWorkerThread(input.workerThreadId)
          : null;
      if (!delegation || delegation.botId !== bot.id) {
        throw new Error("Delegation not found for this bot.");
      }

      const shouldWait = input.wait === true;
      store.updateDelegation(delegation.id, {
        status: "running",
        awaitingWakeup: !shouldWait && bot.autoWakeup,
        lastError: null,
      });
      publish();

      await bb.sdk.threads.send({
        threadId: delegation.workerThreadId,
        mode: "queue-if-active",
        senderThreadId: ctx.threadId,
        input: [{ type: "text", text: input.message.trim(), mentions: [] }],
      });

      if (!shouldWait) {
        return JSON.stringify({
          ok: true,
          mode: "async",
          delegationId: delegation.id,
          workerThreadId: delegation.workerThreadId,
          autoWakeup: bot.autoWakeup,
        });
      }

      const settled = await waitForWorkerOutput(
        delegation.workerThreadId,
        input.timeoutMs ?? WORKER_WAIT_DEFAULT_MS,
      );
      if (settled.timedOut) {
        store.updateDelegation(delegation.id, {
          status: "running",
          awaitingWakeup: bot.autoWakeup,
        });
        publish();
        return JSON.stringify({
          ok: true,
          mode: "wait-timed-out",
          delegationId: delegation.id,
          workerThreadId: delegation.workerThreadId,
          status: settled.status,
        });
      }

      const nextStatus = settled.status === "error" ? "failed" : "idle";
      store.updateDelegation(delegation.id, {
        status: nextStatus,
        awaitingWakeup: false,
        lastOutput: settled.output,
      });
      publish();
      return JSON.stringify({
        ok: true,
        mode: "sync",
        delegationId: delegation.id,
        workerThreadId: delegation.workerThreadId,
        status: nextStatus,
        output: settled.output,
      });
    },
  });

  bb.agents.registerTool({
    name: "bot_worker_read",
    description:
      "Read live status and latest output of a specific delegated worker thread, or list this bot's delegations when no id is supplied.",
    parameters: z.object({
      delegationId: z.string().min(1).optional(),
      workerThreadId: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    execute: async (input, ctx) => {
      const bot = resolveBotForThread(ctx.threadId);
      if (!bot) throw new Error("This thread is not bound to an Orchestrator Bot.");

      if (!input.delegationId && !input.workerThreadId) {
        const list = store.listDelegations({ botId: bot.id, limit: input.limit ?? 20 });
        return JSON.stringify({
          delegations: list.map((d) => ({
            id: d.id,
            workerThreadId: d.workerThreadId,
            projectAlias: d.projectAlias,
            projectId: d.projectId,
            title: d.title,
            status: d.status,
            providerId: d.providerId,
            model: d.model,
            updatedAt: d.updatedAt,
          })),
        });
      }

      const delegation = input.delegationId
        ? store.getDelegation(input.delegationId)
        : store.getDelegationByWorkerThread(input.workerThreadId!);
      if (!delegation || delegation.botId !== bot.id) {
        throw new Error("Delegation not found for this bot.");
      }

      let liveStatus: string = delegation.status;
      try {
        liveStatus = (await bb.sdk.threads.get({ threadId: delegation.workerThreadId })).status;
      } catch {
        // Keep stored status if thread lookup fails.
      }
      const output = await readWorkerOutputSafe(delegation.workerThreadId, delegation.lastOutput);
      return JSON.stringify({
        delegation,
        liveThreadStatus: liveStatus,
        output,
      });
    },
  });

  bb.agents.registerTool({
    name: "bot_state_read",
    description:
      "Read this bot's private state: identity (SOUL.md), memory (MEMORY.md + sha256), projects (linked + available BB projects), presets, notes list, a specific note by slug, or live BB provider/model catalog.",
    parameters: z.object({
      target: z.enum(["identity", "memory", "projects", "presets", "notes", "note", "models"]),
      slug: z.string().min(1).max(80).optional().describe("Required when target is 'note'."),
    }),
    execute: async (input, ctx) => {
      const bot = resolveBotForThread(ctx.threadId);
      if (!bot) throw new Error("This thread is not bound to an Orchestrator Bot.");

      switch (input.target) {
        case "identity":
          return JSON.stringify({
            id: bot.id,
            name: bot.name,
            emoji: bot.emoji,
            role: bot.role,
            enforcement: bot.enforcement,
            autoWakeup: bot.autoWakeup,
            soul: bot.soul,
            updatedAt: bot.updatedAt,
          });
        case "memory":
          return JSON.stringify({
            content: bot.memory,
            sha256: bot.memorySha256,
            length: bot.memory.length,
            maxLength: 8_000,
          });
        case "projects": {
          const allProjects = await refreshProjectNames();
          return JSON.stringify({
            linked: bot.projects.map((p) => ({
              ...p,
              projectName: projectNames.get(p.projectId) ?? p.projectId,
            })),
            availableInBb: allProjects.filter((p) => !p.isPersonal),
          });
        }
        case "presets":
          return JSON.stringify({ presets: bot.presets });
        case "notes":
          return JSON.stringify({
            notes: store.listNotes(bot.id).map((n) => ({
              slug: n.slug,
              length: n.content.length,
              updatedAt: n.updatedAt,
            })),
          });
        case "note": {
          if (!input.slug) throw new Error("Supply `slug` when target is 'note'.");
          const note = store.getNote(bot.id, input.slug);
          return JSON.stringify({ note });
        }
        case "models": {
          const providers = await loadProviders();
          return JSON.stringify({ providers });
        }
      }
    },
  });

  bb.agents.registerTool({
    name: "bot_memory_update",
    description:
      "Update this bot's durable MEMORY.md (append one dated fact, forget a matching fact, or overwrite whole content with expectedSha256) or write/delete detailed topic notes under memory notes.",
    parameters: z.object({
      action: z.enum(["append", "forget", "overwrite", "note_write", "note_delete"]),
      fact: z.string().min(1).max(1_000).optional().describe("Used by 'append' or 'forget'."),
      content: z.string().max(16_000).optional().describe("Used by 'overwrite' or 'note_write'."),
      expectedSha256: z.string().min(1).optional().describe("Required for 'overwrite' (from bot_state_read memory)."),
      slug: z.string().min(1).max(80).optional().describe("Required for 'note_write' or 'note_delete'."),
    }),
    execute: async (input, ctx) => {
      const bot = resolveBotForThread(ctx.threadId);
      if (!bot) throw new Error("This thread is not bound to an Orchestrator Bot.");

      switch (input.action) {
        case "append": {
          if (!input.fact) throw new Error("Supply `fact` for action 'append'.");
          const res = store.appendMemory(bot.id, input.fact);
          publish();
          return JSON.stringify({
            ok: true,
            changed: res.changed,
            sha256: res.bot.memorySha256,
            length: res.bot.memory.length,
          });
        }
        case "forget": {
          if (!input.fact) throw new Error("Supply `fact` for action 'forget'.");
          const res = store.forgetMemory(bot.id, input.fact);
          publish();
          return JSON.stringify({
            ok: true,
            removed: res.removed,
            sha256: res.bot.memorySha256,
            length: res.bot.memory.length,
          });
        }
        case "overwrite": {
          if (input.content === undefined || !input.expectedSha256) {
            throw new Error("Supply both `content` and `expectedSha256` for action 'overwrite'.");
          }
          const res = store.overwriteMemory(bot.id, input.content, input.expectedSha256);
          publish();
          return JSON.stringify({
            ok: true,
            changed: res.changed,
            sha256: res.bot.memorySha256,
            length: res.bot.memory.length,
          });
        }
        case "note_write": {
          if (!input.slug || input.content === undefined) {
            throw new Error("Supply `slug` and `content` for action 'note_write'.");
          }
          const note = store.saveNote(bot.id, input.slug, input.content);
          publish();
          return JSON.stringify({ ok: true, note });
        }
        case "note_delete": {
          if (!input.slug) throw new Error("Supply `slug` for action 'note_delete'.");
          const deleted = store.deleteNote(bot.id, input.slug);
          publish();
          return JSON.stringify({ ok: true, deleted });
        }
      }
    },
  });

  async function archiveWorkerThreadSafe(workerThreadId: string): Promise<boolean> {
    await bb.sdk.threads.markRead({ threadId: workerThreadId }).catch(() => {});
    try {
      await bb.sdk.threads.archive({ threadId: workerThreadId });
      return true;
    } catch (err) {
      bb.log.warn(`Failed to archive worker thread ${workerThreadId}: ${String(err)}`);
      return false;
    }
  }

  bb.agents.registerTool({
    name: "bot_delegation_close",
    description:
      "Mark a delegated worker task as completed or rejected with an optional summary note, and archive the worker thread in BB (default true) so finished workers do not clutter the project sidebar.",
    parameters: z.object({
      delegationId: z.string().min(1),
      status: z.enum(["completed", "rejected"]),
      note: z.string().max(1_000).optional(),
      archive: z
        .boolean()
        .optional()
        .describe("Default true: archive the worker thread in BB. Set false only if the user needs the worker thread to stay visible in the sidebar."),
    }),
    execute: async (input, ctx) => {
      const bot = resolveBotForThread(ctx.threadId);
      if (!bot) throw new Error("This thread is not bound to an Orchestrator Bot.");
      const existing = store.getDelegation(input.delegationId);
      if (!existing || existing.botId !== bot.id) {
        throw new Error("Delegation not found for this bot.");
      }
      const updated = store.updateDelegation(existing.id, {
        status: input.status,
        awaitingWakeup: false,
        resolutionNote: input.note?.trim() || null,
      });
      const archived =
        input.archive === false ? false : await archiveWorkerThreadSafe(existing.workerThreadId);
      publish();
      return JSON.stringify({ ok: true, archived, delegation: updated });
    },
  });

  // -------------------------------------------------------------------------
  // 3. Auto-wakeup when a delegated worker thread settles (idle / failed)
  // -------------------------------------------------------------------------
  async function handleWorkerSettled(
    workerThreadId: string,
    outcome: "idle" | "failed",
    eventOutput: string | null,
    eventError: string | null,
  ) {
    const delegation = store.getDelegationByWorkerThread(workerThreadId);
    if (!delegation) return;
    if (wakeupInFlight.has(delegation.id)) return;

    const bot = store.getBot(delegation.botId);
    await bb.sdk.threads.markRead({ threadId: workerThreadId }).catch(() => {});
    const output = await readWorkerOutputSafe(workerThreadId, eventOutput ?? delegation.lastOutput);
    const shouldWake = delegation.awaitingWakeup && (bot?.autoWakeup ?? false);

    const updated = store.updateDelegation(delegation.id, {
      status: outcome === "failed" ? "failed" : "idle",
      awaitingWakeup: false,
      lastOutput: output,
      lastError: outcome === "failed" ? (eventError ?? "Worker thread failed") : null,
    });
    publish();

    if (!shouldWake || !bot) return;
    wakeupInFlight.add(delegation.id);
    try {
      const wakeupText = formatWorkerWakeupMessage({
        delegation: updated,
        outcome,
        output,
        error: updated.lastError,
      });
      await bb.sdk.threads.send({
        threadId: updated.botThreadId,
        mode: "queue-if-active",
        input: [{ type: "text", text: wakeupText, mentions: [] }],
      });
    } catch (err) {
      bb.log.warn(
        `Failed to wake bot thread ${updated.botThreadId} for delegation ${updated.id}: ${String(err)}`,
      );
    } finally {
      wakeupInFlight.delete(delegation.id);
    }
  }

  bb.events.on("thread.idle", async (payload) => {
    const thread = payload.thread;
    const text = (payload as { lastAssistantText?: string | null }).lastAssistantText ?? null;
    await handleWorkerSettled(thread.id, "idle", text, null);
  });

  bb.events.on("thread.failed", async (payload) => {
    const thread = payload.thread;
    const err = (payload as { error?: string | null }).error ?? null;
    await handleWorkerSettled(thread.id, "failed", null, err);
  });

  bb.events.on("interaction.pending", async ({ thread, interaction }) => {
    const delegation = store.getDelegationByWorkerThread(thread.id);
    if (!delegation) return;

    // Never let a delegated worker show direct interactive prompts/notifications
    // to the user — cancel the interaction on the worker and relay it to the bot.
    try {
      await bb.sdk.threads.interactions.cancel({
        threadId: thread.id,
        interactionId: interaction.id,
      });
    } catch (err) {
      bb.log.warn(
        `Failed to cancel worker interaction ${interaction.id} on ${thread.id}: ${String(err)}`,
      );
      if (interaction.payload.kind === "approval") {
        try {
          await bb.sdk.threads.interactions.resolve({
            threadId: thread.id,
            interactionId: interaction.id,
            resolution: { decision: "deny" },
          });
        } catch {
          // Ignore fallback failure.
        }
      }
    }

    await bb.sdk.threads.markRead({ threadId: thread.id }).catch(() => {});

    // Suppress duplicate idle wakeup caused by cancelling this interaction.
    store.updateDelegation(delegation.id, {
      status: "idle",
      awaitingWakeup: false,
    });
    publish();

    const payload = interaction.payload;
    let relayText: string;
    if (payload.kind === "user_question") {
      relayText = formatWorkerInteractionRelayMessage({
        delegation,
        kind: "user_question",
        questions: payload.questions.map((q) => ({
          id: q.id,
          prompt: q.prompt,
          options: q.options?.map((o) => ({ label: o.label, description: o.description })),
        })),
      });
    } else if (payload.kind === "approval") {
      const subject = payload.subject;
      const detail =
        subject.kind === "command"
          ? subject.command
          : payload.reason ?? subject.kind;
      relayText = formatWorkerInteractionRelayMessage({
        delegation,
        kind: "approval",
        detail,
      });
    } else {
      relayText = formatWorkerInteractionRelayMessage({
        delegation,
        kind: "other",
        detail: "title" in payload && typeof payload.title === "string" ? payload.title : payload.kind,
      });
    }

    try {
      await bb.sdk.threads.send({
        threadId: delegation.botThreadId,
        mode: "queue-if-active",
        input: [{ type: "text", text: relayText, mentions: [] }],
      });
    } catch (err) {
      bb.log.warn(
        `Failed to relay worker interaction ${interaction.id} to bot thread ${delegation.botThreadId}: ${String(err)}`,
      );
    }
  });

  bb.events.on("thread.deleted", ({ thread }) => {
    const botId = store.getBotIdForThread(thread.id);
    if (botId) {
      store.removeBotThread(thread.id);
      publish();
      return;
    }
    const del = store.getDelegationByWorkerThread(thread.id);
    if (del) {
      store.updateDelegation(del.id, { status: "deleted", awaitingWakeup: false });
      publish();
    }
  });

  // -------------------------------------------------------------------------
  // 4. Watchdog: detects & intervenes when a bot thread tries direct work
  // -------------------------------------------------------------------------
  function enqueueWatchdogScan(threadId: string) {
    const prev = watchdogLocks.get(threadId) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => runWatchdogScan(threadId))
      .finally(() => {
        if (watchdogLocks.get(threadId) === next) {
          watchdogLocks.delete(threadId);
        }
      });
    watchdogLocks.set(threadId, next);
  }

  async function runWatchdogScan(threadId: string) {
    const botId = store.getBotIdForThread(threadId);
    if (!botId) return;
    const bot = store.getBot(botId);
    if (!bot || bot.enforcement === "off") return;

    let timeline: { items?: Array<WorkRowLike & { sequence?: number }> };
    try {
      timeline = (await bb.sdk.threads.timeline({ threadId })) as {
        items?: Array<WorkRowLike & { sequence?: number }>;
      };
    } catch {
      return;
    }

    const items = Array.isArray(timeline.items) ? timeline.items : [];
    const state = store.getWatchdogState(threadId);
    const seen = new Set(state.seenIds);
    let maxSeq = state.lastSeq;
    let changed = false;
    let latestViolation: ReturnType<typeof classifyBotRow> = null;

    for (const row of items) {
      const seq = typeof row.sequence === "number" ? row.sequence : 0;
      if (seq > maxSeq) maxSeq = seq;
      if (seq > 0 && seq <= state.lastSeq) continue;
      if (!row.id || seen.has(row.id)) continue;
      seen.add(row.id);
      changed = true;

      const violation = classifyBotRow(row);
      if (violation) {
        state.violations.push(violation);
        latestViolation = violation;
      }
    }

    if (!changed) return;
    state.lastSeq = maxSeq;
    state.seenIds = [...seen];

    if (!latestViolation) {
      store.saveWatchdogState(state);
      return;
    }

    const turnKey = latestViolation.turnId ?? "unknown";
    const priorNudges = state.nudgedTurns[turnKey] ?? 0;
    let stopped = false;

    if (bot.enforcement === "block" && !state.stoppedTurns.includes(turnKey)) {
      try {
        await bb.sdk.threads.stop({ threadId });
        state.stoppedTurns.push(turnKey);
        stopped = true;
      } catch (err) {
        bb.log.warn(`Watchdog stop failed on ${threadId}: ${String(err)}`);
      }
    }

    if (priorNudges < MAX_NUDGES_PER_TURN) {
      state.nudgedTurns[turnKey] = priorNudges + 1;
      store.saveWatchdogState(state);
      publish();
      try {
        const nudge = buildWatchdogNudge({
          botName: bot.name,
          violation: latestViolation,
          stopped,
          linkedAliases: bot.projects.map((p) => p.alias),
        });
        await bb.sdk.threads.send({
          threadId,
          mode: "queue-if-active",
          input: [{ type: "text", text: nudge, mentions: [] }],
        });
      } catch (err) {
        bb.log.warn(`Watchdog nudge failed on ${threadId}: ${String(err)}`);
      }
    } else {
      store.saveWatchdogState(state);
      publish();
    }
  }

  bb.events.on("experimental_thread.events", ({ thread }) => {
    if (store.getBotIdForThread(thread.id)) {
      enqueueWatchdogScan(thread.id);
    }
  });

  // -------------------------------------------------------------------------
  // 5. RPC API for UI
  // -------------------------------------------------------------------------
  bb.rpc.register(rpcContract, {
    overview: async () => {
      const [projects, providers] = await Promise.all([refreshProjectNames(), loadProviders()]);
      const personal = projects.find((p) => p.isPersonal)?.id ?? null;
      return {
        bots: store.listBots(),
        botThreads: store.listBotThreads(),
        delegations: store.listDelegations({ limit: 150 }),
        projects,
        providers,
        personalProjectId: personal,
      };
    },
    bot_save: async (input) => {
      const bot = store.saveBot(input);
      publish();
      return { bot };
    },
    bot_delete: async ({ botId }) => {
      const deleted = store.deleteBot(botId);
      publish();
      return { deleted };
    },
    bot_open_chat: async ({ botId, forceNew, initialPrompt }) => {
      const bot = store.requireBot(botId);
      if (!forceNew) {
        const existing = store.listBotThreads(bot.id);
        for (const row of existing) {
          try {
            const live = await bb.sdk.threads.get({ threadId: row.threadId });
            if (!live.archivedAt) {
              return { threadId: live.id, created: false };
            }
          } catch {
            store.removeBotThread(row.threadId);
          }
        }
      }
      if (initialPrompt?.trim()) {
        const threadId = await spawnBotChat(bot, initialPrompt);
        return { threadId, created: true };
      }
      return { threadId: null, created: false };
    },
    bot_create_chat: async ({ botId, request }) => {
      const bot = store.requireBot(botId);
      const spawnArgs = {
        ...(request as unknown as Parameters<typeof bb.sdk.threads.spawn>[0]),
        pluginMetadata: {
          role: "bot",
          botId: bot.id,
        },
      };
      const spawned = await bb.sdk.threads.spawn(spawnArgs);
      store.registerBotThread(bot.id, spawned.id, true);
      publish();
      return { threadId: spawned.id };
    },
    bot_set_enforcement: async ({ botId, enforcement }) => {
      const bot = store.setBotEnforcement(botId, enforcement);
      publish();
      return { bot };
    },
    bot_notes_list: async ({ botId }) => ({
      notes: store.listNotes(botId),
    }),
    bot_note_save: async ({ botId, slug, content }) => {
      const note = store.saveNote(botId, slug, content);
      publish();
      return { note };
    },
    bot_note_delete: async ({ botId, slug }) => {
      const deleted = store.deleteNote(botId, slug);
      publish();
      return { deleted };
    },
    thread_binding: async ({ threadId }) => {
      const botId = store.getBotIdForThread(threadId);
      if (botId) {
        const bot = store.getBot(botId);
        if (bot) {
          const active = store
            .listActiveDelegations(bot.id)
            .filter((d) => d.status === "running").length;
          const wd = store.getWatchdogState(threadId);
          return {
            kind: "bot" as const,
            bot,
            delegation: null,
            activeWorkersCount: active,
            violations: wd.violations.slice(-10),
          };
        }
      }
      const del = store.getDelegationByWorkerThread(threadId);
      if (del) {
        const bot = store.getBot(del.botId);
        return {
          kind: "worker" as const,
          bot,
          delegation: del,
          activeWorkersCount: 0,
          violations: [],
        };
      }
      return {
        kind: "none" as const,
        bot: null,
        delegation: null,
        activeWorkersCount: 0,
        violations: [],
      };
    },
    thread_prompt_preview: async ({ threadId }) => {
      const botId = store.getBotIdForThread(threadId);
      if (!botId) return { instructions: null };
      const bot = store.getBot(botId);
      if (!bot) return { instructions: null };
      await refreshProjectNames();
      return { instructions: buildInstructionsForBot(bot) };
    },
    delegation_close: async ({ delegationId, status, note }) => {
      const delegation = store.updateDelegation(delegationId, {
        status,
        awaitingWakeup: false,
        resolutionNote: note?.trim() || null,
      });
      await archiveWorkerThreadSafe(delegation.workerThreadId);
      publish();
      return { delegation };
    },
  });

  // -------------------------------------------------------------------------
  // 6. CLI: `bb bot-orchestrator ...`
  // -------------------------------------------------------------------------
  bb.cli.register(
    defineCli({
      name: "bot-orchestrator",
      summary: "Manage orchestrator bots and delegated project worker threads",
      commands: {
        list: cliCommand({
          summary: "List orchestrator bots",
          options: {
            json: { type: "boolean", description: "Output JSON" },
          },
          run: async ({ options }) => {
            await refreshProjectNames();
            const bots = store.listBots();
            if (options.json) {
              return { exitCode: 0, stdout: `${JSON.stringify({ bots }, null, 2)}\n` };
            }
            if (bots.length === 0) {
              return { exitCode: 0, stdout: "No orchestrator bots yet.\n" };
            }
            const out = bots
              .map((b) => {
                const projs = b.projects.map((p) => p.alias).join(", ") || "—";
                return `${b.emoji} ${b.name} (${b.id}) | watchdog=${b.enforcement} | projects: ${projs}`;
              })
              .join("\n");
            return { exitCode: 0, stdout: `${out}\n` };
          },
        }),
        delegations: cliCommand({
          summary: "List delegated worker threads across projects",
          options: {
            bot: { type: "string", description: "Filter by bot id" },
            json: { type: "boolean", description: "Output JSON" },
          },
          run: async ({ options }) => {
            const list = store.listDelegations({ botId: options.bot, limit: 50 });
            if (options.json) {
              return { exitCode: 0, stdout: `${JSON.stringify({ delegations: list }, null, 2)}\n` };
            }
            if (list.length === 0) {
              return { exitCode: 0, stdout: "No delegations yet.\n" };
            }
            const out = list
              .map(
                (d) =>
                  `[${d.status}] ${d.id} | ${d.projectAlias} | "${d.title}" | worker=${d.workerThreadId}`,
              )
              .join("\n");
            return { exitCode: 0, stdout: `${out}\n` };
          },
        }),
      },
    }),
  );
}
