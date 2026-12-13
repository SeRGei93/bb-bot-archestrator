import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { BotSaveInput, ProjectSummary, ProviderSummary } from "@/contract";
import {
  DEFAULT_SOUL_TEMPLATE,
  ENFORCEMENT_LEVELS,
  MEMORY_MAX_CHARS,
  PERMISSION_MODES,
  REASONING_LEVELS,
  SOUL_MAX_CHARS,
  WORKSPACE_MODES,
  type AgentPreset,
  type BotProjectLink,
  type BotRecord,
  type EnforcementLevel,
  type PermissionMode,
  type ReasoningLevel,
  type WorkspaceMode,
} from "@/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const EMOJI_CHOICES = ["🤖", "🧠", "🧭", "⚡", "🎯", "🛠️", "🦉", "🚀", "🐙", "🏗️"];
const COLOR_CHOICES = [
  "#6366f1",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#a855f7",
  "#ec4899",
  "#14b8a6",
];

type TabId = "general" | "projects" | "presets" | "context";

interface BotEditorDialogProps {
  open: boolean;
  bot: BotRecord | null;
  projects: readonly ProjectSummary[];
  providers: readonly ProviderSummary[];
  onClose: () => void;
  onSave: (input: BotSaveInput) => Promise<void>;
  onDelete?: (botId: string) => Promise<void>;
}

const SELECT_CLASS =
  "h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring";
const TEXTAREA_CLASS =
  "w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs text-foreground outline-none focus:ring-1 focus:ring-ring resize-y";

