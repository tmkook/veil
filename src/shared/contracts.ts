import type { Profile } from "@/core/profiles";
import type { LocalScript } from "@/automation/scripts";
import type { PlatformKey, PackageFormat } from "@/engines/catalog";
import type { DownloadAccelerator } from "./downloads";

type ProfileList = { profileRevision: number; profiles: Profile[] };
type RemoteSummary = {
  state: string;
  auto: boolean;
  configured: boolean;
  deviceName: string;
  defaultDeviceName: string;
  customDeviceName: string;
  deviceId: string;
  deviceIdSource: string;
  handledRequests: number;
  pingMs: number | null;
  lastError: string | null;
  connectedAt: number | null;
  capabilities: string[];
};
type Task = {
  taskId: string;
  profileId: string;
  op: string;
  source: "remote" | "local";
  scriptName?: string;
  status: string;
  durationMs?: number;
};
type Engine = {
  id: string;
  name: string;
  format: PackageFormat;
  ready: boolean;
  installed: boolean;
  installedVersion: string;
  platform: PlatformKey;
  capabilities: ReturnType<typeof import("@/engines/adapters").capabilities>;
  running: boolean;
  refs: number;
  version: string;
  latestVersion: string;
  updateAvailable: boolean;
};
type Job = {
  id: string;
  action: string;
  error: boolean;
  message: string | null;
  progress: number;
};
export type Activity = {
  nativeAgents: Record<string, string>;
  states: Record<string, {state: string; queued: number; lastUsedAt?: string}>;
  active: string[];
  tasks: Task[];
  remote: RemoteSummary;
} & Partial<ProfileList>;
export type Snapshot = Activity & ProfileList & {
  version: string;
  accelerator: DownloadAccelerator;
  projectUrl: string;
  engines: {
    platform: PlatformKey;
    entries: Engine[];
    job: Job | null;
    checkedAt: string | null;
    preferred: string;
    writable: boolean;
    manifestUrl: string | null;
  };
  scripts: (Omit<LocalScript, "source" | "code"> & { id: string; approved: boolean })[];
  schema: Record<string, unknown>;
};
export type Report = {
  profile: string;
  differences: unknown[];
  fontFallback?: boolean;
  renderedFonts?: string[];
  values: { gpu?: { renderer: string }; stealth?: {passed: boolean; score: number} };
};
