import type { Hono } from "hono";
import type { AppContext } from "../snapshot";

export function registerRemote(
  app: Hono,
  { remote, remoteSummary }: AppContext,
) {
  app.get("/remote", (c) => c.json(remoteSummary()));
  app.get("/remote/settings", (c) => c.json(remote.status()));
  app.post("/remote", async (c) => {
    try {
      const {
        address = "",
        deviceName,
        auto,
        action,
      } = await c.req.json<{
        address?: string;
        deviceName?: string;
        auto?: boolean;
        action: string;
      }>();
      if (action === "disconnect") remote.disconnect();
      else if (action === "rename" && typeof deviceName === "string")
        remote.setDeviceName(deviceName);
      else if (action === "connect")
        remote.connect(address, auto === true, deviceName);
      else if (action === "auto" && typeof auto === "boolean")
        remote.setAuto(auto, address, deviceName);
      else throw Error();
      return c.json(
        action === "connect" || action === "auto"
          ? remote.status()
          : remoteSummary(),
      );
    } catch {
      return c.json({ error: "remote-url" }, 400);
    }
  });
}
