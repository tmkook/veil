import type { Hono } from "hono";
import type { AppContext } from "../snapshot";

export function registerRemote(
  app: Hono,
  { remote, remoteSummary }: AppContext,
) {
  app.get("/remote", (c) => c.json(remoteSummary()));
  app.post("/remote", async (c) => {
    try {
      const {
        address = "",
        auto,
        action,
      } = await c.req.json<{
        address?: string;
        auto?: boolean;
        action: string;
      }>();
      if (action === "disconnect") remote.disconnect();
      else if (action === "connect") remote.connect(address, auto === true);
      else if (action === "auto" && typeof auto === "boolean")
        remote.setAuto(auto, address);
      else throw Error();
      return c.json(remoteSummary());
    } catch {
      return c.json({ error: "remote-url" }, 400);
    }
  });
}
