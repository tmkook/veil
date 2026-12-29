import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Profiles } from "@/core/profiles";
import { Runtime } from "@/core/runtime";
import { RemoteConnection } from "@/remote/connection";
import { dispatch } from "@/remote/dispatcher";
import { template } from "@/devices/templates";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "veil-protocol-"));
  const r = new Runtime(new Profiles(root));
  const p = r.store.add({ ...template("Windows"), name: "test" });
  const gate = Promise.withResolvers<never>();
  // Hold a running job without a real browser or timing assumptions.
  const block = () => {
    r.open = () => gate.promise;
  };
  const release = () => gate.reject(Error("engine-missing"));
  return {
    r,
    p,
    block,
    release,
    async clean() {
      if (r.isBusy(p.id)) release();
      await r.shutdown();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
async function until(predicate: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (predicate()) return;
    await Bun.sleep(10);
  }
  throw Error("Missing WebSocket response");
}

test("WebSocket 回执顺序、重连幂等、任务归属和参数预检", async () => {
  const { r, p, block, release, clean } = fixture();
  const rc = new RemoteConnection(r);
  const messages: any[] = [];
  let connected = 0,
    send: (cmd: object) => void,
    drop: () => void;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, s) {
      if (!s.upgrade(req)) return new Response("");
    },
    websocket: {
      open(ws) {
        connected++;
        send = (cmd) => {
          ws.send(JSON.stringify(cmd));
        };
        drop = () => ws.close();
      },
      message(_ws, data) {
        messages.push(JSON.parse(String(data)));
      },
    },
  });
  const url = "ws://127.0.0.1:" + server.port + "/?key=";
  async function ask(requestId: string, cmd: object) {
    const start = messages.length;
    send({ requestId, ...cmd });
    const find = () =>
      messages.slice(start).find((x) => x.requestId === requestId);
    await until(() => !!find());
    return find();
  }
  const submit = {
    op: "task.submit",
    taskOp: "profile.close",
    profileId: p.id,
  };
  try {
    rc.connect(url + "A", true);
    await until(() => connected === 1);
    const ack = await ask("one", submit);
    const taskId = ack.result.taskId;
    await until(() => messages.some((x) => x.task?.status === "succeeded"));
    const identity = {
      event: "device.info",
      deviceName: rc.status().deviceName,
      deviceId: rc.status().deviceId,
    };
    expect(messages[0]).toEqual(identity);
    expect(messages[1]).toEqual(ack);
    expect(messages.slice(2).map((x) => x.task.status)).toEqual([
      "queued",
      "running",
      "succeeded",
    ]);
    expect(messages.every((m) => !m.task || m.task.requestId === "one")).toBe(
      true,
    );
    const start = messages.length;
    rc.setDeviceName("  远控一号  ");
    await until(() => messages.length > start);
    expect(messages[start]).toEqual({ ...identity, deviceName: "远控一号" });
    drop!();
    await until(() => connected === 2 && messages.length > start + 1);
    expect(messages[start + 1]).toEqual(messages[start]);
    const replay = await ask("one", {
      profileId: p.id,
      taskOp: "profile.close",
      op: "task.submit",
    });
    expect(replay.result).toMatchObject({ taskId, status: "succeeded" });
    expect(r.listTasks()).toHaveLength(1);
    expect((await ask("one", { op: "hello" })).error.code).toBe(
      "request_conflict",
    );
    expect((await ask("invalid", { op: "test" })).error.code).toBe(
      "unsupported_op",
    );
    const script = r.library.save(
      "local",
      `// @uuid demo
// @name Test
// @version 1.0.0
// @author QA
// @inputs {"n":{"title":"n","type":"integer","max":1}}
return 1;`,
    );
    const invalid = await ask("bad", {
      ...submit,
      taskOp: "script.run",
      scriptId: script.id,
      hash: script.hash,
      params: { n: 2 },
    });
    expect(invalid.error.code).toBe("script_fields");
    expect(r.listTasks()).toHaveLength(1);
    const create = {
      op: "profile.create",
      templateId: "ip13",
      name: "Remote",
      tag: "tests",
    };
    const created = await ask("create", create);
    expect(created.result.name).toBe("Remote");
    expect((await ask("create", create)).result.id).toBe(created.result.id);
    expect(r.store.rows.size).toBe(2);
    const remove = { op: "profile.remove", profileId: created.result.id };
    expect((await ask("remove", remove)).result.removed).toBe(true);
    expect((await ask("remove", remove)).result.removed).toBe(true);
    const other = r.store.add({ ...template("Windows"), name: "other" });
    for (let i = 0; i < 41; i++) await r.run(other.id, "close");
    expect(
      (await ask("all", { op: "task.list" })).result.map((x: any) => x.taskId),
    ).toEqual([taskId]);
    expect(
      (await ask("mine", { op: "task.list", profileId: p.id })).result,
    ).toHaveLength(1);
    block();
    const old = await ask("slow", { ...submit, taskOp: "profile.open" });
    const queued = await ask("queued", submit);
    rc.connect(url + "B");
    await until(
      () =>
        connected === 3 &&
        messages.filter((x) => x.event === "device.info").length === 4,
    );
    messages.length = 0;
    expect((await ask("get", { op: "task.get", taskId })).error.code).toBe(
      "task_not_found",
    );
    expect(
      (await ask("cancel", { op: "task.cancel", taskId: queued.result.taskId }))
        .error.code,
    ).toBe("task_not_found");
    release();
    await until(() => !r.isBusy(p.id));
    expect((await ask("all", { op: "task.list" })).result).toEqual([]);
    expect(messages.some((m) => m.event)).toBe(false);
    expect(r.getTask(old.result.taskId)?.status).toBe("failed");
  } finally {
    rc.dispose();
    await server.stop(true);
    await clean();
  }
}, 15000);

