export type LaunchOptions = { headless?: boolean; closeAfter?: boolean };
export type ChannelMessage = { channel: unknown };
export type WorkerMessage =
  | ChannelMessage
  | { id: number; options: LaunchOptions }
  | { level: "info" | "warn"; parts: string[] }
  | { done: true; result?: unknown; error?: string };
export type HostMessage =
  | ChannelMessage
  | { id: number; guid?: string; error?: string }
  | {
      code: string;
      params: Record<string, unknown>;
      profile: { id: string; name: string; device: string };
      timeoutMs: number;
    };
