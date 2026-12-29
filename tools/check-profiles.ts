import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Runtime } from "@/core/runtime";
import { Profiles } from "@/core/profiles";
import { template } from "@/devices/templates";
const audioChecks: Record<string, number[]> = {};
const root = mkdtempSync(join(tmpdir(), "gru-compat-")),
  r = new Runtime(new Profiles(root), process.env.TEST_VISIBLE !== "1");
try {
  for (const engine of ["cloakbrowser", "fingerprint-chromium"]) {
    symlinkSync(
      resolve(process.env.TEST_ENGINE_ROOT || ".data/engines", engine),
      join(r.engines.root, engine),
      "dir",
    );
    for (const device of ["Windows", "MacBook", "Android", "iPhone"] as const) {
      const overrides =
        device === "Windows"
          ? {
              cores: "6",
              memory: "2",
              locale: "de-DE",
              timezoneId: "Europe/Berlin",
              colorScheme: "dark",
              contrast: "more",
              reduce: "1",
              forcedColors: "active",
              dpr: "1.25",
              audio: "96000",
              canvas: "display-p3",
              webgl: "low-power",
              font: "Arial",
              touch: "1",
              width: "900",
              height: "620",
              screenWidth: "1300",
              screenHeight: "800",
            }
          : device === "iPhone"
            ? { memory: "0.5", audio: "44100", webgl: "high-performance" }
            : {};
      const p = r.store.add({
        ...template(device),
        engine,
        device,
        name: device,
        ...overrides,
        geoPermission: "allow",
        coordinates: "48.125,11.55",
        accuracy: "23",
      });
      try {
        const report = (await r.run(p.id, "inspect", {
          label: "QA",
          details: "1",
        }))!;
        const ctx = r.active.get(p.id)!;
        const page = await ctx.newPage();
        const build = r.engines
          .list()
          .entries.find((e) => e.id === engine)?.installedVersion;
        const rates = await page.evaluate(async () => {
          const rates: number[] = [];
          for (const sampleRate of [44100, 48000, 96000]) {
            const a = new AudioContext({ sampleRate });
            rates.push(a.sampleRate);
            await a.close();
          }
          return rates;
        });
        const key = [r.engines.list().platform, engine, build].join("/");
        if (key in audioChecks && String(audioChecks[key]) !== String(rates))
          throw Error("Inconsistent sample rates");
        audioChecks[key] = rates;
        const origin = "https://location.invalid";
        await page.route(origin + "/", (route) =>
          route.fulfill({
            contentType: "text/html",
            body: "<title>QA</title>",
          }),
        );
        await page.goto(origin + "/");
        const coords = await page.evaluate(
          () =>
            new Promise((resolve) =>
              navigator.geolocation.getCurrentPosition(
                ({ coords: c }) =>
                  resolve([c.latitude, c.longitude, c.accuracy]),
                () => resolve(null),
                { timeout: 2000 },
              ),
            ),
        );
        if (String(coords) !== "48.125,11.55,23" || report.differences.length)
          process.exitCode = 1;
        console.log(
          JSON.stringify({
            engine,
            device,
            build,
            rates,
            differences: report.differences,
            rendered: report.renderedFonts,
            fallback: report.fontFallback,
            coords,
          }),
        );
      } finally {
        await r.run(p.id, "close");
      }
    }
  }
} finally {
  await r.shutdown();
  rmSync(root, { recursive: true, force: true });
}

if (process.argv.includes("--record"))
  await Bun.write(
    join(import.meta.dir, "../src/engines/adapters/audio-checks.json"),
    JSON.stringify(
      {
        ...(await Bun.file(
          join(import.meta.dir, "../src/engines/adapters/audio-checks.json"),
        ).json()),
        ...audioChecks,
      },
      null,
      2,
    ) + "\n",
  );