export function BotEditorDialog({
  open,
  bot,
  projects,
  providers,
  onClose,
  onSave,
  onDelete,
}: BotEditorDialogProps) {
  const workProjects = useMemo(() => projects.filter((p) => !p.isPersonal), [projects]);

  const [tab, setTab] = useState<TabId>("general");
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState(bot?.name ?? "");
  const [emoji, setEmoji] = useState(bot?.emoji ?? "🤖");
  const [color, setColor] = useState(bot?.color ?? "#6366f1");
  const [role, setRole] = useState(bot?.role ?? "");
  const [providerId, setProviderId] = useState<string>(bot?.providerId ?? "");
  const [model, setModel] = useState<string>(bot?.model ?? "");
  const [reasoningLevel, setReasoningLevel] = useState<string>(bot?.reasoningLevel ?? "");
  const [permissionMode, setPermissionMode] = useState<string>(bot?.permissionMode ?? "");
  const [enforcement, setEnforcement] = useState<EnforcementLevel>(bot?.enforcement ?? "guard");
  const [autoWakeup, setAutoWakeup] = useState<boolean>(bot?.autoWakeup ?? true);
  const [soul, setSoul] = useState(bot?.soul ?? DEFAULT_SOUL_TEMPLATE);
  const [memory, setMemory] = useState(bot?.memory ?? "");
  const [linkedProjects, setLinkedProjects] = useState<BotProjectLink[]>(bot?.projects ?? []);
  const [presets, setPresets] = useState<AgentPreset[]>(bot?.presets ?? []);

  const selectedProviderModels = useMemo(() => {
    const found = providers.find((p) => p.id === providerId);
    return found?.models ?? [];
  }, [providers, providerId]);

  const unlinkedProjects = useMemo(() => {
    const ids = new Set(linkedProjects.map((p) => p.projectId));
    return workProjects.filter((p) => !ids.has(p.id));
  }, [workProjects, linkedProjects]);

  const addProject = (projectId: string) => {
    const proj = workProjects.find((p) => p.id === projectId);
    if (!proj) return;
    const alias = proj.name
      .toLowerCase()
      .replace(/[^a-z0-9а-яё_-]+/gi, "-")
      .replace(/^-+|-+$/g, "") || proj.id;
    setLinkedProjects((prev) => [
      ...prev,
      {
        projectId: proj.id,
        alias,
        role: "",
        workspace: "worktree",
        providerId: null,
        model: null,
        reasoningLevel: null,
        permissionMode: null,
      },
    ]);
  };

  const updateProject = (index: number, patch: Partial<BotProjectLink>) => {
    setLinkedProjects((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  };

  const removeProject = (index: number) => {
    setLinkedProjects((prev) => prev.filter((_, idx) => idx !== index));
  };

  const addPreset = () => {
    const idx = presets.length + 1;
    setPresets((prev) => [
      ...prev,
      {
        id: `agent-${idx}`,
        label: `Агент ${idx}`,
        whenToUse: "",
        providerId: null,
        model: null,
        reasoningLevel: null,
        permissionMode: null,
        workspace: null,
      },
    ]);
  };

  const updatePreset = (index: number, patch: Partial<AgentPreset>) => {
    setPresets((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  };

  const removePreset = (index: number) => {
    setPresets((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Укажите имя бота.");
      setTab("general");
      return;
    }
    setSaving(true);
    try {
      await onSave({
        ...(bot ? { id: bot.id } : {}),
        name: trimmed,
        emoji,
        color,
        role,
        soul,
        memory,
        providerId: providerId || null,
        model: model || null,
        reasoningLevel: (reasoningLevel || null) as ReasoningLevel | null,
        permissionMode: (permissionMode || null) as PermissionMode | null,
        enforcement,
        autoWakeup,
        projects: linkedProjects,
        presets,
      });
      toast.success(bot ? `Бот «${trimmed}» обновлён` : `Бот «${trimmed}» создан`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!bot || !onDelete) return;
    setSaving(true);
    try {
      await onDelete(bot.id);
      toast.success(`Бот «${bot.name}» удалён`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{ id: TabId; label: string; count?: number }> = [
    { id: "general", label: "Основное" },
    { id: "projects", label: "Проекты", count: linkedProjects.length },
    { id: "presets", label: "Пресеты агентов", count: presets.length },
    { id: "context", label: "SOUL & Память" },
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[86vh] max-w-2xl flex-col gap-3 overflow-hidden p-4">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <span>{emoji}</span>
            <span>{bot ? `Редактировать бота: ${bot.name}` : "Новый бот-оркестратор"}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Бот живёт поверх проектов, хранит стартовые инструкции и память, и делегирует задачи в
            треды привязанных проектов.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-1 border-b border-border pb-1.5">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                tab === item.id
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {item.label}
              {item.count !== undefined && item.count > 0 ? (
                <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.2 text-[10px]">
                  {item.count}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {tab === "general" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Имя бота</label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Например: Техлид, Product Lead..."
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Краткая роль</label>
                  <Input
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    placeholder="Оркестратор бэкенда и фронтенда"
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Иконка</label>
                  <div className="flex flex-wrap gap-1">
                    {EMOJI_CHOICES.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setEmoji(em)}
                        className={cn(
                          "flex size-7 items-center justify-center rounded-md border text-sm",
                          emoji === em
                            ? "border-primary bg-accent"
                            : "border-border hover:bg-muted/50",
                        )}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Цвет акцента</label>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {COLOR_CHOICES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        style={{ backgroundColor: c }}
                        className={cn(
                          "size-6 rounded-full border-2 transition-transform",
                          color === c ? "scale-110 border-foreground" : "border-transparent",
                        )}
                        aria-label={c}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-md border border-border p-3 space-y-2.5">
                <div className="text-xs font-semibold text-foreground">Модель самого бота</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Провайдер</label>
                    <select
                      className={SELECT_CLASS}
                      value={providerId}
                      onChange={(e) => {
                        setProviderId(e.target.value);
                        setModel("");
                      }}
                    >
                      <option value="">По умолчанию BB</option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.id})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Модель</label>
                    {selectedProviderModels.length > 0 ? (
                      <select
                        className={SELECT_CLASS}
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                      >
                        <option value="">По умолчанию провайдера</option>
                        {selectedProviderModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Input
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        placeholder="Оставьте пустым для дефолта"
                        className="h-8 text-xs"
                      />
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Reasoning</label>
                    <select
                      className={SELECT_CLASS}
                      value={reasoningLevel}
                      onChange={(e) => setReasoningLevel(e.target.value)}
                    >
                      <option value="">По умолчанию</option>
                      {REASONING_LEVELS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Разрешения</label>
                    <select
                      className={SELECT_CLASS}
                      value={permissionMode}
                      onChange={(e) => setPermissionMode(e.target.value)}
                    >
                      <option value="">По умолчанию</option>
                      {PERMISSION_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="rounded-md border border-border p-3 space-y-2.5">
                <div className="text-xs font-semibold text-foreground">
                  Оркестрация и Watchdog
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">
                    Контроль прямой работы (запрет делать задачи самому)
                  </label>
                  <select
                    className={SELECT_CLASS}
                    value={enforcement}
                    onChange={(e) => setEnforcement(e.target.value as EnforcementLevel)}
                  >
                    {ENFORCEMENT_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl === "off"
                          ? "off — только инструкции в промпте"
                          : lvl === "guard"
                            ? "guard — ловит прямую работу и одёргивает бота"
                            : "block — останавливает ход и требует делегировать"}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <Checkbox
                    checked={autoWakeup}
                    onCheckedChange={(v) => setAutoWakeup(v === true)}
                  />
                  <span>
                    Автоматически будить чат бота, когда воркер-тред в проекте завершится или упадёт
                  </span>
                </label>
              </div>
            </div>
          ) : null}

          {tab === "projects" ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <select
                  className={SELECT_CLASS}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) addProject(e.target.value);
                  }}
                >
                  <option value="">+ Привязать проект BB...</option>
                  {unlinkedProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {linkedProjects.length === 0 ? (
                <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  Привяжите один или несколько проектов (например, backend и frontend). Все
                  делегированные задачи будут запускаться обычными тредами прямо внутри выбранного
                  проекта.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {linkedProjects.map((link, idx) => {
                    const projectName =
                      workProjects.find((p) => p.id === link.projectId)?.name ?? link.projectId;
                    const provModels =
                      providers.find((p) => p.id === link.providerId)?.models ?? [];
                    return (
                      <div
                        key={link.projectId}
                        className="rounded-md border border-border p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-foreground">
                            {projectName}
                            <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                              {link.projectId}
                            </span>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-6 text-muted-foreground hover:text-destructive"
                            onClick={() => removeProject(idx)}
                            aria-label="Отвязать проект"
                          >
                            <Icon name="Trash2" className="size-3.5" />
                          </Button>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <div className="space-y-1">
                            <label className="text-[10px] text-muted-foreground">
                              Алиас (для bot_delegate)
                            </label>
                            <Input
                              value={link.alias}
                              onChange={(e) => updateProject(idx, { alias: e.target.value })}
                              placeholder="backend"
                              className="h-7 text-xs"
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-2">
                            <label className="text-[10px] text-muted-foreground">
                              Роль проекта (что в нём лежит)
                            </label>
                            <Input
                              value={link.role}
                              onChange={(e) => updateProject(idx, { role: e.target.value })}
                              placeholder="API, Postgres, миграции (Go)"
                              className="h-7 text-xs"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <div className="space-y-1">
                            <label className="text-[10px] text-muted-foreground">Окружение</label>
                            <select
                              className={SELECT_CLASS}
                              value={link.workspace}
                              onChange={(e) =>
                                updateProject(idx, { workspace: e.target.value as WorkspaceMode })
                              }
                            >
                              {WORKSPACE_MODES.map((w) => (
                                <option key={w} value={w}>
                                  {w === "worktree" ? "Fresh git worktree" : "Project checkout"}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] text-muted-foreground">
                              Провайдер воркеров (опц.)
                            </label>
                            <select
                              className={SELECT_CLASS}
                              value={link.providerId ?? ""}
                              onChange={(e) =>
                                updateProject(idx, {
                                  providerId: e.target.value || null,
                                  model: null,
                                })
                              }
                            >
                              <option value="">По умолчанию проекта</option>
                              {providers.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] text-muted-foreground">
                              Модель воркеров (опц.)
                            </label>
                            {provModels.length > 0 ? (
                              <select
                                className={SELECT_CLASS}
                                value={link.model ?? ""}
                                onChange={(e) =>
                                  updateProject(idx, { model: e.target.value || null })
                                }
                              >
                                <option value="">По умолчанию</option>
                                {provModels.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <Input
                                value={link.model ?? ""}
                                onChange={(e) =>
                                  updateProject(idx, { model: e.target.value || null })
                                }
                                placeholder="дефолт"
                                className="h-8 text-xs"
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {tab === "presets" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Именованные пресеты агентов для разных типов задач (например: backend, frontend,
                  review). Также правила выбора можно писать свободным текстом в SOUL.md.
                </p>
                <Button variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={addPreset}>
                  + Пресет
                </Button>
              </div>

              {presets.length === 0 ? (
                <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  Пресетов пока нет. Бот всё равно может явно передавать providerId/model в
                  bot_delegate согласно вашему SOUL.md.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {presets.map((pr, idx) => {
                    const provModels =
                      providers.find((p) => p.id === pr.providerId)?.models ?? [];
                    return (
                      <div key={idx} className="rounded-md border border-border p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="grid flex-1 grid-cols-2 gap-2">
                            <Input
                              value={pr.id}
                              onChange={(e) => updatePreset(idx, { id: e.target.value })}
                              placeholder="id (напр. review)"
                              className="h-7 font-mono text-xs"
                            />
                            <Input
                              value={pr.label}
                              onChange={(e) => updatePreset(idx, { label: e.target.value })}
                              placeholder="Название (напр. Код-ревью)"
                              className="h-7 text-xs"
                            />
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-6 text-muted-foreground hover:text-destructive"
                            onClick={() => removePreset(idx)}
                          >
                            <Icon name="Trash2" className="size-3.5" />
                          </Button>
                        </div>

                        <Input
                          value={pr.whenToUse}
                          onChange={(e) => updatePreset(idx, { whenToUse: e.target.value })}
                          placeholder="Когда использовать (напр. для ревью PR и поиска багов)"
                          className="h-7 text-xs"
                        />

                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <select
                            className={SELECT_CLASS}
                            value={pr.providerId ?? ""}
                            onChange={(e) =>
                              updatePreset(idx, {
                                providerId: e.target.value || null,
                                model: null,
                              })
                            }
                          >
                            <option value="">Провайдер: авто</option>
                            {providers.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>

                          {provModels.length > 0 ? (
                            <select
                              className={SELECT_CLASS}
                              value={pr.model ?? ""}
                              onChange={(e) =>
                                updatePreset(idx, { model: e.target.value || null })
                              }
                            >
                              <option value="">Модель: авто</option>
                              {provModels.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <Input
                              value={pr.model ?? ""}
                              onChange={(e) =>
                                updatePreset(idx, { model: e.target.value || null })
                              }
                              placeholder="Модель (опц.)"
                              className="h-8 text-xs"
                            />
                          )}

                          <select
                            className={SELECT_CLASS}
                            value={pr.reasoningLevel ?? ""}
                            onChange={(e) =>
                              updatePreset(idx, {
                                reasoningLevel: (e.target.value || null) as ReasoningLevel | null,
                              })
                            }
                          >
                            <option value="">Reasoning: авто</option>
                            {REASONING_LEVELS.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>

                          <select
                            className={SELECT_CLASS}
                            value={pr.workspace ?? ""}
                            onChange={(e) =>
                              updatePreset(idx, {
                                workspace: (e.target.value || null) as WorkspaceMode | null,
                              })
                            }
                          >
                            <option value="">Workspace: проекта</option>
                            {WORKSPACE_MODES.map((w) => (
                              <option key={w} value={w}>
                                {w}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {tab === "context" ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-foreground">
                    SOUL.md — стартовые инструкции и правила выбора агентов
                  </label>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {soul.length} / {SOUL_MAX_CHARS}
                  </span>
                </div>
                <textarea
                  rows={10}
                  value={soul}
                  onChange={(e) => setSoul(e.target.value)}
                  className={TEXTAREA_CLASS}
                  placeholder="Опишите роль бота, для каких задач какие модели/агенты запускать и как отчитываться..."
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-foreground">
                    MEMORY.md — долговременная память бота
                  </label>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {memory.length} / {MEMORY_MAX_CHARS}
                  </span>
                </div>
                <textarea
                  rows={7}
                  value={memory}
                  onChange={(e) => setMemory(e.target.value)}
                  className={TEXTAREA_CLASS}
                  placeholder="- 2026-12-13 | Контракты между backend и frontend..."
                />
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter className="flex items-center justify-between gap-2 border-t border-border pt-2.5 sm:justify-between">
          <div>
            {bot && onDelete ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={saving}
                onClick={handleDelete}
              >
                Удалить бота
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={onClose}>
              Отмена
            </Button>
            <Button size="sm" className="h-8 text-xs" disabled={saving} onClick={handleSubmit}>
              {saving ? "Сохранение..." : bot ? "Сохранить" : "Создать бота"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
