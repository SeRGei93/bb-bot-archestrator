import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  agentPresetSchema,
  botNoteSchema,
  botProjectLinkSchema,
  botRecordSchema,
  delegationRecordSchema,
  ENFORCEMENT_LEVELS,
  MEMORY_MAX_CHARS,
  NOTE_MAX_CHARS,
  PERMISSION_MODES,
  REASONING_LEVELS,
  SOUL_MAX_CHARS,
  watchdogViolationSchema,
} from "./shared";

export const projectSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  isPersonal: z.boolean(),
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

export const providerModelSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  providerId: z.string(),
});
export type ProviderModelSummary = z.infer<typeof providerModelSummarySchema>;

export const providerSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  models: z.array(providerModelSummarySchema),
});
export type ProviderSummary = z.infer<typeof providerSummarySchema>;

export const botThreadSummarySchema = z.object({
  threadId: z.string(),
  botId: z.string(),
  createdAt: z.number(),
  isMain: z.boolean(),
});
export type BotThreadSummary = z.infer<typeof botThreadSummarySchema>;

export const threadBindingViewSchema = z.object({
  kind: z.enum(["bot", "worker", "none"]),
  bot: botRecordSchema.nullable(),
  delegation: delegationRecordSchema.nullable(),
  activeWorkersCount: z.number().int().nonnegative(),
  violations: z.array(watchdogViolationSchema),
});
export type ThreadBindingView = z.infer<typeof threadBindingViewSchema>;

export const overviewResponseSchema = z.object({
  bots: z.array(botRecordSchema),
  botThreads: z.array(botThreadSummarySchema),
  delegations: z.array(delegationRecordSchema),
  projects: z.array(projectSummarySchema),
  providers: z.array(providerSummarySchema),
  personalProjectId: z.string().nullable(),
});
export type OverviewResponse = z.infer<typeof overviewResponseSchema>;

export const botSaveInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(80),
  emoji: z.string().trim().min(1).max(16).optional(),
  color: z.string().trim().min(1).max(32).optional(),
  role: z.string().max(240).optional(),
  soul: z.string().max(SOUL_MAX_CHARS).optional(),
  memory: z.string().max(MEMORY_MAX_CHARS).optional(),
  providerId: z.string().min(1).max(120).nullable().optional(),
  model: z.string().min(1).max(200).nullable().optional(),
  reasoningLevel: z.enum(REASONING_LEVELS).nullable().optional(),
  permissionMode: z.enum(PERMISSION_MODES).nullable().optional(),
  enforcement: z.enum(ENFORCEMENT_LEVELS).optional(),
  autoWakeup: z.boolean().optional(),
  projects: z.array(botProjectLinkSchema).max(32).optional(),
  presets: z.array(agentPresetSchema).max(20).optional(),
});
export type BotSaveInput = z.infer<typeof botSaveInputSchema>;

export const rpcContract = defineRpcContract({
  overview: {
    input: z.object({}).optional(),
    output: overviewResponseSchema,
  },
  bot_save: {
    input: botSaveInputSchema,
    output: z.object({ bot: botRecordSchema }),
  },
  bot_delete: {
    input: z.object({ botId: z.string().min(1) }),
    output: z.object({ deleted: z.boolean() }),
  },
  bot_open_chat: {
    input: z.object({
      botId: z.string().min(1),
      forceNew: z.boolean().optional(),
      initialPrompt: z.string().max(8_000).optional(),
    }),
    output: z.object({
      threadId: z.string().nullable(),
      created: z.boolean(),
    }),
  },
  bot_create_chat: {
    input: z.object({
      botId: z.string().min(1),
      request: z.record(z.string(), z.unknown()),
    }),
    output: z.object({
      threadId: z.string(),
    }),
  },
  bot_set_enforcement: {
    input: z.object({
      botId: z.string().min(1),
      enforcement: z.enum(ENFORCEMENT_LEVELS),
    }),
    output: z.object({ bot: botRecordSchema }),
  },
  bot_notes_list: {
    input: z.object({ botId: z.string().min(1) }),
    output: z.object({ notes: z.array(botNoteSchema) }),
  },
  bot_note_save: {
    input: z.object({
      botId: z.string().min(1),
      slug: z.string().min(1).max(80),
      content: z.string().max(NOTE_MAX_CHARS),
    }),
    output: z.object({ note: botNoteSchema }),
  },
  bot_note_delete: {
    input: z.object({
      botId: z.string().min(1),
      slug: z.string().min(1).max(80),
    }),
    output: z.object({ deleted: z.boolean() }),
  },
  thread_binding: {
    input: z.object({ threadId: z.string().min(1) }),
    output: threadBindingViewSchema,
  },
  thread_prompt_preview: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({ instructions: z.string().nullable() }),
  },
  delegation_close: {
    input: z.object({
      delegationId: z.string().min(1),
      status: z.enum(["completed", "rejected"]),
      note: z.string().max(1_000).optional(),
    }),
    output: z.object({ delegation: delegationRecordSchema }),
  },
});
