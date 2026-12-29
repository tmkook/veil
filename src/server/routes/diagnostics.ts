import type { Hono } from "hono";
import type { AppContext } from "../snapshot";
import {
  runPreflight,
  type PreflightActionType,
} from "@/diagnostics/preflight";
import { runPreflightAction } from "@/diagnostics/actions";
export function registerDiagnostics(app: Hono, { runtime, store }: AppContext) {
  app.get("/preflight", async (c) =>
    c.json(await runPreflight(store.root, runtime.engines.list())),
  );
  app.post("/preflight/fix", async (c) => {
    const { action } = await c.req
      .json<{ action?: PreflightActionType }>()
      .catch((): { action?: PreflightActionType } => ({}));
    if (!action || action === "none" || action === "open_engines")
      return c.json({ ok: false }, 400);
    const ok = await runPreflightAction(action);
    return c.json({ ok });
  });
}
