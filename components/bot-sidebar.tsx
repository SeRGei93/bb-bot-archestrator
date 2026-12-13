import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  experimental_ThreadActionsContextMenu as ThreadActionsContextMenu,
  experimental_useSidebarThreads,
  ThreadTitle,
  useBbNavigate,
  type PluginSidebarThread,
  type PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import type { BotRecord, DelegationRecord } from "@/shared";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { BotEditorDialog } from "@/components/bot-editor-dialog";
import { BotNewChatDialog } from "@/components/bot-new-chat-dialog";
import { useOverview } from "@/components/use-overview";
import { cn } from "@/lib/utils";

function isThreadBusy(status: string): boolean {
  return status === "starting" || status === "active" || status === "stopping";
}

function StatusDot({ status }: { status: string }) {
  if (isThreadBusy(status)) {
    return (
      <span
        className="inline-block size-2 shrink-0 animate-pulse rounded-full bg-amber-500"
        title="Работает"
      />
    );
  }
  if (status === "error") {
    return (
      <span className="inline-block size-2 shrink-0 rounded-full bg-destructive" title="Ошибка" />
    );
  }
  return (
    <span
      className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground/40"
      title="Ожидает"
    />
  );
}

export function BotOrchestratorSidebar({
  activeThreadId,
  activeProjectId,
  onNavigate,
}: PluginThreadListProps) {
  const sidebar = experimental_useSidebarThreads();
  const navigate = useBbNavigate();
  const { rpc, data, refresh } = useOverview();

  const [expandedBots, setExpandedBots] = useState<Record<string, boolean>>({});
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [personalExpanded, setPersonalExpanded] = useState(false);
  const [editorState, setEditorState] = useState<{ open: boolean; bot: BotRecord | null }>({
    open: false,
    bot: null,
  });
  const [composeBot, setComposeBot] = useState<BotRecord | null>(null);
  const [openingBotId, setOpeningBotId] = useState<string | null>(null);

  const bots = data?.bots ?? [];
  const botThreads = data?.botThreads ?? [];
  const delegations = data?.delegations ?? [];
  const projects = data?.projects ?? [];
  const providers = data?.providers ?? [];

  const threadById = useMemo(() => {
    const map = new Map<string, PluginSidebarThread>();
    for (const t of sidebar.threads) map.set(t.id, t);
    return map;
  }, [sidebar.threads]);

  const botThreadIdSet = useMemo(() => new Set(botThreads.map((bt) => bt.threadId)), [botThreads]);

  const botById = useMemo(() => {
    const map = new Map<string, BotRecord>();
    for (const b of bots) map.set(b.id, b);
    return map;
  }, [bots]);

  const delegationByWorkerId = useMemo(() => {
    const map = new Map<string, DelegationRecord>();
    for (const d of delegations) map.set(d.workerThreadId, d);
    return map;
  }, [delegations]);

  const botThreadsByBotId = useMemo(() => {
    const map = new Map<string, PluginSidebarThread[]>();
    for (const bt of botThreads) {
      const thread = threadById.get(bt.threadId);
      if (!thread) continue;
      const list = map.get(bt.botId) ?? [];
      list.push(thread);
      map.set(bt.botId, list);
    }
    return map;
  }, [botThreads, threadById]);

  const runningWorkersByBotId = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of delegations) {
      const live = threadById.get(d.workerThreadId);
      const active = live ? isThreadBusy(live.status) : d.status === "running";
      if (active) map.set(d.botId, (map.get(d.botId) ?? 0) + 1);
    }
    return map;
  }, [delegations, threadById]);

  // Threads belonging to normal projects (including all delegated worker threads!)
  const workProjects = useMemo(
    () => sidebar.projects.filter((p) => !p.isPersonal),
    [sidebar.projects],
  );

  const personalProject = useMemo(
    () => sidebar.projects.find((p) => p.isPersonal) ?? null,
    [sidebar.projects],
  );

  const threadsByProject = useMemo(() => {
    const map = new Map<string, PluginSidebarThread[]>();
    for (const t of sidebar.threads) {
      if (botThreadIdSet.has(t.id)) continue; // Bot chats live in the top Bots section
      const list = map.get(t.projectId) ?? [];
      list.push(t);
      map.set(t.projectId, list);
    }
    return map;
  }, [sidebar.threads, botThreadIdSet]);

  const openBotChat = async (bot: BotRecord, forceNew = false) => {
    if (forceNew) {
      setComposeBot(bot);
      return;
    }
    setOpeningBotId(bot.id);
    try {
      const { threadId } = await rpc.call("bot_open_chat", { botId: bot.id, forceNew: false });
      if (threadId) {
        refresh();
        navigate.toThread(threadId);
        onNavigate();
      } else {
        setComposeBot(bot);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setOpeningBotId(null);
    }
  };

  const renderThreadRow = (thread: PluginSidebarThread, showBotBadge: boolean) => {
    const isActive = thread.id === activeThreadId;
    const del = showBotBadge ? delegationByWorkerId.get(thread.id) : undefined;
    const ownerBot = del ? botById.get(del.botId) : undefined;

    return (
      <ThreadActionsContextMenu key={thread.id} thread={thread}>
        <li className="list-none">
          <button
            type="button"
            onClick={() => {
              navigate.toThread(thread.id);
              onNavigate();
            }}
            className={cn(
              "group flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors",
              isActive
                ? "bg-accent font-medium text-accent-foreground"
                : "text-foreground/90 hover:bg-muted/60",
            )}
          >
            <StatusDot status={thread.status} />
            <span className="min-w-0 flex-1 truncate">
              <ThreadTitle threadId={thread.id} />
            </span>
            {ownerBot ? (
              <span
                className="shrink-0 rounded px-1 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: `${ownerBot.color}22`,
                  color: ownerBot.color,
                }}
                title={`Запущено ботом «${ownerBot.name}»`}
              >
                {ownerBot.emoji}
              </span>
            ) : null}
          </button>
        </li>
      </ThreadActionsContextMenu>
    );
  };

  const personalUnassignedThreads = personalProject
    ? (threadsByProject.get(personalProject.id) ?? [])
    : [];

  return (
    <div className="flex h-full flex-col gap-3 px-2 py-2 text-xs select-none">
      {/* ================================================================= */}
      {/* TOP SECTION: BOTS (above projects)                                */}
      {/* ================================================================= */}
      <section className="space-y-1">
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => {
              navigate.toPluginPanel("bots");
              onNavigate();
            }}
            className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground"
          >
            <Icon name="Bot" className="size-3.5" />
            <span>Боты</span>
            {bots.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 text-[10px] font-normal">
                {bots.length}
              </span>
            ) : null}
          </button>
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="size-6 text-muted-foreground hover:text-foreground"
              aria-label="Панель ботов и делегирований"
              onClick={() => {
                navigate.toPluginPanel("bots");
                onNavigate();
              }}
            >
              <Icon name="Settings" className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-6 text-muted-foreground hover:text-foreground"
              aria-label="Создать бота-оркестратора"
              onClick={() => setEditorState({ open: true, bot: null })}
            >
              <Icon name="Plus" className="size-3.5" />
            </Button>
          </div>
        </div>

        {bots.length === 0 ? (
          <button
            type="button"
            onClick={() => setEditorState({ open: true, bot: null })}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-border px-2 py-2 text-[11px] text-muted-foreground hover:border-foreground/30 hover:text-foreground"
          >
            <Icon name="Plus" className="size-3.5" />
            <span>Создать первого бота</span>
          </button>
        ) : (
          <ul className="space-y-0.5">
            {bots.map((bot) => {
              const chats = botThreadsByBotId.get(bot.id) ?? [];
              const hasActiveChat = chats.some((c) => c.id === activeThreadId);
              const botBusy = chats.some((c) => isThreadBusy(c.status));
              const activeWorkers = runningWorkersByBotId.get(bot.id) ?? 0;
              const isExpanded = expandedBots[bot.id] ?? hasActiveChat;
              const projectAliases = bot.projects.map((p) => p.alias).join(", ");

              return (
                <li key={bot.id} className="space-y-0.5">
                  <div
                    className={cn(
                      "group flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors",
                      hasActiveChat ? "bg-accent/70" : "hover:bg-muted/60",
                    )}
                  >
                    <button
                      type="button"
                      className="flex size-4 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        setExpandedBots((prev) => ({ ...prev, [bot.id]: !isExpanded }))
                      }
                      aria-label={isExpanded ? "Свернуть чаты бота" : "Показать чаты бота"}
                    >
                      <Icon
                        name={isExpanded ? "ChevronDown" : "ChevronRight"}
                        className="size-3"
                      />
                    </button>

                    <button
                      type="button"
                      disabled={openingBotId === bot.id}
                      onClick={() => void openBotChat(bot, false)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      <span
                        className="flex size-5 shrink-0 items-center justify-center rounded-md text-xs"
                        style={{ backgroundColor: `${bot.color}24` }}
                      >
                        {bot.emoji}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 truncate font-medium text-foreground">
                          <span className="truncate">{bot.name}</span>
                          {botBusy ? (
                            <span
                              className="size-1.5 shrink-0 animate-pulse rounded-full bg-amber-500"
                              title="Бот отвечает"
                            />
                          ) : null}
                          {activeWorkers > 0 ? (
                            <span
                              className="shrink-0 rounded bg-amber-500/15 px-1 text-[9px] font-semibold text-amber-600 dark:text-amber-400"
                              title={`Активных воркеров в проектах: ${activeWorkers}`}
                            >
                              {activeWorkers}⚙
                            </span>
                          ) : null}
                        </span>
                        {projectAliases ? (
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {projectAliases}
                          </span>
                        ) : null}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                        title="Новый чат бота"
                        onClick={() => void openBotChat(bot, true)}
                      >
                        <Icon name="Plus" className="size-3" />
                      </button>
                      <button
                        type="button"
                        className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                        title="Настроить бота"
                        onClick={() => setEditorState({ open: true, bot })}
                      >
                        <Icon name="Pencil" className="size-3" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && chats.length > 0 ? (
                    <ul className="ml-4 space-y-0.5 border-l border-border/60 pl-1.5">
                      {chats.map((chat) => renderThreadRow(chat, false))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="h-px bg-border/70" />

      {/* ================================================================= */}
      {/* BOTTOM SECTION: PROJECTS & THEIR THREADS (workers appear here!)   */}
      {/* ================================================================= */}
      <section className="min-h-0 flex-1 space-y-1">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            Проекты
          </span>
          <span className="text-[10px] text-muted-foreground">{workProjects.length}</span>
        </div>

        <ul className="space-y-1">
          {workProjects.map((project) => {
            const list = threadsByProject.get(project.id) ?? [];
            const isCollapsed = collapsedProjects[project.id] === true;
            const isActiveProject = activeProjectId === project.id;

            return (
              <li key={project.id} className="space-y-0.5">
                <div
                  className={cn(
                    "group flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors",
                    isActiveProject ? "bg-muted/80" : "hover:bg-muted/50",
                  )}
                >
                  <button
                    type="button"
                    className="flex size-4 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
                    onClick={() =>
                      setCollapsedProjects((prev) => ({
                        ...prev,
                        [project.id]: !isCollapsed,
                      }))
                    }
                  >
                    <Icon
                      name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                      className="size-3"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigate.toProject(project.id);
                      onNavigate();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-foreground"
                  >
                    <Icon name="Folder" className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{project.name}</span>
                    {list.length > 0 ? (
                      <span className="text-[10px] font-normal text-muted-foreground">
                        {list.length}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-muted hover:text-foreground group-hover:opacity-100"
                    title={`Новый тред в ${project.name}`}
                    onClick={() => {
                      navigate.toProject(project.id);
                      onNavigate();
                    }}
                  >
                    <Icon name="Plus" className="size-3" />
                  </button>
                </div>

                {!isCollapsed && list.length > 0 ? (
                  <ul className="ml-3 space-y-0.5 border-l border-border/50 pl-1.5">
                    {list.map((thread) => renderThreadRow(thread, true))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>

        {personalUnassignedThreads.length > 0 ? (
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setPersonalExpanded((v) => !v)}
              className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground"
            >
              <Icon
                name={personalExpanded ? "ChevronDown" : "ChevronRight"}
                className="size-3"
              />
              <span>Личные чаты</span>
              <span className="ml-auto text-[10px]">{personalUnassignedThreads.length}</span>
            </button>
            {personalExpanded ? (
              <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-border/50 pl-1.5">
                {personalUnassignedThreads.map((t) => renderThreadRow(t, false))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </section>

      {composeBot ? (
        <BotNewChatDialog
          bot={composeBot}
          personalProjectId={data?.personalProjectId ?? personalProject?.id ?? null}
          onClose={() => setComposeBot(null)}
          onSubmit={async (request) => {
            const { threadId } = await rpc.call("bot_create_chat", {
              botId: composeBot.id,
              request: request as unknown as Record<string, unknown>,
            });
            setComposeBot(null);
            refresh();
            navigate.toThread(threadId);
            onNavigate();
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