test("取消释放队列、排队超时、等待不终止任务、按窗口过滤", async () => {
  const { r, p, block, release, clean } = fixture();
  const cmd = (op: string, args: object = {}) =>
    dispatch(r, { op, profileId: p.id, ...args }) as any;
  const submit = (taskOp = "profile.close", args: object = {}) =>
    cmd("task.submit", { taskOp, ...args });
  try {
    block();
    const running = submit("profile.open");
    await Bun.sleep(0);
    expect(() => cmd("task.cancel", { taskId: running.taskId })).toThrow(
      "task_not_cancellable",
    );
    const jobs = Array.from({ length: 31 }, () => submit());
    expect(() => submit()).toThrow("queue-full");
    for (const job of jobs)
      expect(cmd("task.cancel", { taskId: job.taskId }).status).toBe(
        "cancelled",
      );
    expect(r.states()[p.id]?.queued).toBe(0);
    const expiring = submit("profile.close", { queueTimeoutMs: 25 });
    expect(
      (await cmd("task.get", { taskId: running.taskId, waitMs: 5 })).status,
    ).toBe("running");
    const timed = await cmd("task.get", {
      taskId: expiring.taskId,
      waitMs: 1000,
    });
    expect(timed).toMatchObject({
      status: "failed",
      error: { code: "queue_timeout" },
    });
    const ok = submit();
    const result = cmd("task.get", { taskId: ok.taskId, waitMs: 1000 });
    release();
    expect((await result).status).toBe("succeeded");
    expect(
      (await cmd("task.get", { taskId: ok.taskId, waitMs: 1000 })).status,
    ).toBe("succeeded");
    expect(r.isBusy(p.id)).toBe(false);
  } finally {
    await clean();
  }
});

