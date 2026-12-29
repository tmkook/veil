import { prepareProfileForm } from "@/core/profile-form";
import type { Hono } from "hono";
import type { AppContext } from "../snapshot";

export function registerProfiles(
  app: Hono,
  { runtime, store, activity, snapshot }: AppContext,
) {
  app.post("/close-all", async (c) => {
    const closed = await runtime.closeAll();
    return c.json({ closed, ...activity() });
  });
  app.post("/:id", async (c) => {
    const data = (await c.req.parseBody()) as Record<string, string>;
    const id = c.req.param("id");
    try {
      if (id === "create" || data.action === "save")
        prepareProfileForm(runtime, id, data);
      if (id === "create") return c.json(snapshotAfterAdd(data));
      if (!store.rows.has(id)) return c.json({ error: "missing" }, 404);
      if (data.action === "save" || data.action === "delete") {
        if (runtime.isBusy(id) || runtime.active.has(id))
          return c.json({ error: "active" }, 409);
        if (data.action === "delete") store.remove(id);
        else store.update(id, data);
        return c.json(snapshot());
      }
      const report = await runtime.run(id, data.action, data);
      return c.json({ ...snapshot(), report });
    } catch (e) {
      return c.json(
        { error: e instanceof Error ? e.message.split("\n")[0] : "error" },
        400,
      );
    }
  });
  function snapshotAfterAdd(data: Record<string, string>) {
    const created = store.add(data);
    return { ...snapshot(), created: created.id };
  }
}
