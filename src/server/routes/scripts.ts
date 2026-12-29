import { readAccelerator } from "@/core/downloads";
import type { Hono } from "hono";
import type { AppContext } from "../snapshot";
import { importScript } from "@/automation/scripts";
export function registerScripts(
  app: Hono,
  { runtime, store, activity }: AppContext,
) {
  app.post("/scripts", async (c) => {
    try {
      const {
        action,
        id,
        source,
        code,
        hash,
        profileId,
        params,
        approveNative,
        headless,
        closeAfter,
      } = await c.req.json<{
        action: string;
        id: string;
        source: string;
        code: string;
        hash: string;
        profileId: string;
        approveNative?: boolean;
        headless?: boolean;
        closeAfter?: boolean;
        params: Record<string, unknown>;
      }>();
      if (action === "save") {
        if (approveNative !== true) throw Error("script-approval-required");
        if (id) runtime.library.get(id, hash);
        const saved = runtime.library.save(source, code, id);
        return c.json({ scripts: runtime.library.list(), id: saved.id });
      }
      const script = runtime.library.get(id, hash);
      if (action === "remove") {
        runtime.library.remove(id);
        return c.json({ scripts: runtime.library.list() });
      }
      if (action === "read") return c.json(script);
      if (
        action === "run" &&
        hash === script.hash &&
        store.rows.has(profileId)
      ) {
        const report = await runtime.runScript(profileId, {
          scriptId: id,
          hash,
          params: params || {},
          headless,
          closeAfter,
        });
        return c.json({ report, ...activity() });
      }
      throw Error("script-target");
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      return c.json(
        { error: /^script-[a-z-]+$/.test(message) ? message : "script-failed" },
        400,
      );
    }
  });
  app.post("/import-script", async (c) => {
    try {
      const { source, code } = await c.req.json<{
        source: string;
        code?: string;
      }>();
      return c.json(
        await importScript(source.trim(), code, readAccelerator(store.root)),
      );
    } catch (e) {
      return c.json(
        {
          error:
            e instanceof Error && e.message.startsWith("script-")
              ? e.message
              : "script-download",
        },
        400,
      );
    }
  });
}
