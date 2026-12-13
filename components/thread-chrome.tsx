import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  useBbNavigate,
  useRealtime,
  useRpc,
  type ExperimentalThreadHeaderRowProps,
  type ExperimentalThreadInfoProps,
  type ExperimentalThreadRowMetadataDataInput,
  type ExperimentalThreadRowMetadataProps,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract, ThreadBindingView } from "@/contract";
import { ENFORCEMENT_LEVELS, type EnforcementLevel } from "@/shared";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { BotEditorDialog } from "@/components/bot-editor-dialog";
import { BotNewChatDialog } from "@/components/bot-new-chat-dialog";
import { useOverview } from "@/components/use-overview";

// ---------------------------------------------------------------------------
// 1. Thread Header Row: shows bot status bar in bot chats & backlink in workers
// ---------------------------------------------------------------------------
export function BotThreadHeaderRow({ threadId }: ExperimentalThreadHeaderRowProps) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const { data: overview, refresh: refreshOverview } = useOverview();
  const [binding, setBinding] = useState<ThreadBindingView | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);

  const loadBinding = useCallback(() => {
    rpc
      .call("thread_binding", { threadId })
      .then(setBinding)
      .catch(() => setBinding(null));
  }, [rpc, threadId]);

  useEffect(() => {
    loadBinding();
  }, [loadBinding]);

  useRealtime("bots-changed", loadBinding);

  if (!binding || binding.kind === "none") return null;

  if (binding.kind === "worker" && binding.delegation) {
    const del = binding.delegation;
    const bot = binding.bot;
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2 text-muted-foreground">
          <span
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium"
            style={{
              backgroundColor: `${bot?.color ?? "#6366f1"}22`,
              color: bot?.color ?? "#6366f1",
            }}
          >
            <span>{bot?.emoji ?? "🤖"}</span>
            <span>{bot?.name ?? "Оркестратор"}</span>
          </span>
          <span>
            Делегировано в <span className="font-mono text-foreground">{del.projectAlias}</span> ·
            статус: <span className="font-medium text-foreground">{del.status}</span>
          </span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 gap-1 px-2 text-xs"
          onClick={() => navigate.toThread(del.botThreadId)}
        >
          <Icon name="ArrowLeft" className="size-3" />
          <span>Чат бота</span>
        </Button>
      </div>
    );
  }

  if (binding.kind === "bot" && binding.bot) {
    const bot = binding.bot;
    const aliases = bot.projects.map((p) => p.alias).join(", ");
    const violationCount = binding.violations.length;

    const cycleEnforcement = async () => {
      const idx = ENFORCEMENT_LEVELS.indexOf(bot.enforcement);
      const next: EnforcementLevel = ENFORCEMENT_LEVELS[(idx + 1) % ENFORCEMENT_LEVELS.length]!;
      try {
        await rpc.call("bot_set_enforcement", { botId: bot.id, enforcement: next });
        loadBinding();
        refreshOverview();
        toast.success(`Watchdog: ${next}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    };

    const startNewChat = () => {
      setComposeOpen(true);
    };

    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-3 py-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold"
              style={{
                backgroundColor: `${bot.color}22`,
                color: bot.color,
              }}
            >
              <span>{bot.emoji}</span>
              <span>{bot.name}</span>
            </span>
            <span className="text-muted-foreground">
              Проекты:{" "}
              <span className="font-mono text-foreground">{aliases || "не привязаны"}</span>
            </span>
            {binding.activeWorkersCount > 0 ? (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                Воркеров в работе: {binding.activeWorkersCount}
              </span>
            ) : null}
            {violationCount > 0 ? (
              <span
                className="rounded bg-destructive/15 px-1.5 py-0.5 text-[11px] font-medium text-destructive"
                title={binding.violations[binding.violations.length - 1]?.detail}
              >
                Watchdog: {violationCount}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-6 px-2 font-mono text-[11px]"
              aria-label="Переключить режим Watchdog (off / guard / block)"
              onClick={() => void cycleEnforcement()}
            >
              watchdog: {bot.enforcement}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={startNewChat}
            >
              Новый чат
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => setEditorOpen(true)}
            >
              Настройки
            </Button>
          </div>
        </div>

        {composeOpen ? (
          <BotNewChatDialog
            bot={bot}
            personalProjectId={overview?.personalProjectId ?? null}
            onClose={() => setComposeOpen(false)}
            onSubmit={async (request) => {
              const { threadId: nextId } = await rpc.call("bot_create_chat", {
                botId: bot.id,
                request: request as unknown as Record<string, unknown>,
              });
              setComposeOpen(false);
              refreshOverview();
              navigate.toThread(nextId);
            }}
          />
        ) : null}

        {editorOpen && overview ? (
          <BotEditorDialog
            key={bot.id}
            open={editorOpen}
            bot={bot}
            projects={overview.projects}
            providers={overview.providers}
            onClose={() => setEditorOpen(false)}
            onSave={async (input) => {
              await rpc.call("bot_save", input);
              loadBinding();
              refreshOverview();
            }}
            onDelete={async (botId) => {
              await rpc.call("bot_delete", { botId });
              refreshOverview();
            }}
          />
        ) : null}
      </>
    );
  }

  return null;
}

// ---------------------------------------------------------------------------
// 2. Thread Row Metadata Badge (works in ANY BB sidebar on worker threads!)
// ---------------------------------------------------------------------------
export interface WorkerRowMetadataMap {
  byWorkerThreadId: Map<string, { emoji: string; botName: string; color: string }>;
}

export function useWorkerRowMetadata(
  _input: ExperimentalThreadRowMetadataDataInput,
): WorkerRowMetadataMap {
  const { data } = useOverview();
  const byWorkerThreadId = new Map<string, { emoji: string; botName: string; color: string }>();
  if (data) {
    const bots = new Map(data.bots.map((b) => [b.id, b]));
    for (const del of data.delegations) {
      const bot = bots.get(del.botId);
      if (bot) {
        byWorkerThreadId.set(del.workerThreadId, {
          emoji: bot.emoji,
          botName: bot.name,
          color: bot.color,
        });
      }
    }
  }
  return { byWorkerThreadId };
}

export function BotWorkerRowMetadata({
  thread,
  data,
}: ExperimentalThreadRowMetadataProps<WorkerRowMetadataMap>) {
  const info = data?.byWorkerThreadId.get(thread.id);
  if (!info) return null;
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[10px] font-medium"
      style={{ color: info.color }}
      title={`Запущено ботом «${info.botName}»`}
    >
      <span>{info.emoji}</span>
      <span>{info.botName}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// 3. Thread Info Section: inspect exact injected bot prompt
// ---------------------------------------------------------------------------
export function BotThreadInfoSection({ threadId }: ExperimentalThreadInfoProps) {
  const rpc = useRpc<typeof rpcContract>();
  const [instructions, setInstructions] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(() => {
    rpc
      .call("thread_prompt_preview", { threadId })
      .then((res) => setInstructions(res.instructions))
      .catch(() => setInstructions(null));
  }, [rpc, threadId]);

  useEffect(() => {
    load();
  }, [load]);

  useRealtime("bots-changed", load);

  if (!instructions) return null;

  return (
    <div className="space-y-1.5 py-2 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between text-left font-medium text-foreground"
      >
        <span>Инструкции бота-оркестратора</span>
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} className="size-3.5" />
      </button>
      {expanded ? (
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] text-foreground/90">
          {instructions}
        </pre>
      ) : null}
    </div>
  );
}
