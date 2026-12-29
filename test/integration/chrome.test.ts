import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Profiles } from "@/core/profiles";
import { Runtime } from "@/core/runtime";
test.skipIf(!process.env.TEST_CHROME)(
  "Chrome 隔离、持久化和实际环境值",
  async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          '<!DOCTYPE html><meta name="viewport" content="width=device-width">',
          { headers: { "Content-Type": "text/html" } },
        ),
    });
    const dir = mkdtempSync(join(tmpdir(), "chrome-test-"));
    const store = new Profiles(dir);
    const runtime = new Runtime(store, true);
    const input = {
      name: "demo",
      device: "iPhone",
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai",
      colorScheme: "dark",
      contrast: "more",
      forcedColors: "active",
      userAgent: "Studio QA/1.0",
      geoPermission: "allow",
      coordinates: "48.125,11.55",
      accuracy: "23",
      blockImages: "1",
      webrtc: "disabled",
      reduce: "1",
      cores: "6",
      memory: "2",
      font: "Arial",
      canvas: "display-p3",
      webgl: "low-power",
      audio: "44100",
      entry: server.url.href,
    };
    const a = store.add(input),
      b = store.add({
        ...input,
        device: "Windows",
        locale: "en-US",
        timezoneId: "UTC",
        colorScheme: "light",
      });
    try {
      const page = (await runtime.open(a)).pages()[0];
      await page.evaluate(() => {
        localStorage.setItem("demo", "A");
        document.cookie = "demo=A; Max-Age=3600";
      });
      const read = async (p: typeof a) =>
        (await runtime.open(p))
          .pages()[0]
          .evaluate(() => [localStorage.getItem("demo"), document.cookie]);
      expect(await read(b)).toEqual([null, ""]);
      const other = await runtime.run(b.id, "inspect");
      expect(other?.differences).toEqual([]);
      expect(other?.values.language).toBe("en-US");
      await runtime.run(a.id, "close");
      expect(await read(a)).toEqual(["A", "demo=A"]);
      const report = await runtime.run(a.id, "inspect", { details: "1" });
      expect(report?.differences).toEqual([]);
      expect(report?.values.stealth?.passed).toBe(true);
      expect(report?.values.reducedMotion).toBe(true);
      expect(report?.values.cores).toBe(6);
      expect(report?.values.memory).toBe(2);
      expect(report?.values.canvas).toBe("display-p3");
      expect(report?.values.webgl).toBe("low-power");
      expect(report?.values.audio).toBe(44100);
      expect(report?.values.font).toBe("Arial");

      const pageCheck = await (
        await runtime.open(a)
      )
        .pages()[0]
        .evaluate(async () => {
          const coords = await new Promise((resolve) =>
            navigator.geolocation.getCurrentPosition(
              (pos) =>
                resolve([
                  pos.coords.latitude,
                  pos.coords.longitude,
                  pos.coords.accuracy,
                ]),
              (err) => resolve(err.message),
              { timeout: 1500 },
            ),
          );
          let swError = "";
          try {
            await navigator.serviceWorker.register("/sw.js");
          } catch (e) {
            swError = (e as DOMException).name;
          }
          const swOwn = Object.hasOwn(navigator.serviceWorker, "register");
          const swStr = navigator.serviceWorker.register.toString();
          const WebkitRTC = (
            window as unknown as {
              webkitRTCPeerConnection: typeof RTCPeerConnection;
            }
          ).webkitRTCPeerConnection;
          const rtcAliasSame = WebkitRTC === window.RTCPeerConnection;
          let offerErr = "";
          let answerErr = "";
          try {
            await new RTCPeerConnection().createOffer();
          } catch (e) {
            offerErr = (e as DOMException).name;
          }
          try {
            await new WebkitRTC().createAnswer();
          } catch (e) {
            answerErr = (e as DOMException).name;
          }
          return {
            coords,
            swError,
            swOwn,
            swStr,
            rtcAliasSame,
            offerErr,
            answerErr,
          };
        });
      expect(pageCheck).toEqual({
        coords: [48.125, 11.55, 23],
        swError: "SecurityError",
        swOwn: false,
        swStr: "function register() { [native code] }",
        rtcAliasSame: true,
        offerErr: "NotAllowedError",
        answerErr: "NotAllowedError",
      });
      await runtime.run(a.id, "close");

      for (const mode of ["deny", "prompt"] as const) {
        const updated = store.update(a.id, { ...input, geoPermission: mode });
        const ctx = await runtime.open(updated, false);
        const probe = await ctx.newPage();
        const url = `https://geo-${mode}.invalid/`;
        await probe.route("**/*", (r) =>
          r.fulfill({ contentType: "text/html", body: "ok" }),
        );
        await probe.goto(url);
        const state = await probe.evaluate(
          async () =>
            (await navigator.permissions.query({ name: "geolocation" })).state,
        );
        expect(state).toBe(mode === "deny" ? "denied" : "prompt");
        await runtime.run(a.id, "close");
      }
      expect(report?.values.screen).toEqual([390, 844]);
      expect(report?.values.userAgent).toBe("Studio QA/1.0");
      expect(report?.values.contrast).toBe(true);
      expect(report?.values.forcedColors).toBe(true);
      expect(report?.values.dark).toBe(true);
      expect(report?.values.touchPoints).toBeGreaterThan(0);
      expect(report?.values.timezone).toBe(input.timezoneId);
      expect(report?.values.viewport).toEqual([
        a.fingerprint.viewport.width,
        a.fingerprint.viewport.height,
      ]);
    } finally {
      await runtime.shutdown();
      server.stop(true);
      rmSync(dir, { recursive: true });
    }
  },
  30000,
);

