import type { TaskRecord } from "@/core/runtime";
export const REMOTE_CAPABILITIES = [
  "hello",
  "template.list",
  "tag.list",
  "profile.list",
  "profile.get",
  "profile.create",
  "profile.update",
  "profile.remove",
  "profile.open",
  "profile.close",
  "script.list",
  "script.schema",
  "script.run",
  "task.submit",
  "task.get",
  "task.list",
  "task.cancel",
] as const;
export class RemoteProtocolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export type Command = {
  op: string;
  requestId?: string;
  queueTimeoutMs?: number;
  templateId?: string;
  device?: string;
  name?: string;
  tag?: string;
  waitMs?: number;
  profileId?: string;
  scriptId?: string;
  hash?: string;
  taskOp?: string;
  taskId?: string;
  params?: Record<string, unknown>;
  headless?: boolean;
  closeAfter?: boolean;
};
export function fail(code: string): never {
  throw new RemoteProtocolError(code, code);
}
export function errorCode(error: unknown) {
  if (error instanceof RemoteProtocolError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  if (
    /^(script-[a-z-]+|queue-full|queue-timeout|client-shutting-down|engine-[a-z-]+)$/.test(
      message,
    )
  )
    return message.replaceAll("-", "_");
  return "execution_failed";
}
export const maxWaitMs = 30_000;
export function protocolError(code: string) {
  return {
    code,
    message:
      code === "script_headless_active"
        ? "Close the visible window before running headless."
        : code,
    retryable: ["busy", "queue_full", "queue_timeout", "engine_busy"].includes(
      code,
    ),
  };
}
export function taskView(task: TaskRecord) {
  const { error, op, ...record } = task;
  return {
    ...record,
    op: op === "open" || op === "close" ? "profile." + op : op,
    ...(error ? { error: protocolError(errorCode(error)) } : {}),
  };
}
