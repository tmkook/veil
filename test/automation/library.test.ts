import { test, expect } from "bun:test";
import { Profiles, proxyServer } from "@/core/profiles";
import { Runtime } from "@/core/runtime";
import { dispatch } from "@/remote/dispatcher";
import { template } from "@/devices/templates";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const header =
  "// @uuid suite-test\n// @name Suite\n// @author Tester\n// @version 1.0.0\n";
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "gru-test-"));
  const runtime = new Runtime(new Profiles(dir), true);
  const profile = runtime.store.add({
    ...template("Windows"),
    name: "one",
    tag: "GUI",
  });
  return {
    runtime,
    profile,
    async clean() {
      await runtime.shutdown();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
test("代理、元数据、重名和脚本摘要", async () => {
  const { runtime: r, clean } = fixture();
  try {
    for (const url of [
      "http://localhost:80",
      "https://localhost:443",
      "socks5://localhost:1080",
    ])
      expect(proxyServer(url)).toBe(url);
    expect(dispatch(r, { op: "tag.list" })).toEqual(["GUI"]);
    expect(dispatch(r, { op: "profile.list", tag: "none" })).toEqual([]);
    const save = (code: string) => r.library.save("file:a.js", code);
    expect(() => save("return 1")).toThrow("script-metadata");
    const script = save(header + "await launch()");
    expect(() => save(header + "return 3")).toThrow("script-duplicate");
    expect(() =>
      save(header.replace("suite-test", "other-id") + "await launch()"),
    ).toThrow("script-duplicate");
    expect(JSON.stringify(dispatch(r, { op: "script.list" }))).not.toContain(
      "await launch()",
    );
    expect(
      new Runtime(new Profiles(r.store.root)).library.get(script.id).hash,
    ).toBe(script.hash);
  } finally {
    await clean();
  }
});
test.skipIf(!process.env.TEST_CHROME)(
  "Playwright 同窗队列、警告、原页面保留、关闭及最后使用时间",
  async () => {
    const { runtime: r, profile: p, clean } = fixture();
    try {
      const script = r.library.save(
        "file:queue.js",
        header +
          '// @inputs {"keyword":{"type":"string","title":"关键词","default":"JavaScript"}}\n' +
          'const page=await launch();if(params.keyword==="unknown"){console.warn("not found");return {status:"warning",count:0}}return {count:2}',
      );
      const original = await r.open(p);
      const page = original.pages()[0];
      const cmd = {
        op: "script.run",
        profileId: p.id,
        scriptId: script.id,
        hash: script.hash,
        closeAfter: true,
      };
      const jobs = ["JavaScript", "unknown"].map((keyword) =>
        dispatch(r, { ...cmd, params: { keyword } }),
      );
      expect(r.updateReady).toBe(false);
      expect(r.states()[p.id]?.queued).toBe(2);
      const [first, second] = (await Promise.all(jobs)) as any[];
      expect(first.script.result.count).toBe(2);
      expect(second.script.status).toBe("warning");
      expect(page.isClosed()).toBe(false);
      expect(original.pages()).toHaveLength(1);
      expect(r.listTasks()[0]?.status).toBe("warning");
      expect(r.updateReady).toBe(false);
      await original.close();
      expect(r.state(p.id)).toBe("closed");
      expect(r.updateReady).toBe(true);
      expect(
        new Profiles(r.store.root).rows.get(p.id)?.lastUsedAt,
      ).toBeTruthy();
      const solo = (await dispatch(r, { ...cmd, headless: true })) as any;
      expect(solo.script.status).toBe("success");
      expect(r.active.size).toBe(0);
    } finally {
      await clean();
    }
  },
  30000,
);
test.skipIf(!process.env.TEST_CHROME)(
  "同一窗口无头任务超时回收，后续任务继续执行",
  async () => {
    const { runtime: r, profile: p, clean } = fixture();
    try {
      const s = r.library.save(
        "file:task.js",
        header +
          "// @timeout 1500\nconst page=await launch({headless:true});await page.waitForTimeout(3000)",
      );
      const ok = r.library.save(
        "file:ok.js",
        header.replace("suite-test", "suite-ok").replace("Suite", "Suite OK") +
          "await launch({headless:true});return {ok:true}",
      );
      const first = r.submitTask(p.id, "script.run", {
        scriptId: s.id,
        hash: s.hash,
      });
      const second = r.submitTask(p.id, "script.run", {
        scriptId: ok.id,
        hash: ok.hash,
      });
      const result = await first.done;
      expect(result.error).toBe("script-timeout");
      expect((await second.done).status).toBe("succeeded");
      expect(r.active.size).toBe(0);
    } finally {
      await clean();
    }
  },
  15000,
);
test.skipIf(!process.env.TEST_VISIBLE)(
  "窗口已打开时无头任务提示先关闭窗口，非无头任务复用原窗口",
  async () => {
    const { runtime: r, profile: p, clean } = fixture();
    const visible = new Runtime(r.store);
    try {
      const session = await visible.open(p);
      const original = session.pages()[0];
      const script = visible.library.save(
        "file:background.js",
        header + "const page=await launch();return await page.title()",
      );
      await expect(
        visible.runScript(
          p.id,
          { scriptId: script.id, hash: script.hash, headless: true },
          false,
        ),
      ).rejects.toThrow("script-headless-active");
      const result = await visible.runScript(
        p.id,
        { scriptId: script.id, hash: script.hash, closeAfter: true },
        false,
      );
      expect(result.script.status).toBe("success");
      expect(visible.active.get(p.id)).toBe(session);
      expect(session.pages()).toHaveLength(1);
      expect(session.pages()[0]).toBe(original);
      expect(original.url()).toBe("about:blank");
    } finally {
      await visible.shutdown();
      await clean();
    }
  },
  15000,
);

test.skipIf(!process.env.TEST_CHROME)(
  "真实 Page、事件、回调、二进制结果、多个标签及本机模块",
  async () => {
    const { runtime: r, profile: p, clean } = fixture();
    try {
      const script = r.library.save(
        "local",
        header +
          `
 const {basename}=await import("node:path");
 const page=await launch({headless:true});
 const context=page.context();
 const browser=context.browser();
 const events=[];
 page.on("response",res=>events.push(res.status()));
 await page.route("**/*",route=>route.fulfill({contentType:"text/html",body:"<button>Check</button>"}));
 const pending=page.waitForResponse(r=>r.url().includes("fixture.test"));
 const nav=await page.goto("https://fixture.test/");
 const status=(await pending).status();
 const label=await page.getByRole("button").evaluate(el=>el.textContent);
 const bytes=await page.screenshot();
 const other=await context.newPage();
 await other.setContent("<title>Other</title>");
 const next=await launch();
 const result={type:browser.browserType().name(),title:await other.title(),same:next.context()===context,
 label,events,status,nav:nav.status(),png:bytes[0],value:await page.evaluate(x=>x+1,3),
 file:basename("/tmp/test.txt"),runtime:typeof Bun,request:typeof playwright.request.newContext};
 await other.close();
 return result;`,
      );
      const result = await r.runScript(
        p.id,
        { scriptId: script.id, hash: script.hash },
        false,
      );
      expect(result.script.result).toEqual({
        type: "chromium",
        title: "Other",
        same: true,
        label: "Check",
        events: [200],
        status: 200,
        nav: 200,
        png: 137,
        value: 4,
        file: "test.txt",
        runtime: "object",
        request: "function",
      });
      expect(r.active.size).toBe(0);
    } finally {
      await clean();
    }
  },
  15000,
);

test("本机脚本可独立运行且超时后释放同窗队列", async () => {
  const { runtime: r, profile: p, clean } = fixture();
  try {
    const hang = r.library.save(
      "local",
      header + "// @timeout 1000\nawait new Promise(()=>{});",
    );
    const next = r.library.save(
      "local",
      header.replace("suite-test", "next-test").replace("Suite", "Next") +
        'const {basename}=await import("node:path"); return [basename("/tmp/report"),typeof playwright.request.newContext];',
    );
    const run = (s: typeof hang) =>
      r.submitTask(p.id, "script.run", { scriptId: s.id, hash: s.hash }).done;
    const [failed, success] = await Promise.all([run(hang), run(next)]);
    expect(failed.error).toBe("script-timeout");
    expect(success.result).toMatchObject({
      script: { result: ["report", "function"] },
    });
    expect(r.isBusy(p.id)).toBe(false);
  } finally {
    await clean();
  }
}, 10000);
