import type { Page } from "playwright-core";
import type { SavedScript } from "./library";
import { maxResultBytes, type ScriptLog } from "./scripts";
import { join } from "node:path";

export type Lease = { page: Page; release: (failed: boolean) => Promise<void> };

import { hostChannel } from "./channel";
import type { LaunchOptions, WorkerMessage, HostMessage } from "./api";

export async function runPlaywright(
  script: SavedScript,
  params: Record<string, unknown>,
  profile: { id: string; name: string; device: string },
  launch: (opts: LaunchOptions) => Promise<Lease>,
) {
  const started = performance.now(),
    logs: ScriptLog[] = [],
    leases: Lease[] = [];
  let bridge: ReturnType<typeof hostChannel> | undefined;
  let finished = false,
    failed = true;
  let launching = Promise.resolve();
  const {
    promise: resultPromise,
    resolve,
    reject,
  } = Promise.withResolvers<unknown>();
  const proc = Bun.spawn(
    [process.execPath, "--no-install", join(import.meta.dir, "worker.ts")],
    {
      env: { ...process.env, BUN_INSTALL_AUTO: "disable" },
      stdout: "ignore",
      stderr: "inherit",
      ipc(msg: WorkerMessage, child) {
        if (finished) return;
        if ("done" in msg) {
          if (msg.error) reject(Error(msg.error));
          else resolve(msg.result);
          return;
        }
        if ("level" in msg) {
          if (logs.length < 100)
            logs.push({
              level: msg.level,
              elapsedMs: Math.round(performance.now() - started),
              message: msg.parts.map(String).join(" ").slice(0, 500),
            });
          return;
        }
        if ("channel" in msg) {
          bridge?.dispatch(msg.channel).catch(reject);
          return;
        }
        const reply = (guid?: string, error?: string) => {
          if (!finished)
            child.send({ id: msg.id, guid, error } satisfies HostMessage);
        };
        launching = launching
          .then(async () => {
            if (finished) return;
            const opts = msg.options;
            if (
              !opts ||
              typeof opts !== "object" ||
              (["headless", "closeAfter"] as const).some(
                (k) => opts[k] !== undefined && typeof opts[k] !== "boolean",
              )
            )
              throw Error("script-fields");
            const lease = await launch(opts);
            leases.push(lease);
            if (finished) return;
            if (bridge && bridge.browser !== lease.page.context().browser())
              throw Error("script-browser-closed");
            bridge ??= hostChannel(lease.page, (message) => {
              if (!finished) child.send(message);
            });
            reply(bridge.guid(lease.page));
          })
          .catch((e) =>
            reply(undefined, e instanceof Error ? e.message : String(e)),
          );
      },
      onExit() {
        if (!finished) reject(Error("script-exit"));
      },
    },
  );
  const timeout = setTimeout(
    () => reject(Error("script-timeout")),
    script.meta.timeoutMs,
  );
  try {
    proc.send({
      code: script.code,
      params,
      profile,
      timeoutMs: script.meta.timeoutMs,
    } satisfies HostMessage);
    const result = await resultPromise;
    if (Buffer.byteLength(JSON.stringify(result)) > maxResultBytes)
      throw Error("script-result-size");
    const declared =
      result && typeof result === "object" && "status" in result
        ? result.status
        : undefined;
    const status =
      declared === false || declared === "failed" || declared === "error"
        ? "failed"
        : declared === "warning" || logs.some((l) => l.level === "warn")
          ? "warning"
          : "success";
    failed = status === "failed";
    return {
      source: script.meta.name,
      hash: script.hash,
      meta: script.meta,
      result,
      status,
      logs,
      durationMs: Math.round(performance.now() - started),
      executedAt: new Date().toISOString(),
    };
  } finally {
    finished = true;
    clearTimeout(timeout);
    proc.kill("SIGKILL");
    await proc.exited;
    await launching;
    await bridge?.dispose().catch(() => {});
    for (const lease of leases.reverse()) await lease.release(failed);
  }
}
