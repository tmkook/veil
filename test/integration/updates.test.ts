import { saveAccelerator } from "@/core/downloads";
import { expect, test } from "bun:test";
import { Hono } from "hono";
import { registerUpdates } from "@/server/routes/updates";
import { version } from "../../package.json";

import { createHash, randomBytes, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signingKey } from "../../tools/sign-windows";
import {
  WindowsUpdate,
  verifyRelease,
  checkInstaller,
  message,
  feed,
  setup,
} from "@/updates/windows";
import { Runtime } from "@/core/runtime";
import { Profiles } from "@/core/profiles";

test("GitHub 更新检查按稳定版本比较，拒绝无效标签与失败响应", async () => {
  const app = new Hono();
  let tag = "v" + version;
  let url = "";
  registerUpdates(app, async (input) => {
    url = input;
    return tag
      ? Response.json({ tag_name: tag })
      : new Response(null, { status: 403 });
  });
  const latest = () => app.request("/updates/latest");
  expect(await (await latest()).json()).toEqual({ tag, available: false });
  expect(url).toBe("https://api.github.com/repos/tmkook/veil/releases/latest");
  tag = "v9999.10.0";
  expect(await (await latest()).json()).toEqual({ tag, available: true });
  for (const invalid of ["v1.0.0-beta", "url", ""]) {
    tag = invalid;
    expect((await latest()).status).toBe(502);
  }
});

function fixture() {
  const { key, pub } = signingKey(randomBytes(32).toString("base64"));
  const bytes = Buffer.from("test installer");
  const manifest = {
    tag: "v9999.1.0",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const release = {
    ...manifest,
    signature: sign(null, message(manifest), key).toString("base64"),
  };
  return { pub, bytes, release };
}

test("Windows 更新签名绑定平台、版本、长度和摘要，拒绝篡改、错误密钥和降级", () => {
  const { release, pub, bytes } = fixture();
  expect(verifyRelease(release, pub)).toEqual(release);
  expect(() => verifyRelease(release, fixture().pub)).toThrow();
  expect(() => verifyRelease(release, pub, "9999.1.0")).toThrow();
  expect(() => verifyRelease(release, pub, "9999.2.0")).toThrow();
  for (const change of [
    { tag: "v9999.1.1" },
    { tag: "../bad" },
    { size: release.size + 1 },
    { sha256: "a".repeat(64) },
    { signature: "no" },
  ]) {
    expect(() => verifyRelease({ ...release, ...change }, pub)).toThrow();
  }
  expect(() => checkInstaller(bytes, release)).not.toThrow();
  expect(() => checkInstaller(Buffer.alloc(bytes.length), release)).toThrow();
});

test("Windows 下载上限与安装前复验，异常可重试，等待运行时空闲后只交接一次", async () => {
  const { release, pub, bytes } = fixture();
  const root = mkdtempSync(join(tmpdir(), "veil-update-"));
  const dir = join(root, "updates");
  const runtime = new Runtime(new Profiles(root));
  let content = Buffer.concat([bytes, bytes]);
  let count = 0;
  let restarts = 0;
  const update = new WindowsUpdate(dir, pub, async (url) => {
    if (url === feed) return Response.json(release);
    expect(url).toBe(
      "https://github.com/tmkook/veil/releases/download/v9999.1.0/Veil-Setup.exe",
    );
    count++;
    return new Response(content);
  });
  try {
    await update.prepare("v9999.1.1");
    expect(count).toBe(0);
    await update.prepare(release.tag);
    expect(update.state).toBe("failed");
    expect(existsSync(join(dir, setup))).toBe(false);
    content = Buffer.from(bytes);
    await Promise.all([
      update.prepare(release.tag),
      update.prepare(release.tag),
    ]);
    expect(count).toBe(2);
    expect(update.progress).toBe(100);
    expect(update.state).toBe("ready");
    const app = new Hono();
    registerUpdates(app, fetch, { update, runtime, restart: () => restarts++ });
    const install = async () =>
      (await app.request("/updates/install", { method: "POST" })).json();
    runtime.engines.checking = true;
    expect(await install()).toMatchObject({ state: "ready" });
    runtime.engines.checking = false;
    writeFileSync(join(dir, setup), Buffer.alloc(bytes.length));
    expect(await install()).toMatchObject({ state: "failed" });
    expect(runtime.updateReady).toBe(true);
    await update.prepare(release.tag);
    expect(await install()).toMatchObject({ state: "installing" });
    await install();
    expect(runtime.updateReady).toBe(false);
    await Bun.sleep(600);
    expect(restarts).toBe(1);
  } finally {
    await runtime.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Windows 更新清单直连，仅安装包经过全局加速且仍校验签名和摘要", async () => {
  const { pub, bytes, release } = fixture();
  const root = mkdtempSync(join(tmpdir(), "veil-accelerated-"));
  const runtime = new Runtime(new Profiles(root));
  const requests: string[] = [];
  const prefix = "https://moeyy.cn/gh-proxy/";
  const update = new WindowsUpdate(join(root, "updates"), pub, async (url) => {
    requests.push(url);
    return url === feed ? Response.json(release) : new Response(bytes);
  });
  try {
    saveAccelerator(root, prefix);
    const app = new Hono();
    registerUpdates(app, fetch, { runtime, update, restart: () => {} });
    await app.request("/updates/prepare", {
      method: "POST",
      body: JSON.stringify({ tag: release.tag }),
    });
    for (let i = 0; i < 100 && update.state === "downloading"; i++)
      await Bun.sleep(10);
    expect(requests).toEqual([
      feed,
      prefix +
        "https://github.com/tmkook/veil/releases/download/" +
        release.tag +
        "/Veil-Setup.exe",
    ]);
    expect(update.state).toBe("ready");
    expect(update.check()).toEqual(release);
  } finally {
    await runtime.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});
