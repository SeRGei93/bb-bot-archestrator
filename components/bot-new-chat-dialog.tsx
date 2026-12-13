import { useRef, useState } from "react";
import {
  experimental_NewThreadComposer as NewThreadComposer,
  type NewThreadRequest,
} from "@get-bb/plugin-sdk/app";
import type { BotRecord } from "@/shared";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface BotNewChatDialogProps {
  bot: BotRecord;
  personalProjectId: string | null;
  onClose: () => void;
  onSubmit: (request: NewThreadRequest) => Promise<void>;
}

export function BotNewChatDialog({
  bot,
  personalProjectId,
  onClose,
  onSubmit,
}: BotNewChatDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);

  const aliases = bot.projects.map((p) => p.alias).join(", ");

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) onClose();
      }}
    >
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <span>{bot.emoji}</span>
            <span>Новый чат: {bot.name}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {aliases
              ? `Привязанные проекты: ${aliases}. Напишите первую задачу — тред создастся сразу с вашим сообщением.`
              : "Напишите первую задачу для бота — тред создастся сразу с вашим сообщением."}
          </DialogDescription>
        </DialogHeader>

        <NewThreadComposer
          defaultProjectId={personalProjectId ?? undefined}
          defaultEnvironment={
            personalProjectId
              ? { type: "host", workspace: { type: "personal" } }
              : { type: "project-default" }
          }
          defaultProviderId={bot.providerId ?? undefined}
          defaultModel={bot.model ?? undefined}
          defaultReasoningLevel={bot.reasoningLevel ?? undefined}
          defaultPermissionMode={bot.permissionMode ?? undefined}
          layout="document"
          focusRequest={1}
          draftKey={`bot-orchestrator:${bot.id}:new-chat`}
          onSubmit={async (request) => {
            if (submitting.current) return;
            submitting.current = true;
            setPending(true);
            setError(null);
            try {
              await onSubmit(request);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause));
              throw cause;
            } finally {
              submitting.current = false;
              setPending(false);
            }
          }}
        />

        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        {pending ? (
          <p role="status" className="text-xs text-muted-foreground">
            Создаю чат…
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
