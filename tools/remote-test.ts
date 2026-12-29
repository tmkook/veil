import type { ServerWebSocket } from "bun";
import { join } from "node:path";
export function startLab(port = 4322) {
  const token = crypto.randomUUID();
  type Peer = ServerWebSocket<{ agent: boolean }>;
  const consoles = new Set<Peer>();
  let app: Peer | undefined;
  let identity = "";
  function broadcast(data: string) {
    for (const c of consoles) c.send(data);
  }
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(req, s) {
      const u = new URL(req.url);
      if (req.headers.get("host") !== "127.0.0.1:" + s.port)
        return new Response(null, { status: 403 });
      const agent = u.pathname === "/agent";
      if (agent || u.pathname === "/console") {
        if (
          u.searchParams.get("key") !== token ||
          (!agent && req.headers.get("origin") !== u.origin) ||
          (agent && app)
        )
          return new Response(null, { status: 403 });
        if (s.upgrade(req, { data: { agent } })) return;
      }
      if (u.pathname !== "/") return new Response(null, { status: 404 });
      return new Response(
        (
          await Bun.file(join(import.meta.dir, "remote.html")).text()
        ).replaceAll("__KEY__", token),
        {
          headers: {
            "Content-Type": "text/html;charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Security-Policy":
              "default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:;connect-src 'self' ws://127.0.0.1:" +
              s.port +
              ";frame-ancestors 'none'",
          },
        },
      );
    },
    websocket: {
      data: {} as { agent: boolean },
      open(ws) {
        if (ws.data.agent) {
          app = ws;
          broadcast('{"connected":true}');
        } else {
          consoles.add(ws);
          ws.send(JSON.stringify({ connected: !!app }));
          if (identity) ws.send(identity);
        }
      },
      message(ws, data) {
        if (ws === app) {
          const message = String(data);
          try {
            if (JSON.parse(message)?.event === "device.info")
              identity = message;
          } catch {
            return;
          }
          broadcast(message);
        } else if (consoles.has(ws) && app) app.send(String(data));
      },
      close(ws) {
        consoles.delete(ws);
        if (ws === app) {
          app = undefined;
          identity = "";
          broadcast('{"connected":false}');
        }
      },
    },
  });
  return {
    server,
    url: server.url.href,
    endpoint: "ws://127.0.0.1:" + server.port + "/agent?key=" + token,
  };
}
if (import.meta.main) console.log("Veil · " + startLab().url);
