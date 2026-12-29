import type { Hono } from "hono";
import type { AppContext } from "../snapshot";

export function registerTasks(app: Hono, { runtime }: AppContext) {
  app.get("/tasks", (c) => c.json(runtime.listTasks(c.req.query("profileId"))));
  app.post("/tasks/cancel", async (c) => {
    try {
      const { taskId } = await c.req.json<{ taskId: string }>();
      return c.json(runtime.cancelTask(taskId));
    } catch {
      return c.json({ error: "task-missing" }, 404);
    }
  });
}
