import { parseStartUrls } from "@/shared/addresses";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Profiles, proxyServer } from "@/core/profiles";
import { presets, options } from "@/devices/fingerprint";
import { Runtime } from "@/core/runtime";
import { dispatch } from "@/remote/dispatcher";
const base = {
  name: "demo",
  device: "Android",
  locale: "zh-CN",
  timezoneId: "Asia/Shanghai",
  colorScheme: "dark",
};
test("设备模板与参数边界", () => {
  for (const device of Object.keys(presets))
    expect(options({ ...base, device }).viewport.width).toBeGreaterThan(0);
  expect(() => options({ ...base, width: "-5" })).toThrow();
  expect(() => options({ ...base, device: "unknown" })).toThrow();
  expect(() => options({ ...base, timezoneId: "unknown" })).toThrow();
});
test("代理需要端口，拒绝内联凭据", () => {
  expect(proxyServer("socks5://localhost:1080")).toBe(
    "socks5://localhost:1080",
  );
  for (const invalid of [
    "http://example.org",
    "socks5://a:b@localhost:1080",
    "socks5://host",
  ])
    expect(() => proxyServer(invalid)).toThrow();
});
test("独立目录、重新加载与远程摘要", async () => {
  const dir = mkdtempSync(join(tmpdir(), "profiles-"));
  try {
    const store = new Profiles(dir);
    const a = store.add(base),
      b = store.add(base);
    expect(store.session(a.id)).not.toBe(store.session(b.id));
    expect(() => store.session("../")).toThrow();
    expect(() => store.add({ ...base, pwa: "on" })).toThrow();
    const runtime = new Runtime(new Profiles(dir));
    const rows = dispatch(runtime, { op: "profile.list" });
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain("fingerprint");
  } finally {
    rmSync(dir, { recursive: true });
  }
});
import { template, randomDevicePreset, type Device } from "@/devices/templates";
test("同设备随机规格、定位和边界", () => {
  for (const key of Object.keys(presets)) {
    const device = key as Device;
    const initial = template(device);
    const next = { ...initial, ...randomDevicePreset(device, initial) };
    expect(options(next).viewport).not.toEqual(options(initial).viewport);
    expect(options(initial).hasTouch).toBe(
      ["iPhone", "Android", "Tablet"].includes(device),
    );
  }
  expect(options({ ...base, coordinates: "0, 0" }).geolocation?.latitude).toBe(
    0,
  );
  expect(
    options({
      ...base,
      coordinates: "31.2304，121.4737",
      geoPermission: "deny",
    }),
  ).toMatchObject({
    geoPermission: "deny",
    geolocation: { latitude: 31.2304, longitude: 121.4737, accuracy: 0 },
  });
  expect(options(base).geoPermission).toBe("prompt");
  const cases: Record<string, string>[] = [
    { coordinates: "90" },
    { coordinates: "-100,10" },
    { coordinates: "30,190" },
    { accuracy: "10" },
    { geoPermission: "bad" },
    { screenWidth: "250" },
    { contrast: "bad" },
    { userAgent: "bad\nvalue" },
  ];
  for (const fields of cases) {
    expect(() => options({ ...base, ...fields })).toThrow();
  }
});

import { catalog } from "@/devices/catalog";
import { deviceAgent } from "@/devices/user-agent";
test("所有型号保留显示与硬件参数并按设备与内核版本同步 UA", () => {
  const ids = new Set<string>();
  for (const device of Object.keys(catalog) as Device[]) {
    for (const model of catalog[device]) {
      expect(ids.has(model.id)).toBe(false);
      ids.add(model.id);
      const row = template(device, model.id);
      const actual = options(row);
      expect(actual.screen.width).toBe(model.display[2]);
      expect(actual.hasTouch).toBe(model.touch);
      expect(row.cores).toBe(String(model.cpu));
      expect(row.userAgent).toBe("");
      expect(actual.userAgent).toBeUndefined();
      const synced = deviceAgent(device, model.id, "148.0.7778.215");
      expect(synced).toMatch(/^[ -~]{1,512}$/);
      if (device === "Windows") {
        expect(synced).toContain("Windows NT 10.0; Win64; x64");
        expect(synced).toContain("Chrome/148.0.0.0");
      } else if (device === "MacBook") {
        expect(synced).toContain("Macintosh; Intel Mac OS X 10_15_7");
        expect(synced).toContain("Chrome/148.0.0.0");
      } else if (device === "iPhone") {
        expect(synced).toContain("iPhone; CPU iPhone OS ");
        expect(synced).toContain("CriOS/148.0.0.0 Mobile/15E148 Safari/604.1");
        expect(synced).not.toContain("Version/");
      } else if (device === "Android") {
        expect(synced).toContain("Linux; Android ");
        expect(synced).toContain("Chrome/148.0.0.0 Mobile Safari/537.36");
      } else if (model.id.startsWith("ipad-")) {
        expect(synced).toContain("iPad; CPU OS 27_0 like Mac OS X");
        expect(synced).toContain("CriOS/148.0.0.0 Mobile/15E148 Safari/604.1");
      } else {
        expect(synced).toContain("Linux; Android ");
        expect(synced).toContain("Chrome/148.0.0.0 Safari/537.36");
        expect(synced).not.toContain(" Mobile ");
      }
      if (device === "Android" || device === "iPhone")
        expect(model.system).toBeTruthy();
    }
  }
  expect(() => options({ ...base, modelId: "ip13" })).toThrow();
});

