import { installedUpdater } from "./updates/windows";
import { createApp } from "./server/app";
import { Runtime } from "./core/runtime";
import { Profiles } from "./core/profiles";
import { RemoteConnection } from "./remote/connection";
const desktopSecret = process.env.STUDIO_DESKTOP_SECRET;
delete process.env.STUDIO_DESKTOP_SECRET;
const port = Number(process.env.PORT || 4321);
const host = "127.0.0.1";
const origin = "http://" + host + ":" + port;
const store = new Profiles(process.env.PROFILE_ROOT || ".data");
const runtime = new Runtime(store, process.env.STUDIO_HEADLESS === "1");

const remote = new RemoteConnection(runtime);
const update = import.meta.main ? installedUpdater(store.root) : undefined;
let restart: () => void;
export const app = await createApp(
  runtime,
  remote,
  {
    desktopSecret,
    host,
    port,
    origin,
  },
  update ? { update, restart: () => restart() } : undefined,
);
if (import.meta.main) {
  const server = Bun.serve({ hostname: host, port, fetch: app.fetch });
  if (desktopSecret) {
    const parent = process.ppid;
    setInterval(() => {
      if (process.ppid !== parent) void stop();
    }, 2000).unref();
  }
  remote.start();
  console.log(origin);
  if (process.platform === "win32" && process.env.GRU_OPEN_UI === "1")
    Bun.spawn(["rundll32.exe", "url.dll,FileProtocolHandler", origin]).unref();

  restart = () => void stop(42);
  async function stop(code = 0) {
    remote.dispose();
    await server.stop(true);
    await runtime.shutdown();
    process.exit(code);
  }
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}
