import type { Hono } from "hono";
import type { AppContext } from "../snapshot";

export function registerEngines(app: Hono, { runtime }: AppContext) {
  app.post("/engines/check", async (c) => {
    try {
      const body = await c.req
        .json<{ manifestUrl?: string }>()
        .catch((): { manifestUrl?: string } => ({}));
      return c.json(await runtime.engines.checkUpdates(body.manifestUrl));
    } catch {
      return c.json({ error: "engine-manifest" }, 400);
    }
  });
  app.get("/engines", (c) => c.json(runtime.engines.list()));
  app.post("/engines", async (c) => {
    const { id, action } = await c.req.json<{
      id: string;
      action: string;
    }>();
    try {
      if (action === "trial") await runtime.engines.trial(id);
      else runtime.engines.change(id, action);
      return c.json(runtime.engines.list());
    } catch {
      return c.json({ error: "engine-operation" }, 409);
    }
  });
}