test("启动网址保留原始错误行号，跳过空行", () => {
  expect(
    parseStartUrls(" https://example.com \r\n\r\nhttps://example.org"),
  ).toEqual(["https://example.com/", "https://example.org/"]);
  expect(() => parseStartUrls("https://example.com\n\ninvalid")).toThrow(
    "entry-3",
  );
});

test("迁移旧预设和标记为 preset 的 UA，保留手动 UA", () => {
  const root = mkdtempSync(join(tmpdir(), "ua-migration-"));
  try {
    const store = new Profiles(root);
    const userAgent =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const input = { ...template("iPhone", "ip13"), name: "test", userAgent };
    const custom = store.add(input);
    const old = store.add(input);
    const generated = store.add(input);
    writeFileSync(
      join(root, generated.id + ".json"),
      JSON.stringify({ ...generated, uaMode: "preset" }),
    );
    const manual = store.add({ ...input, userAgent: "My QA/1" });
    for (const p of [old, manual])
      writeFileSync(
        join(root, p.id + ".json"),
        JSON.stringify({ ...p, uaMode: undefined }),
      );
    const loaded = new Profiles(root);
    expect(loaded.rows.get(old.id)?.fingerprint.userAgent).toBeUndefined();
    expect(
      loaded.rows.get(generated.id)?.fingerprint.userAgent,
    ).toBeUndefined();
    expect(loaded.rows.get(generated.id)?.uaMode).toBe("native");
    expect(loaded.rows.get(manual.id)?.fingerprint.userAgent).toBe("My QA/1");
    expect(loaded.rows.get(custom.id)?.fingerprint.userAgent).toBe(userAgent);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("平板物理分辨率、布局尺寸和具体机型配置", () => {
  for (const model of catalog.Tablet) {
    const row = template("Tablet", model.id);
    const f = options(row);
    expect([
      f.screen.width * f.deviceScaleFactor,
      f.screen.height * f.deviceScaleFactor,
    ]).toEqual(model.panel!);
    expect(f.viewport).toEqual(f.screen);
    expect(f.hasTouch && f.isMobile).toBe(true);
    expect([row.font, row.audio, row.memory, row.webgl, row.canvas]).toEqual([
      "",
      "",
      "",
      "",
      "",
    ]);
  }
  expect(template("Tablet", "matepad115s").cores).toBe("6");
  expect(template("Tablet", "ipad-pro13").cores).toBe("9");
  expect(template("Tablet", "ipad-pro13-1tb").cores).toBe("10");
});

test("台式机配置的逻辑处理器、显示器和触控", () => {
  const machines = [...catalog.Windows, ...catalog.MacBook].filter(
    (m) => m.desktop,
  );
  expect(machines).toHaveLength(12);
  expect(template("Windows", "m70t4-i5").cores).toBe("16");
  expect(template("MacBook", "studio-m3ultra").cores).toBe("28");
  for (const m of machines) {
    const [w, h, sw, sh, scale] = m.display;
    expect(m.touch).toBe(false);
    expect(w <= sw && h <= sh).toBe(true);
    if (m.panel) expect([sw * scale, sh * scale]).toEqual(m.panel);
    const row = template(m.brand === "Apple" ? "MacBook" : "Windows", m.id);
    expect([row.memory, row.audio, row.webgl, row.canvas, row.font]).toEqual([
      "",
      "",
      "",
      "",
      "",
    ]);
  }
});
