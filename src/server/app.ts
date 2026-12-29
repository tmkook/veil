import type { WindowsUpdate } from "@/updates/windows";
import { saveAccelerator } from "@/core/downloads";
import { Hono } from "hono";
import type { Runtime } from "@/core/runtime";
import type { RemoteConnection } from "@/remote/connection";
import { registerAssets } from "./assets";
import { registerMiddleware, type ServerConfig } from "./middleware";
import { createViews } from "./snapshot";
import { registerDiagnostics } from "./routes/diagnostics";
import { registerUpdates } from "./routes/updates";
import { registerTasks } from "./routes/tasks";
import { registerScripts } from "./routes/scripts";
import { registerRemote } from "./routes/remote";
import { registerEngines } from "./routes/engines";
import { registerProfiles } from "./routes/profiles";
export async function createApp(
  runtime: Runtime,
  remote: RemoteConnection,
  config: ServerConfig,
  windows?: { update: WindowsUpdate; restart: () => void },
) {
  const app = new Hono();
  registerMiddleware(app, config);
  if (windows)
    app.use("*", async (c, next) => {
      if (windows.update.state === "installing" && c.req.method !== "GET")
        return c.json({ error: "restarting" }, 503);
      await next();
    });
  await registerAssets(app);
  const context = createViews(runtime, remote);
  const { store, activity, snapshot } = context;
  app.post("/settings/download-accelerator", async (c) => {
    try {
      const { accelerator } = await c.req.json<{ accelerator: unknown }>();
      return c.json({ accelerator: saveAccelerator(store.root, accelerator) });
    } catch {
      return c.json({ error: "download-accelerator" }, 400);
    }
  });
  app.get("/api", (c) => c.json(snapshot()));
  if (config.desktopSecret)
    app.get("/update-ready", (c) => c.json(runtime.updateReady));
  app.get("/active", (c) => {
    const revision = c.req.query("profiles");
    if (revision !== undefined && revision !== String(store.revision)) {
      return c.json({
        ...activity(),
        profileRevision: store.revision,
        profiles: [...store.rows.values()],
      });
    }
    return c.json(activity());
  });
  registerDiagnostics(app, context);
  registerTasks(app, context);
  registerUpdates(app, fetch, windows ? { ...windows, runtime } : undefined);
  registerScripts(app, context);
  registerRemote(app, context);
  registerEngines(app, context);
  // The profile action route matches /:id. Register it after all named routes.
  registerProfiles(app, context);
  return app;
}
