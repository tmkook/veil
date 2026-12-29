import { test, expect } from "bun:test";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { Profiles } from "@/core/profiles";
import { Runtime } from "@/core/runtime";
import { nativeOptions } from "@/devices/native";
import { template } from "@/devices/templates";

const base = {
  ...template("Windows"),
  name: "test",
  cores: "6",
  memory: "4",
  engine: "cloakbrowser",
};

test("窗口种子独立、持久化、三种内核参数与跨平台指纹一致性参数", () => {
  const root = mkdtempSync(join(tmpdir(), "seed-"));
  try {
    const store = new Profiles(root);
    const a = store.add({ ...base, seed: "23456" });
    const b = store.add(base);
    expect(b.seed).not.toBe(a.seed);
    expect(() => store.add({ ...base, seed: "23456" })).toThrow("seed-used");
    expect(() => store.update(b.id, { ...base, seed: "999" })).toThrow(
      "seed-invalid",
    );
    expect(store.update(a.id, base).seed).toBe(23456);
    expect(new Profiles(root).rows.get(a.id)?.seed).toBe(23456);
    for (const engine of [
      "moltskin-browser",
      "cloakbrowser",
      "fingerprint-chromium",
    ]) {
      const { args, page, persona } = nativeOptions({ ...a, engine });
      expect(args).toContain("--disable-blink-features=AutomationControlled");
      expect(args).toContain(
        "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      );
      expect(
        args.some((a) =>
          /^--(user-agent|fingerprint-brand|force-webrtc|enforce-webrtc)/.test(
            a,
          ),
        ),
      ).toBe(false);
      if (engine === "moltskin-browser") {
        expect(args).toContain("--moltskin-hide-webdriver");
        expect(args).toContain("--moltskin-cdp-stealth");
        expect(args).toContain("--moltskin-runtime-enable-stealth");
        expect(args).toContain("--moltskin-canvas-noise=23456");
        expect(args).toContain("--moltskin-audio-noise=23456");
        expect(args).toContain("--moltskin-hardware-concurrency=6");
        expect(args).toContain("--moltskin-device-memory=4");
        expect(args).toContain("--moltskin-platform=windows:10.0.0:x86_64");
        expect(args).toContain("--moltskin-locale=zh-CN");
      } else {
        expect(args).toContain("--fingerprint=23456");
        expect(args).toContain("--fingerprint-hardware-concurrency=6");
        if (engine === "cloakbrowser") {
          expect(args).toContain("--fingerprint-display-dpr=1.25");
          expect(args).toContain("--fingerprint-max-touch-points=0");
        }
      }
      expect(persona.languages).toEqual(["zh-CN", "zh"]);
      expect(page.cores).toBe("");
      expect(page.memory).toBe(engine === "fingerprint-chromium" ? "4" : "");
    }
    const androidProfile = store.add({
      ...template("Android", "pixel8"),
      name: "pixel",
      engine: "fingerprint-chromium",
    });
    const androidOpts = nativeOptions(androidProfile);
    expect(androidOpts.persona.platform).toBe("Linux armv81");
    expect(androidProfile.modelId).toBe("pixel8");
    expect(androidOpts.persona.mobile).toBe(true);
    expect(store.update(a.id, { ...base, seed: "34567" }).seed).toBe(34567);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const engine of ["cloakbrowser", "fingerprint-chromium"])
  test.skipIf(!process.env.TEST_ENGINES?.split(",").includes(engine))(
    engine + " 重启、反检测原生伪装与手动配置",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "native-"));
      const store = new Profiles(root);
      const runtime = new Runtime(store, true);
      try {
        symlinkSync(
          resolve(process.env.TEST_ENGINE_ROOT || ".data/engines", engine),
          join(runtime.engines.root, engine),
          "dir",
        );
        const p = store.add({ ...base, engine, seed: "23456" });
        const b = store.add({ ...base, engine, seed: "34567", cores: "8" });
        async function read(id: string) {
          const ctx = await runtime.open(store.rows.get(id)!);
          const page = ctx.pages()[0];
          const major = ctx.browser()!.version().split(".")[0];
          const session = await ctx.newCDPSession(page);
          // Verify --enable-automation is genuinely stripped at the binary level
          await expect(
            session.send("Browser.getBrowserCommandLine"),
          ).rejects.toThrow("--enable-automation not set");
          await session.detach();

          // Verify actual Chromium command line via chrome://version
          await page.goto("chrome://version/");
          const cmdText = await page.locator("#command_line").innerText();
          expect(cmdText).toContain(
            "--fingerprint=" + store.rows.get(id)!.seed,
          );
          expect(cmdText).not.toContain("--enable-automation");
          expect(cmdText).not.toContain("--enable-unsafe-swiftshader");

          await page.route("**/*", (route) =>
            route.fulfill({
              contentType: "text/html",
              body: "<!doctype html><title>local</title>",
            }),
          );
          await page.goto("https://studio.invalid/");

          const stealthProbe = await page.evaluate(async () => {
            const getCtx = HTMLCanvasElement.prototype.getContext;
            const uaData = (navigator as any).userAgentData;
            const high = uaData
              ? await uaData.getHighEntropyValues(["platform", "uaFullVersion"])
              : null;
            return {
              hasOwnCores: Object.hasOwn(navigator, "hardwareConcurrency"),
              hasOwnMemory: Object.hasOwn(navigator, "deviceMemory"),
              webdriver: navigator.webdriver,
              getCtxStr: getCtx.toString(),
              getCtxHasProto: "prototype" in getCtx,
              audioStr: window.AudioContext.toString(),
              languages: navigator.languages,
              uaPlatform: high?.platform,
            };
          });
          expect(stealthProbe.hasOwnCores).toBe(false);
          expect(stealthProbe.hasOwnMemory).toBe(false);
          expect(stealthProbe.webdriver).toBe(false);
          expect(stealthProbe.getCtxStr).toBe(
            "function getContext() { [native code] }",
          );
          expect(stealthProbe.getCtxHasProto).toBe(false);
          expect(stealthProbe.audioStr).toBe(
            "function AudioContext() { [native code] }",
          );
          expect(stealthProbe.languages).toEqual(["zh-CN", "zh"]);
          expect(stealthProbe.uaPlatform).toBe("Windows");

          const image = await page.evaluate(() => {
            const c = document.createElement("canvas");
            const g = c.getContext("2d")!;
            g.font = "18px sans-serif";
            const fill = g.createLinearGradient(0, 0, 300, 150);
            fill.addColorStop(0, "#8738af");
            fill.addColorStop(1, "#eb8051");
            g.fillStyle = fill;
            g.fillRect(0, 0, 300, 150);
            g.fillStyle = "#b45";
            g.fillText("Studio session 123", 20, 42);
            return c.toDataURL();
          });
          const report = await runtime.run(id, "inspect", { details: "1" });
          const v = report!.values as any;
          expect(v.userAgent).toContain("Chrome/" + major + ".");
          expect(v.stealth?.passed).toBe(true);
          await runtime.run(id, "close");
          return {
            image: Bun.hash(image),
            audio: v.audio,
            canvas: v.canvas,
            webgl: v.webgl,
            cores: v.cores,
            memory: v.memory,
            language: v.language,
            timezone: v.timezone,
            screen: v.screen,
            ua: v.userAgent,
            platform: v.platform,
          };
        }
        const a1 = await read(p.id);
        const b1 = await read(b.id);
        expect(await read(p.id)).toEqual(a1);
        expect(a1).toMatchObject({
          cores: 6,
          memory: 4,
          language: "zh-CN",
          timezone: "Asia/Shanghai",
          platform: "Win32",
          ua: expect.stringContaining("Chrome/"),
        });
        expect(b1.cores).toBe(8);
        if (engine === "fingerprint-chromium")
          expect(a1.image).not.toBe(b1.image);
        else if (a1.image === b1.image)
          console.info(
            "CloakBrowser 145: the two test seeds produced the same Canvas sample.",
          );
        store.update(b.id, { ...base, engine, seed: "45678", cores: "4" });
        const updated = await read(b.id);
        expect(updated.cores).toBe(4);
        await runtime.engines.trial(engine, true);
        expect(
          runtime.engines.list().entries.find((e) => e.id === engine)?.running,
        ).toBe(true);
      } finally {
        await runtime.shutdown();
        rmSync(root, { recursive: true, force: true });
      }
    },
    60000,
  );
