import { Profiles } from "@/core/profiles";
import { Runtime } from "@/core/runtime";
import { RemoteConnection } from "@/remote/connection";
import { createApp } from "@/server/app";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("WebUI 表单、转义与来源限制", async () => {
  const dir = mkdtempSync(join(tmpdir(), "webui-"));
  process.env.PROFILE_ROOT = dir;
  try {
    const { app } = await import("@/main");
    const host = "127.0.0.1:" + (process.env.PORT || 4321);
    const base = "http://" + host;
    const body = new URLSearchParams({
      name: "<demo>",
      device: "Windows",
      locale: "en-US",
      timezoneId: "UTC",
      colorScheme: "light",
    });
    const submit = (origin: string) =>
      app.request(base + "/create", {
        method: "POST",
        headers: { origin, host },
        body,
      });
    expect((await submit("https://invalid.example")).status).toBe(403);
    expect((await submit(base)).status).toBe(200);
    const state = await (
      await app.request(base + "/api", { headers: { host } })
    ).json();
    const save = (approveNative: boolean) =>
      app.request(base + "/scripts", {
        method: "POST",
        headers: { origin: base, host, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          source: "local",
          approveNative,
          code: "// @uuid local-test\n// @name Local\n// @author QA\n// @version 1.0.0\nreturn 1;",
        }),
      });
    expect(await (await save(false)).json()).toMatchObject({
      error: "script-approval-required",
    });
    expect(await (await save(true)).json()).toMatchObject({
      scripts: [{ approved: true }],
    });
    expect(state.profiles[0].name).toBe("<demo>");
    expect(state.schema.properties.details.title).toBe("包含屏幕和硬件信息");
  } finally {
    delete process.env.PROFILE_ROOT;
    rmSync(dir, { recursive: true });
  }
});

test("桌面会话校验适用于静态资源、状态和独立路由", async () => {
  const root = mkdtempSync(join(tmpdir(), "veil-session-"));
  const runtime = new Runtime(new Profiles(root));
  const remote = new RemoteConnection(runtime);
  try {
    const config = {
      host: "127.0.0.1",
      port: 4567,
      origin: "http://127.0.0.1:4567",
      desktopSecret: "test-only",
    };
    const app = await createApp(runtime, remote, config);
    const headers = {
      host: "127.0.0.1:4567",
      cookie: "studio_session=test-only",
    };
    for (const path of [
      "/",
      "/ui.js",
      "/ui.css",
      "/basecoat.css",
      "/icon.png",
      "/api",
      "/remote",
      "/engines",
      "/tasks",
      "/update-ready",
    ]) {
      const url = config.origin + path;
      expect(
        (await app.request(url, { headers: { host: headers.host } })).status,
      ).toBe(403);
      const response = await app.request(url, { headers });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-security-policy")).toContain(
        "frame-ancestors 'none'",
      );
      expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
    }
    const state = await (
      await app.request(config.origin + "/api", { headers })
    ).json();
    expect(state.remote).not.toHaveProperty("address");
    expect(
      (
        await app.request(config.origin + "/close-all", {
          method: "POST",
          headers,
        })
      ).status,
    ).toBe(403);
    const result = await app.request(config.origin + "/close-all", {
      method: "POST",
      headers: { ...headers, origin: config.origin },
    });
    expect(await result.json()).toMatchObject({ closed: 0, active: [] });
  } finally {
    remote.dispose();
    await runtime.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});
