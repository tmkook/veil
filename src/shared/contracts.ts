import type { Runtime } from "@/core/runtime";
import type { Profile } from "@/core/profiles";
import type { RemoteConnection } from "@/remote/connection";
import type { schema } from "@/diagnostics/diagnostics";

type ProfileList = { profileRevision: number; profiles: Profile[] };
type RemoteSummary = Omit<ReturnType<RemoteConnection["status"]>, "address"> & {
  configured: boolean;
};
export type Activity = {
  nativeAgents: Runtime["nativeAgents"];
  states: ReturnType<Runtime["states"]>;
  active: string[];
  tasks: ReturnType<Runtime["recentActivity"]>;
  remote: RemoteSummary;
} & Partial<ProfileList>;
export type Snapshot = Activity &
  ProfileList & {
    version: string;
    accelerator: import("./downloads").DownloadAccelerator;
    projectUrl: string;
    engines: ReturnType<Runtime["engines"]["list"]>;
    scripts: ReturnType<Runtime["library"]["list"]>;
    schema: typeof schema;
  };
export type Report = NonNullable<Awaited<ReturnType<Runtime["run"]>>>;
