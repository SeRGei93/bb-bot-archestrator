import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import type { BotRecord, DelegationRecord } from "@/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { BotEditorDialog } from "@/components/bot-editor-dialog";
import { BotNewChatDialog } from "@/components/bot-new-chat-dialog";
import { useOverview } from "@/components/use-overview";
import { cn } from "@/lib/utils";

const STATUS_BADGE: Record<DelegationRecord["status"], { label: string; cls: string }> = {
  running: {
    label: "работает",
    cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  idle: {
    label: "ждёт проверки",
    cls: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  },
  completed: {
    label: "завершено",
    cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  failed: {
    label: "ошибка",
    cls: "bg-destructive/15 text-destructive",
  },
  rejected: {
    label: "отклонено",
    cls: "bg-muted text-muted-foreground",
  },
  deleted: {
    label: "удалён",
    cls: "bg-muted text-muted-foreground",
  },
};

export function BotDashboardPage() {
  const navigate = useBbNavigate();
  const { rpc, data, error, loading, refresh } = useOverview();
  const [selectedBotId, setSelectedBotId] = useState<string | "all">("all");
  const [editorState, setEditorState] = useState<{ open: boolean; bot: BotRecord | null }>({
    open: false,
    bot: null,
  });
  const [composeBot, setComposeBot] = useState<BotRecord | null>(null);

  const bots = data?.bots ?? [];
  const delegations = data?.delegations ?? [];
  const projects = data?.projects ?? [];
  const providers = data?.providers ?? [];

  const projectNameById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  );
  const botById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const filteredDelegations = useMemo(() => {
    if (selectedBotId === "all") return delegations;
    return delegations.filter((d) => d.botId === selectedBotId);
  }, [delegations, selectedBotId]);

  const openBotChat = async (bot: BotRecord, forceNew = false) => {
    if (forceNew) {
      setComposeBot(bot);
      return;
    }
    try {
      const { threadId } = await rpc.call("bot_open_chat", { botId: bot.id, forceNew: false });
      if (threadId) {
        refresh();
        navigate.toThread(threadId);
      } else {
        setComposeBot(bot);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const closeDelegation = async (delegationId: string, status: "completed" | "rejected") => {
    try {
      await rpc.call("delegation_close", { delegationId, status });
      refresh();
      toast.success(status === "completed" ? "Делегирование завершено" : "Делегирование отклонено");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-semibold text-foreground">
              <Icon name="Bot" className="size-5" />
              <span>Боты-оркестраторы</span>
            </h1>
            <p className="text-xs text-muted-foreground">
              Боты живут поверх проектов BB, хранят стартовые инструкции и память, и делегируют
              задачи в обычные треды привязанных проектов.
            </p>
          </div>
          <Button
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setEditorState({ open: true, bot: null })}
          >
            <Icon name="Plus" className="size-3.5" />
            <span>Новый бот</span>
          </Button>
        </div>

        {error ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        {loading && !data ? (
          <div className="rounded-lg border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
            Загрузка...
          </div>
        ) : bots.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-8 text-center space-y-3">
            <div className="text-sm font-medium text-foreground">Пока нет ни одного бота</div>
            <p className="mx-auto max-w-md text-xs text-muted-foreground">
              Создайте бота, привяжите к нему проекты (например, backend и frontend), задайте
              SOUL.md и пресеты агентов — и управляйте задачами из одного чата.
            </p>
            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => setEditorState({ open: true, bot: null })}
            >
              Создать бота
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {bots.map((bot) => {
              const botDels = delegations.filter((d) => d.botId === bot.id);
              const runningCount = botDels.filter((d) => d.status === "running").length;
              return (
                <Card key={bot.id} className="flex flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="flex size-9 items-center justify-center rounded-lg text-lg"
                        style={{ backgroundColor: `${bot.color}24` }}
                      >
                        {bot.emoji}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">{bot.name}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            watchdog: {bot.enforcement}
                          </span>
                        </div>
                        {bot.role ? (
                          <div className="text-xs text-muted-foreground">{bot.role}</div>
                        ) : null}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground hover:text-foreground"
                      onClick={() => setEditorState({ open: true, bot })}
                      aria-label="Редактировать"
                    >
                      <Icon name="Pencil" className="size-3.5" />
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {bot.projects.length === 0 ? (
                      <span className="text-[11px] text-muted-foreground">
                        Проекты не привязаны
                      </span>
                    ) : (
                      bot.projects.map((p) => (
                        <span
                          key={p.projectId}
                          className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-foreground"
                          title={p.role || projectNameById.get(p.projectId) || p.projectId}
                        >
                          <span className="font-mono font-medium">{p.alias}</span>
                          <span className="ml-1 text-muted-foreground">({p.workspace})</span>
                        </span>
                      ))
                    )}
                  </div>

                  {bot.presets.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                      <span>Пресеты:</span>
                      {bot.presets.map((pr) => (
                        <span
                          key={pr.id}
                          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                        >
                          {pr.id}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      Память: {bot.memory.length} симв. · Воркеров в работе: {runningCount}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => void openBotChat(bot, true)}
                      >
                        Новый чат
                      </Button>
                      <Button
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => void openBotChat(bot, false)}
                      >
                        Открыть чат
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {/* Delegations table */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Делегированные треды в проектах ({filteredDelegations.length})
            </h2>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setSelectedBotId("all")}
                className={cn(
                  "rounded-md px-2 py-1 text-xs",
                  selectedBotId === "all"
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-muted-foreground hover:bg-muted/60",
                )}
              >
                Все
              </button>
              {bots.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBotId(b.id)}
                  className={cn(
                    "rounded-md px-2 py-1 text-xs",
                    selectedBotId === b.id
                      ? "bg-accent font-medium text-accent-foreground"
                      : "text-muted-foreground hover:bg-muted/60",
                  )}
                >
                  {b.emoji} {b.name}
                </button>
              ))}
            </div>
          </div>

          {filteredDelegations.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              Пока нет запущенных воркер-тредов. Попросите бота выполнить задачу — он запустит тред в
              нужном проекте.
            </div>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {filteredDelegations.map((del) => {
                const bot = botById.get(del.botId);
                const badge = STATUS_BADGE[del.status];
                const projName = projectNameById.get(del.projectId) ?? del.projectAlias;
                return (
                  <div
                    key={del.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", badge.cls)}>
                          {badge.label}
                        </span>
                        <span className="font-mono text-[11px] font-medium text-muted-foreground">
                          {del.projectAlias} ({projName})
                        </span>
                        <span className="truncate font-medium text-foreground">{del.title}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        {bot ? (
                          <span>
                            {bot.emoji} {bot.name}
                          </span>
                        ) : null}
                        {del.providerId || del.model ? (
                          <span className="font-mono">
                            {[del.providerId, del.model].filter(Boolean).join(" / ")}
                          </span>
                        ) : null}
                        <span>{del.workspace}</span>
                        {del.resolutionNote ? (
                          <span className="truncate text-foreground/80">· {del.resolutionNote}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => navigate.toThread(del.workerThreadId)}
                      >
                        Открыть тред
                      </Button>
                      {del.status === "idle" || del.status === "running" || del.status === "failed" ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs text-muted-foreground"
                          onClick={() => void closeDelegation(del.id, "completed")}
                        >
                          Закрыть
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {composeBot ? (
        <BotNewChatDialog
          bot={composeBot}
          personalProjectId={data?.personalProjectId ?? null}
          onClose={() => setComposeBot(null)}
          onSubmit={async (request) => {
            const { threadId } = await rpc.call("bot_create_chat", {
              botId: composeBot.id,
              request: request as unknown as Record<string, unknown>,
            });
            setComposeBot(null);
            refresh();
            navigate.toThread(threadId);
          }}
        />
      ) : null}

      {editorState.open ? (
        <BotEditorDialog
          key={editorState.bot?.id ?? "new"}
          open={editorState.open}
          bot={editorState.bot}
          projects={projects}
          providers={providers}
          onClose={() => setEditorState({ open: false, bot: null })}
          onSave={async (input) => {
            await rpc.call("bot_save", input);
            refresh();
          }}
          onDelete={async (botId) => {
            await rpc.call("bot_delete", { botId });
            refresh();
          }}
        />
      ) : null}
    </div>
  );
}
