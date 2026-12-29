import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { withCapture } from "@/automation/capture";
import {
  importScript,
  normalizeScriptParams,
  parseScript,
} from "@/automation/scripts";

const pageTitleCode = `// @uuid page-title
// @author Veil
// @name 页面标题
// @version 1.0.0
// @inputs {"prefix":{"type":"string","title":"报告前缀","default":"页面检查"},"includeCount":{"type":"boolean","title":"统计链接","default":true}}
const page=await launch()
await page.goto("https://example.com/")
return {label:params.prefix,title:await page.title(),links:params.includeCount?await page.locator("a").count():null}
`;

const exportReportCode = `// @uuid export-report
// @author Veil
// @name 站点日报与链接提取
// @version 1.1.0
// @description 提取页面标题、结构化链接清单与摘要，演示枚举、日期、数值校验及 Playwright 定位器
// @timeout 20000
// @schema {"type":"object","title":"站点日报提取","properties":{"date":{"type":"string","format":"date","title":"报表日期","default":"2026-12-27"},"format":{"type":"string","title":"导出格式","enum":["JSON","CSV"],"default":"JSON"},"maxLinks":{"type":"integer","title":"最大提取条数","default":10,"minimum":1,"maximum":200},"onlyHttps":{"type":"boolean","title":"仅保留 HTTPS 链接","default":true}},"required":["date","format"]}
const page=await launch()
await page.goto("https://example.com/")
const links=page.locator(params.onlyHttps?'a[href^="https://"]':'a[href]')
const items=[]
for(let i=0;i<Math.min(await links.count(),params.maxLinks);i++)items.push(await links.nth(i).getAttribute("href"))
return {date:params.date,links:params.format==="JSON"?items:items.map(x=>JSON.stringify(x)).join("\\n")}
`;

test("脚本导入、元数据指令、JSON Schema 与参数约束校验", async () => {
  const dir = mkdtempSync(join(tmpdir(), "veil-scripts-"));
  const example = join(dir, "page-title.js");
  const reportExample = join(dir, "export-report.js");
  writeFileSync(example, pageTitleCode);
  writeFileSync(reportExample, exportReportCode);
  try {
    const local = await importScript(example);
    const upload = await importScript("file:page-title.js", local.code);
    expect(upload.hash).toBe(local.hash);
    expect(upload.fields.includeCount.default).toBe(true);

    const rich = await importScript(reportExample);
    expect(rich.meta.name).toBe("站点日报与链接提取");
    expect(rich.meta.version).toBe("1.1.0");
    expect(rich.meta.timeoutMs).toBe(20000);
    expect(rich.fields.format.enum).toEqual(["JSON", "CSV"]);
    expect(rich.fields.date.format).toBe("date");
    expect(rich.schema.required).toContain("date");

    expect(
      normalizeScriptParams(
        rich.fields,
        { date: "2026-12-27", format: "CSV", maxLinks: 5, onlyHttps: false },
        false,
      ),
    ).toEqual({
      date: "2026-12-27",
      format: "CSV",
      maxLinks: 5,
      onlyHttps: false,
    });
    expect(() =>
      normalizeScriptParams(
        rich.fields,
        { date: "bad-date", format: "CSV", maxLinks: 5 },
        false,
      ),
    ).toThrow("script-fields");
    expect(() =>
      normalizeScriptParams(
        rich.fields,
        { date: "2026-12-27", format: "XML", maxLinks: 5 },
        false,
      ),
    ).toThrow("script-fields");
    expect(() =>
      normalizeScriptParams(
        rich.fields,
        { date: "2026-12-27", format: "JSON", maxLinks: 999 },
        false,
      ),
    ).toThrow("script-fields");

    expect(() => parseScript("file:a.js", "return @")).toThrow();
    expect(() =>
      parseScript("file:a.js", '// @inputs {"x":{}}\nreturn 1'),
    ).toThrow();
    await expect(importScript("http://example.org/a.js")).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("自动化脚本支持 HTTP 抓包（startCapture / getCaptured / waitForCapturedResponse）", async () => {
  const emitter = new EventEmitter();
  const fakeResponse = (
    url: string,
    method: string,
    status: number,
    resourceType: string,
    body: string,
    contentType = "application/json",
    postData: string | null = null,
  ) => ({
    url: () => url,
    status: () => status,
    allHeaders: async () => ({ "content-type": contentType }),
    headers: () => ({ "content-type": contentType }),
    text: async () => body,
    request: () => ({
      method: () => method,
      resourceType: () => resourceType,
      allHeaders: async () => ({ "x-trace": "t-1" }),
      headers: () => ({ "x-trace": "t-1" }),
      postData: () => postData,
    }),
  });
  const mockPage = {
    on: (ev: string, fn: (...a: unknown[]) => void) => emitter.on(ev, fn),
    off: (ev: string, fn: (...a: unknown[]) => void) => emitter.off(ev, fn),
    goto: async (url: string) => {
      emitter.emit(
        "response",
        fakeResponse(
          "https://example.com/static/app.js",
          "GET",
          200,
          "script",
          "console.log(1)",
          "application/javascript",
        ),
      );
      emitter.emit(
        "response",
        fakeResponse(
          "https://example.com/api/orders",
          "POST",
          200,
          "fetch",
          JSON.stringify({ ok: true, items: [1, 2] }),
          "application/json",
          '{"page":1}',
        ),
      );
      return { status: () => 200, url: () => url };
    },
    waitForResponse: (predicate: (r: unknown) => boolean) =>
      new Promise((resolve) => {
        const onRes = (res: unknown) => {
          if (predicate(res)) {
            emitter.off("response", onRes);
            resolve(res);
          }
        };
        emitter.on("response", onRes);
      }),
    close: async () => {},
  };

  const page = withCapture(mockPage as unknown as Page);
  await page.startCapture({ url: "/api/", resourceTypes: ["xhr", "fetch"] });
  const pending = page.waitForCapturedResponse("/api/orders", {
    method: "POST",
    status: 200,
  });
  await page.goto("https://example.com/");
  const waited = await pending;
  const list = await page.getCaptured();
  await page.clearCaptured();
  const afterClear = await page.getCaptured();
  const stopped = await page.stopCapture();
  expect(emitter.listenerCount("response")).toBe(0);
  const res = { waited, list, afterClear, stopped };
  expect(res.list.length).toBe(1);
  expect(res.list[0].url).toBe("https://example.com/api/orders");
  expect(res.afterClear).toEqual([]);
  expect(res.stopped).toEqual([]);
});