test("仅按内置模板创建，名称和标签局部更新，活动或排队窗口不可改删", async () => {
  const { r, p, clean } = fixture();
  const cmd = (op: string, fields: object = {}) =>
    dispatch(r, { op, ...fields }) as any;
  try {
    const hello = cmd("hello");
    expect(Object.keys(hello).sort()).toEqual([
      "capabilities",
      "protocolVersion",
    ]);
    expect(hello.capabilities).toContain("template.list");
    const templates = cmd("template.list");
    const devices = ["Windows", "MacBook", "iPhone", "Android", "Tablet"];
    for (const device of devices) {
      const rows = cmd("template.list", { device });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows).toEqual(
        templates.filter((row: { device: string }) => row.device === device),
      );
    }
    for (const device of [
      "",
      "all",
      "iphone",
      "unknown",
      "constructor",
      null,
      42,
      ["Windows"],
    ])
      expect(() => cmd("template.list", { device })).toThrow("invalid_request");
    expect(templates).toContainEqual({
      id: "ip13",
      device: "iPhone",
      name: "iPhone 13",
    });
    expect(new Set(templates.map((m: { id: string }) => m.id)).size).toBe(
      templates.length,
    );
    for (const op of ["profile.create", "profile.update", "profile.remove"])
      expect(hello.capabilities).toContain(op);
    expect(() => cmd("profile.create")).toThrow("invalid_request");
    for (const templateId of ["missing", "redmi16-example", "custom-Windows"])
      expect(() => cmd("profile.create", { templateId })).toThrow(
        "template_not_found",
      );
    for (const other of [
      { name: " " },
      { tag: "x".repeat(65) },
      { engine: "unknown-engine" },
      { proxy: "http://user:password@localhost:8080" },
      { proxy: 42 },
      { seed: p.seed },
      { seed: 9999 },
      { seed: "12345" },
      { entry: "https://example.com/\nfile:///local" },
      { entry: [] },
      { note: "x".repeat(161) },
      { blockImages: "1" },
      { width: "123" },
      { device: "Windows" },
      { params: {} },
    ])
      expect(() =>
        cmd("profile.create", { templateId: "ip13", ...other }),
      ).toThrow("invalid_request");
    expect(r.store.rows.size).toBe(1);
    const seed = p.seed === 12345 ? 12346 : 12345;
    const custom = cmd("profile.create", {
      templateId: "ip13",
      name: "Mobile",
      tag: "QA",
      seed,
      note: "  备注  ",
      entry: "https://example.com\nhttps://example.org/path",
      proxy: "socks5://localhost:1080",
      blockImages: true,
      engine: r.engines.preferred,
    });
    expect(new Profiles(r.store.root).rows.get(custom.id)).toMatchObject({
      name: "Mobile",
      tag: "QA",
      seed,
      modelId: "ip13",
      note: "备注",
      entries: ["https://example.com/", "https://example.org/path"],
      proxy: "socks5://localhost:1080",
      blockImages: true,
      engine: r.engines.preferred,
    });
    for (const key of ["entry", "entries", "proxy", "note", "seed"])
      expect(custom).not.toHaveProperty(key);
    const created = cmd("profile.create", { templateId: "ip13" });
    expect(created).toMatchObject({
      name: "iPhone 13",
      tag: "",
      device: "iPhone",
      modelId: "ip13",
      state: "closed",
    });
    expect(created).not.toHaveProperty("fingerprint");
    const profileId = created.id;
    const before = structuredClone(r.store.rows.get(profileId)!);
    expect(before.engine).toBe(r.engines.preferred);
    expect(before.fingerprint.isMobile).toBe(true);
    expect(before.seed).not.toBe(p.seed);
    expect(() => cmd("profile.update", { profileId })).toThrow(
      "invalid_request",
    );
    expect(() =>
      cmd("profile.update", { profileId, templateId: "ip13" }),
    ).toThrow("invalid_request");
    expect(() => cmd("profile.remove", { profileId, tag: "extra" })).toThrow(
      "invalid_request",
    );
    cmd("profile.update", { profileId, name: " Mobile " });
    expect(cmd("profile.update", { profileId, tag: "QA" })).toMatchObject({
      name: "Mobile",
      tag: "QA",
    });
    expect(new Profiles(r.store.root).rows.get(profileId)).toEqual({
      ...before,
      name: "Mobile",
      tag: "QA",
    });
    expect(cmd("profile.update", { profileId, tag: "" }).tag).toBe("");
    const job = r.submitTask(profileId, "close");
    expect(() => cmd("profile.remove", { profileId })).toThrow("profile_busy");
    expect(() => cmd("profile.update", { profileId, name: "blocked" })).toThrow(
      "profile_busy",
    );
    await job.done;
    expect(cmd("profile.remove", { profileId })).toEqual({
      id: profileId,
      removed: true,
    });
    expect(new Profiles(r.store.root).rows.has(profileId)).toBe(false);
    expect(() => cmd("profile.remove", { profileId })).toThrow(
      "profile_not_found",
    );
  } finally {
    await clean();
  }
});

