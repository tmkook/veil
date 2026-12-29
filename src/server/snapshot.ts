import { readAccelerator } from "@/core/downloads";
import pkg from "../../package.json";
import type { Snapshot, Activity } from "@/shared/contracts";
import type { Runtime } from "@/core/runtime";
import type { RemoteConnection } from "@/remote/connection";
import { schema } from "@/diagnostics/diagnostics";
const version = pkg.version;
const projectUrl =
  process.env.VEIL_PROJECT_URL?.trim() ||
  ((pkg as { homepage?: string }).homepage?.trim() ?? "");
export function createViews(runtime: Runtime, remote: RemoteConnection) {
  const { store } = runtime;
  function remoteSummary() {
    const { address, ...status } = remote.status();
    return { ...status, configured: Boolean(address) };
  }
  const activity = (): Activity => ({
    nativeAgents: runtime.nativeAgents,
    states: runtime.states(),
    active: [...runtime.active.keys()],
    tasks: runtime.recentActivity(),
    remote: remoteSummary(),
  });
  const snapshot = (): Snapshot => ({
    version,
    projectUrl,
    accelerator: readAccelerator(store.root),
    engines: runtime.engines.list(),
    scripts: runtime.library.list(),
    profileRevision: store.revision,
    profiles: [...store.rows.values()],
    ...activity(),
    schema,
  });
  return { runtime, store, remote, activity, snapshot, remoteSummary };
}
export type AppContext = ReturnType<typeof createViews>;
