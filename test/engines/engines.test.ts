import { test, expect } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  rmSync,
  symlinkSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Profiles } from "@/core/profiles";
import { Runtime } from "@/core/runtime";
import { Engines } from "@/engines/manager";
import { template } from "@/devices/templates";
import { RemoteConnection } from "@/remote/connection";
import { platformKey } from "@/engines/catalog";

test("跨平台安装包映射（Windows EXE / macOS DMG / Linux TAR.XZ）与目录保护", () => {
  const dir = mkdtempSync(join(tmpdir(), "engines-"));
  try {
    const store = new Profiles(dir);
    const engines = new Engines(store);
    const key = platformKey();
    expect(engines.list().entries.map((e) => e.id)).toEqual(
      key === "darwin-x64"
        ? ["cloakbrowser", "fingerprint-chromium"]
        : key
          ? ["moltskin-browser", "cloakbrowser", "fingerprint-chromium"]
          : [],
    );

    // Explicit Windows x64 verification: Fingerprint Chromium uses .exe, Moltskin uses .zip
    const winEngines = new Engines(store, { platform: "win32", arch: "x64" });
    const winFp = winEngines
      .list()
      .entries.find((e) => e.id === "fingerprint-chromium")!;
    expect(winFp.format).toBe("exe");
    expect(winFp.platform).toBe("win32-x64");
    const winMolt = winEngines
      .list()
      .entries.find((e) => e.id === "moltskin-browser")!;
    expect(winMolt.format).toBe("zip");

    // Explicit macOS arm64 & x64 verification: Fingerprint Chromium uses .dmg disk image
    for (const arch of ["arm64", "x64"] as const) {
      const macEngines = new Engines(store, { platform: "darwin", arch });
      const macFp = macEngines
        .list()
        .entries.find((e) => e.id === "fingerprint-chromium")!;
      expect(macFp.format).toBe("dmg");
      expect(macFp.platform).toBe(`darwin-${arch}`);
    }

    // Explicit Linux x64 verification
    const linuxEngines = new Engines(store, { platform: "linux", arch: "x64" });
    const linuxFp = linuxEngines
      .list()
      .entries.find((e) => e.id === "fingerprint-chromium")!;
    expect(linuxFp.format).toBe("tar.xz");

    expect(() => engines.change("chromium-1260", "install")).toThrow();
    expect(engines.preferred).not.toBe("chromium-1260");
    expect(() => engines.change("chrome", "default")).toThrow();
    expect(() => engines.change("chrome", "uninstall")).toThrow();
    expect(() => engines.change("../", "install")).toThrow();
    expect(() => engines.resolve("firefox-1589")).toThrow();
    expect(store.add({ ...template("Windows"), name: "test" }).engine).toBe(
      "chrome",
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("远程清单检查更新、SHA-256 校验与无损热升级", async () => {
  const dir = mkdtempSync(join(tmpdir(), "engine-update-"));
  const pkgBuild = mkdtempSync(join(tmpdir(), "pkg-build-"));
  try {
    // Prepare a synthetic tar.gz package containing the expected platform binary layout
    const bundleRoot = join(pkgBuild, "payload");
    const binRel =
      process.platform === "darwin"
        ? "Chromium.app/Contents/MacOS/Chromium"
        : process.platform === "win32"
          ? "chrome.exe"
          : "chrome";
    const fullBin = join(bundleRoot, binRel);
    mkdirSync(join(fullBin, ".."), { recursive: true });
    writeFileSync(fullBin, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

    const archivePath = join(pkgBuild, "fp-160.tar.gz");
    const tarProc = Bun.spawn(
      ["tar", "-czf", archivePath, "-C", bundleRoot, "."],
      {
        stdout: "ignore",
        stderr: "inherit",
      },
    );
    expect(await tarProc.exited).toBe(0);
    const archiveBytes = readFileSync(archivePath);
    const digest = createHash("sha256").update(archiveBytes).digest("hex");

    const store = new Profiles(dir);
    // Simulate an installed older 148.0.7778.215 build
    const existingBin = join(dir, "engines", "fingerprint-chromium", binRel);
    mkdirSync(join(existingBin, ".."), { recursive: true });
    writeFileSync(existingBin, "old-binary", { mode: 0o755 });

    const engines = new Engines(store, { probeLaunch: false });
    expect(
      engines.list().entries.find((e) => e.id === "fingerprint-chromium")
        ?.installed,
    ).toBe(true);

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req, s) {
        const path = new URL(req.url).pathname;
        if (path === "/manifest.json") {
          return Response.json({
            updatedAt: "2026-12-27T00:00:00Z",
            engines: {
              "fingerprint-chromium": {
                version: "160.0.8200.1",
                format: "tar.gz",
                url: `http://127.0.0.1:${s.port}/fp-160.tar.gz`,
                digest,
                size: archiveBytes.byteLength,
              },
              "moltskin-browser": {
                version: "160.0.8200.1.125",
              },
            },
          });
        }
        if (path === "/fp-160.tar.gz") {
          return new Response(archiveBytes, {
            headers: { "Content-Type": "application/gzip" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });

    try {
      const state = await engines.checkUpdates(
        `http://127.0.0.1:${server.port}/manifest.json`,
      );
      const fp = state.entries.find((e) => e.id === "fingerprint-chromium")!;
      expect(fp.updateAvailable).toBe(true);
      expect(fp.latestVersion).toBe("160.0.8200.1");

      engines.change("fingerprint-chromium", "update");
      for (let i = 0; i < 100 && engines.job; i++) {
        if (engines.job.error) throw Error(engines.job.message);
        await Bun.sleep(20);
      }
      expect(engines.job).toBeNull();
      const updated = engines
        .list()
        .entries.find((e) => e.id === "fingerprint-chromium")!;
      expect(updated.version).toBe("160.0.8200.1");
      expect(updated.installedVersion).toBe("160.0.8200.1");
      expect(updated.updateAvailable).toBe(false);
    } finally {
      server.stop(true);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(pkgBuild, { recursive: true, force: true });
  }
});

test.skipIf(!process.env.TEST_ENGINES)(
  "安装内核真实启动、默认版本持久化与卸载保护",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "engines-"));
    const store = new Profiles(dir);
    const runtime = new Runtime(store, true);
    const engines = runtime.engines;
    try {
      for (const id of process.env.TEST_ENGINES!.split(",")) {
        const path = join(engines.root, id);
        symlinkSync(
          resolve(process.env.TEST_ENGINE_ROOT || ".data/engines", id),
          path,
          "dir",
        );
        const managed = engines.list().entries.some((e) => e.id === id);
        if (managed) {
          engines.change(id, "default");
          expect(new Engines(store).preferred).toBe(id);
        } else expect(() => engines.change(id, "default")).toThrow();
        expect(() => engines.change(id, "uninstall")).toThrow();
        const p = store.add({
          ...template(id.startsWith("webkit") ? "iPhone" : "Windows"),
          name: "test",
          engine: id,
        });

        expect(() => engines.change(id, "uninstall")).toThrow();
        const ctx = await runtime.open(p);
        expect(ctx.browser()?.browserType().name()).toBe(
          ["moltskin-browser", "cloakbrowser", "fingerprint-chromium"].includes(
            id,
          )
            ? "chromium"
            : id.split("-")[0],
        );
        const report = await runtime.run(p.id, "inspect", { details: "1" });
        expect(report?.values.language).toBe("zh-CN");
        await runtime.run(p.id, "close");
        store.remove(p.id);
        if (
          managed &&
          engines.list().entries.some((e) => e.ready && e.id !== id)
        ) {
          engines.change(
            engines.list().entries.find((e) => e.ready && e.id !== id)!.id,
            "default",
          );
          engines.change(id, "uninstall");
          expect(
            engines.list().entries.find((e) => e.id === id)?.installed,
          ).toBe(false);
        }
      }
    } finally {
      await runtime.shutdown();
      rmSync(dir, { recursive: true });
    }
  },
  60000,
);

test.skipIf(!process.env.TEST_CHROME)(
  "查询参数授权、实时延迟、协议幂等去重、掉线重连、重启恢复与手动断开",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "remote-"));
    const runtime = new Runtime(new Profiles(dir), true);
    const created = runtime.store.add({
      ...template("Windows"),
      name: "local test",
      entry: "https://example.com/",
    });
    runtime.library.save(
      "file:demo.js",
      '// @uuid demo-test\n// @author Tester\n// @name 演示脚本\n// @version 1.2.0\n// @inputs {"mode":{"type":"string","title":"模式","enum":["fast","deep"],"default":"fast"}}\nawait launch();return params.mode',
    );
    let connection = new RemoteConnection(runtime);
    let connections = 0;
    let close = () => {};
    let sendToClient: (payload: object) => void = () => {};
    const replies: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req, s) {
        const url = new URL(req.url);
        if (
          url.searchParams.get("key") !== "test/abc" ||
          url.searchParams.get("tenant") !== "demo"
        )
          return new Response("no", { status: 403 });
        if (!s.upgrade(req)) return new Response("");
      },
      websocket: {
        open(ws) {
          connections++;
          close = () => ws.close();
          sendToClient = (payload) => ws.send(JSON.stringify(payload));
          ws.send(JSON.stringify({ op: "profile.list", requestId: "1" }));
        },
        message(_ws, msg) {
          replies.push(String(msg));
        },
      },
    });
    const wait = async (check: () => boolean) => {
      for (let i = 0; i < 150; i++) {
        if (check()) return;
        await Bun.sleep(20);
      }
      throw Error(JSON.stringify(connection.status()));
    };
    try {
      const url =
        "ws://127.0.0.1:" + server.port + "/ws?key=test%2Fabc&tenant=demo";
      const identity = {
        event: "device.info",
        deviceId: connection.status().deviceId,
        deviceName: connection.status().deviceName,
      };
      expect(() => connection.connect("http://example.org/?key=a")).toThrow();
      expect(() => connection.connect("wss://example.org/")).toThrow();
      connection.connect(url, true);
      await wait(
        () => connection.status().pingMs !== null && replies.length === 2,
      );
      expect(JSON.parse(replies.shift()!)).toEqual(identity);
      expect(replies[0]).toContain("local test");
      expect(replies[0]).not.toContain("fingerprint");
      expect(connection.status().address).toBe(url);
      expect(connection.status().state).toBe("online");

      // Verify studio-remote/1.1 capabilities, script.schema, structured errors & duplicate requestId deduplication
      sendToClient({ op: "hello", requestId: "req-hello" });
      sendToClient({
        op: "script.schema",
        scriptId: "demo-test",
        profileId: created.id,
        requestId: "req-schema",
      });
      // Send duplicate requestId twice — handledRequests must increment only once!
      sendToClient({
        op: "profile.get",
        profileId: created.id,
        requestId: "req-dedup",
      });
      sendToClient({
        op: "profile.get",
        profileId: created.id,
        requestId: "req-dedup",
      });
      sendToClient({
        op: "script.run",
        scriptId: "demo-test",
        profileId: created.id,
        hash: "wrong-hash",
        requestId: "req-bad-hash",
      });
      await wait(() => replies.length >= 6);
      const beforeDedupCount = connection.status().handledRequests;
      expect(beforeDedupCount).toBe(5); // 1 + hello + schema + dedup(once) + bad-hash
      const schemaReply = JSON.parse(
        replies.find((r) => r.includes('"req-schema"'))!,
      );
      expect(schemaReply.ok).toBe(true);
      expect(schemaReply.result.meta.version).toBe("1.2.0");
      expect(schemaReply.result.schema.properties.mode.enum).toEqual([
        "fast",
        "deep",
      ]);
      const badHashReply = JSON.parse(
        replies.find((r) => r.includes('"req-bad-hash"'))!,
      );
      expect(badHashReply.ok).toBe(false);
      expect(badHashReply.error.code).toBe("script_hash_mismatch");

      close();
      await wait(() => connection.status().state === "retrying");
      expect(connection.status().pingMs).toBeNull();
      await wait(
        () => connections === 2 && connection.status().pingMs !== null,
      );
      connection.stop();
      connection.dispose();
      connection = new RemoteConnection(runtime);
      connection.start();
      await wait(
        () => connections === 3 && connection.status().pingMs !== null,
      );
      await wait(
        () => replies.filter((msg) => msg.includes("device.info")).length === 2,
      );
      expect(
        replies
          .filter((msg) => msg.includes("device.info"))
          .map((msg) => JSON.parse(msg)),
      ).toEqual([identity, identity]);
      connection.setAuto(false, "");
      expect(connection.status().state).toBe("online");
      expect(connection.status().auto).toBe(false);
      connection.setAuto(true, "");
      connection.disconnect();
      connection.start();
      expect(connection.status().state).toBe("offline");
      expect(connection.status().auto).toBe(false);
      expect(connection.status().address).toBe(url);
      expect(connection.status().pingMs).toBeNull();
    } finally {
      connection.dispose();
      server.stop(true);
      rmSync(dir, { recursive: true });
    }
  },
  20000,
);

test("远程控制地址支持非回环 ws 协议，明文返回并在断开与重启后持久化保留", () => {
  const dir = mkdtempSync(join(tmpdir(), "remote-persist-"));
  const runtime = new Runtime(new Profiles(dir), true);
  const url = "ws://127.0.0.2:4321/ws?key=plain-secret-123";
  let connection = new RemoteConnection(runtime);
  try {
    expect(() => connection.connect("http://example.org/?key=a")).toThrow();
    expect(() => connection.connect("ws://example.org/")).toThrow();
    connection.connect(url, false);
    expect(connection.status().address).toBe(url);
    expect(connection.status().auto).toBe(false);

    connection.disconnect();
    expect(connection.status().state).toBe("offline");
    expect(connection.status().address).toBe(url);
    expect(connection.status().auto).toBe(false);
    connection.dispose();

    connection = new RemoteConnection(runtime);
    connection.start();
    expect(connection.status().state).toBe("offline");
    expect(connection.status().address).toBe(url);
    expect(connection.status().auto).toBe(false);
  } finally {
    connection.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