test("获取窗口所有打开页面的 URL、标题与截屏，支持指定标签页与格式参数", async () => {
  const { r, p, clean } = fixture();
  const cmd = (op: string, fields: object = {}) =>
    dispatch(r, { op, ...fields }) as any;
  try {
    expect(cmd("hello").capabilities).toContain("profile.pages");
    expect(await cmd("profile.pages", { profileId: p.id })).toEqual({
      id: p.id,
      open: false,
      totalPages: 0,
      pages: [],
    });
    await expect(
      cmd("profile.pages", { profileId: p.id, pageIndex: 0 }),
    ).rejects.toThrow("page-not-found");

    const calls: any[] = [];
    const makePage = (url: string, title: string, closed = false) => ({
      isClosed: () => closed,
      url: () => url,
      title: async () => title,
      screenshot: async (opts: any) => {
        calls.push({ url, opts });
        return Buffer.from("img:" + url + ":" + opts.type);
      },
    });
    r.active.set(p.id, {
      pages: () => [
        makePage("https://a.example/login", "登录页"),
        makePage("https://closed.example/", "已关闭", true),
        makePage("https://b.example/orders", "订单列表"),
      ],
    } as any);

    const all = await cmd("profile.pages", { profileId: p.id });
    expect(all).toEqual({
      id: p.id,
      open: true,
      totalPages: 2,
      pages: [
        {
          index: 0,
          url: "https://a.example/login",
          title: "登录页",
          mimeType: "image/jpeg",
          screenshot: Buffer.from("img:https://a.example/login:jpeg").toString(
            "base64",
          ),
        },
        {
          index: 1,
          url: "https://b.example/orders",
          title: "订单列表",
          mimeType: "image/jpeg",
          screenshot: Buffer.from("img:https://b.example/orders:jpeg").toString(
            "base64",
          ),
        },
      ],
    });
    expect(calls[0].opts).toMatchObject({
      type: "jpeg",
      quality: 80,
      fullPage: false,
      animations: "disabled",
    });

    const single = await cmd("profile.pages", {
      profileId: p.id,
      pageIndex: 1,
      type: "png",
      fullPage: true,
    });
    expect(single).toEqual({
      id: p.id,
      open: true,
      totalPages: 2,
      pages: [
        {
          index: 1,
          url: "https://b.example/orders",
          title: "订单列表",
          mimeType: "image/png",
          screenshot: Buffer.from("img:https://b.example/orders:png").toString(
            "base64",
          ),
        },
      ],
    });

    calls.length = 0;
    const urlsOnly = await cmd("profile.pages", {
      profileId: p.id,
      screenshot: false,
    });
    expect(urlsOnly).toEqual({
      id: p.id,
      open: true,
      totalPages: 2,
      pages: [
        { index: 0, url: "https://a.example/login", title: "登录页" },
        { index: 1, url: "https://b.example/orders", title: "订单列表" },
      ],
    });
    expect(calls).toHaveLength(0);

    await expect(
      cmd("profile.pages", { profileId: p.id, pageIndex: 2 }),
    ).rejects.toThrow("page-not-found");
    expect(() => cmd("profile.pages", { profileId: "missing" })).toThrow(
      "profile_not_found",
    );
    for (const bad of [
      {},
      { profileId: p.id, pageIndex: -1 },
      { profileId: p.id, pageIndex: 1.5 },
      { profileId: p.id, type: "webp" },
      { profileId: p.id, type: "png", quality: 80 },
      { profileId: p.id, quality: 0 },
      { profileId: p.id, quality: 101 },
      { profileId: p.id, screenshot: "no" },
      { profileId: p.id, extra: true },
    ]) {
      expect(() => cmd("profile.pages", bad)).toThrow("invalid_request");
    }
  } finally {
    r.active.delete(p.id);
    await clean();
  }
});
