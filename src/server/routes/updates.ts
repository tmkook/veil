import { readAccelerator } from "@/core/downloads";
import type { WindowsUpdate } from "@/updates/windows";
import type { Runtime } from "@/core/runtime";
import type { Hono } from "hono";
import { version } from "../../../package.json";

export function registerUpdates(
  app: Hono,
  request: (url: string, options: RequestInit) => Promise<Response> = fetch,
  windows?: { update: WindowsUpdate; runtime: Runtime; restart: () => void },
) {
  if (windows) {
    const { update, runtime, restart } = windows;
    const status = () => ({ state: update.state, progress: update.progress });
    app.get("/updates/status", (c) => c.json(status()));
    app.post("/updates/prepare", async (c) => {
      const body = await c.req.json<{ tag?: string }>().catch(() => null);
      if (
        typeof body?.tag !== "string" ||
        !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(body.tag)
      )
        return c.json({ error: "invalid-tag" }, 400);
      void update.prepare(body.tag, readAccelerator(runtime.store.root));
      return c.json(status());
    });
    app.post("/updates/install", (c) => {
      if (update.state !== "ready" || !runtime.updateReady)
        return c.json(status());
      try {
        update.check();
      } catch {
        update.state = "failed";
        return c.json(status());
      }
      if (runtime.reserveUpdate()) {
        update.state = "installing";
        setTimeout(restart, 500);
      }
      return c.json(status());
    });
  }
  app.get("/updates/latest", async (c) => {
    try {
      const response = await request(
        "https://api.github.com/repos/tmkook/veil/releases/latest",
        {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "Veil/" + version,
          },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!response.ok) throw Error();
      const { tag_name: tag } = await response.json();
      if (typeof tag !== "string" || !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(tag))
        throw Error();
      return c.json({
        ...(windows ? { windows: true } : {}),
        tag,
        available: Bun.semver.order(tag.slice(1), version) > 0,
      });
    } catch {
      return c.json({ error: "github-release-unavailable" }, 502);
    }
  });
}
