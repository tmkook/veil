import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { startLab } from "../../tools/remote-test";
import { Runtime } from "@/core/runtime";
import { Profiles } from "@/core/profiles";
import { RemoteConnection } from "@/remote/connection";
import { template } from "@/devices/templates";
test.skipIf(!process.env.TEST_CHROME)(
  "远程测试页 → WS 握手 → 选择标签和窗口 → 无头脚本 → 取回结果",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "gru-lab-"));
    const r = new Runtime(new Profiles(root), true);
    const p = r.store.add({
      ...template("Windows"),
      name: "Remote QA",
      tag: "local",
    });
    const lab = startLab(0);
    r.library.save(
      "local",
      `// @uuid remote-demo
// @name Remote demo
// @author Veil
// @version 1.0.0
// @inputs {"keyword":{"type":"string","title":"Keyword"}}
const page = await launch({ headless: true });
await page.goto(${JSON.stringify(lab.url)});
return params.keyword + " " + await page.title();`,
    );
    const remote = new RemoteConnection(r);
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(7000);
      page.on("pageerror", (e) => console.error(e));
      await page.goto(lab.url);
      remote.connect(await page.locator("#endpoint").inputValue());
      await page
        .locator("#profile option")
        .first()
        .waitFor({ state: "attached" });
      await page.selectOption("#tag", "local");
      expect(await page.locator("#profile").inputValue()).toBe(p.id);
      await page
        .locator("#script option")
        .first()
        .waitFor({ state: "attached" });
      await page.fill("#params", JSON.stringify({ keyword: "Playwright" }));
      await page.click("#run");
      await page
        .locator("#log")
        .filter({ hasText: "Playwright Veil · 远程控制测试" })
        .waitFor();
      expect(r.listTasks()[0].status).toBe("succeeded");
      expect(r.active.size).toBe(0);
      const ctx = await r.open(p, false);
      await ctx.pages()[0].goto(lab.url);
      await page.click("#pages");
      const previewImg = page.locator("#previews img").first();
      await previewImg.waitFor();
      expect(await page.locator("#previews").innerText()).toContain(lab.url);
      expect(
        await previewImg.evaluate(
          (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
        ),
      ).toBe(true);
    } finally {
      remote.dispose();
      await lab.server.stop(true);
      await r.shutdown();
      await browser.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  20000,
);

test.skipIf(!process.env.TEST_VISIBLE)(
  "可见窗口下远程无头请求及时拒绝，脚本内部冲突可查询，原窗口仍可用",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "veil-ws-visible-"));
    const r = new Runtime(new Profiles(root));
    const p = r.store.add({ ...template("Windows"), name: "Visible" });
    r.library.save(
      "local",
      `// @uuid visible-check
// @name Visible
// @author Test
// @version 1.0.0
// @inputs {"hidden":{"type":"boolean","title":"Hidden"}}
const page = await launch({headless:params.hidden});
return await page.title();`,
    );
    const lab = startLab(0);
    const remote = new RemoteConnection(r);
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const original = await r.open(p);
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      remote.connect(lab.endpoint);
      await page.goto(lab.url);
      await page
        .locator("#identity")
        .filter({ hasText: remote.status().deviceId })
        .waitFor();
      await page
        .locator("#script option")
        .first()
        .waitFor({ state: "attached" });
      for (const button of ["run", "queue"]) {
        await page.click("#clear");
        await page.check("#headless");
        await page.click("#" + button);
        await page
          .locator("#log")
          .filter({ hasText: "script_headless_active" })
          .waitFor();
        expect(r.listTasks()).toHaveLength(0);
      }
      await page.uncheck("#headless");
      await page.fill("#params", '{"hidden":true}');
      await page.click("#clear");
      await page.click("#queue");
      await page
        .locator("#log")
        .filter({ hasText: "script_headless_active" })
        .waitFor();
      expect(r.listTasks()[0]?.status).toBe("failed");
      await page.fill("#params", '{"hidden":false}');
      await page.check("#after");
      await page.click("#clear");
      await page.click("#run");
      await page.locator("#log").filter({ hasText: "succeeded" }).waitFor();
      expect(r.active.get(p.id)).toBe(original);
      expect(original.pages()).toHaveLength(1);
    } finally {
      remote.dispose();
      await lab.server.stop(true);
      await r.shutdown();
      await browser.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  20000,
);