import { template } from "@/devices/templates";
test.skipIf(!process.env.TEST_CHROME)(
  "五类设备首次导航、请求头、渲染默认值、重开与页面覆盖",
  async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req) =>
        new Response(
          '<!doctype html><meta name="viewport" content="width=device-width"><script>document.title=navigator.hardwareConcurrency+"-"+navigator.deviceMemory</script>' +
            req.headers.get("user-agent"),
          { headers: { "content-type": "text/html" } },
        ),
    });
    const dir = mkdtempSync(join(tmpdir(), "studio-device-"));
    const store = new Profiles(dir);
    const runtime = new Runtime(store, true);
    try {
      const observed = new Map<string, string>();
      for (const device of [
        "Windows",
        "MacBook",
        "iPhone",
        "Android",
        "Tablet",
      ] as const) {
        const preset = template(device);
        const p = store.add({
          ...preset,
          name: device,
          entry: server.url.href,
        });
        const ctx = await runtime.open(p);
        const page = ctx.pages()[0];
        await page.waitForLoadState();
        const title = await page.title();
        observed.set(p.id, title);
        const [cores, memory] = title.split("-");
        expect(cores).toBe(preset.cores);
        if (preset.memory) expect(memory).toBe(preset.memory);
        else expect(p.page.memory).toBe("");
        const ua = await page.evaluate(() => navigator.userAgent);
        expect(await page.locator("body").innerText()).toBe(ua);
        expect(runtime.nativeAgents[p.id]).toBe(ua);
        const major = ctx.browser()!.version().split(".")[0];
        if (device === "iPhone" || device === "Tablet") {
          expect(ua).toContain("CriOS/" + major + ".");
        } else {
          expect(ua).toContain("Chrome/" + major + ".");
        }
        const result = await runtime.run(p.id, "inspect", { details: "1" });
        expect(result?.differences).toEqual([]);
        expect(result?.renderedFonts?.length).toBeGreaterThan(0);
        expect(
          await page.evaluate(async () => {
            const audio = new AudioContext({ sampleRate: 32000 });
            const values = [
              audio.sampleRate,
              document
                .createElement("canvas")
                .getContext("2d", { colorSpace: "srgb" })
                ?.getContextAttributes().colorSpace,
            ];
            await audio.close();
            return values;
          }),
        ).toEqual([32000, "srgb"]);
        await runtime.run(p.id, "close");
      }
      const reloaded = new Profiles(dir);
      for (const p of reloaded.rows.values()) {
        const ctx = await runtime.open(p);
        await ctx.pages()[0].waitForLoadState();
        expect(await ctx.pages()[0].title()).toBe(observed.get(p.id)!);
        await runtime.run(p.id, "close");
        expect(runtime.nativeAgents[p.id]).toBeUndefined();
      }
    } finally {
      await runtime.shutdown();
      server.stop(true);
      rmSync(dir, { recursive: true });
    }
  },
  45000,
);

test.skipIf(!process.env.TEST_CHROME)(
  "iPhone 16 布局使用跟随内核版本的 CriOS 移动 UA，保存重开后请求头与页面一致",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ua-ip16-"));
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) => new Response(req.headers.get("user-agent")),
    });
    const store = new Profiles(root);
    const target = template("iPhone", "ip16");
    const profile = store.add({
      ...target,
      entry: server.url.href,
      name: "Mobile compatibility",
    });
    const runtime = new Runtime(store, true);
    try {
      for (const row of [profile, new Profiles(root).rows.get(profile.id)!]) {
        expect(row.uaMode).toBe("native");
        expect(row.fingerprint.userAgent).toBeUndefined();
        const ctx = await runtime.open(row);
        const page = ctx.pages()[0];
        const ua = await page.evaluate(() => navigator.userAgent);
        const platform = await page.evaluate(() => String(navigator.platform));
        expect(platform).toBe("iPhone");
        expect(ua).toContain("iPhone; CPU iPhone OS 18_5 like Mac OS X");
        expect(ua).toContain(
          "CriOS/" + ctx.browser()!.version().split(".")[0] + ".0.0.0",
        );
        expect(ua).not.toMatch(/Version\/|Macintosh/);
        expect(page.viewportSize()).toEqual({ width: 393, height: 852 });
        expect(runtime.nativeAgents[row.id]).toBe(ua);
        expect(await page.locator("body").innerText()).toBe(ua);
        await runtime.run(row.id, "close");
      }
    } finally {
      await runtime.shutdown();
      server.stop(true);
      rmSync(root, { recursive: true });
    }
  },
  30000,
);
