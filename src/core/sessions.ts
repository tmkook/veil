import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { effectiveSettings } from "@/engines/adapters";
import { nativeOptions, STEALTH_IGNORE_DEFAULT_ARGS } from "@/devices/native";
import type { Engines } from "@/engines/manager";
import type { BrowserContext, Page } from "playwright-core";
import { applyPageDefaults } from "@/devices/page-defaults";
import type { Profiles, Profile } from "./profiles";
import type { LaunchOptions } from "@/automation/api";
import type { Lease } from "@/automation/runner";
function syncGeoPreference(dir: string, mode: "prompt" | "allow" | "deny") {
  const prefDir = join(dir, "Default");
  const prefPath = join(prefDir, "Preferences");
  if (mode !== "deny" && !existsSync(prefPath)) return;
  mkdirSync(prefDir, { recursive: true });
  let prefs: Record<string, any> = {};
  try {
    prefs = JSON.parse(readFileSync(prefPath, "utf8"));
  } catch {}
  prefs.profile ??= {};
  prefs.profile.default_content_setting_values ??= {};
  if (mode === "deny") {
    prefs.profile.default_content_setting_values.geolocation = 2;
  } else {
    delete prefs.profile.default_content_setting_values.geolocation;
  }
  const tmp = prefPath + ".tmp-" + crypto.randomUUID();
  writeFileSync(tmp, JSON.stringify(prefs), { mode: 0o600 });
  renameSync(tmp, prefPath);
}

export class Sessions {
  private modes = new WeakMap<BrowserContext, boolean>();
  readonly warming = new Set<string>();
  readonly nativeAgents = new Map<string, string>();
  readonly active = new Map<string, BrowserContext>();
  private closing = false;
  constructor(
    private store: Profiles,
    private engines: Engines,
    private headless: boolean,
  ) {}
  isHeadedOpen(id: string) {
    const ctx = this.active.get(id);
    return Boolean(ctx && !this.modes.get(ctx));
  }
  async open(p: Profile, startup = true) {
    const current = this.active.get(p.id);
    if (current) {
      this.store.touch(p.id);
      return current;
    }
    return this.start(p, startup, this.headless);
  }
  private async start(p: Profile, startup: boolean, headless: boolean) {
    if (this.closing) throw Error("shutdown");
    this.warming.add(p.id);
    try {
      return await this.createSession(p, startup, headless);
    } finally {
      this.warming.delete(p.id);
    }
  }
  private async createSession(p: Profile, startup: boolean, headless: boolean) {
    const engine = this.engines.resolve(p.engine);
    if (p.fingerprint.isMobile && engine.kind === "firefox")
      throw Error("engine-incompatible");
    const dir =
      this.store.session(p.id) +
      (p.engine === "chrome" ? "" : ".sessions/" + p.engine);
    const caps = this.engines.capabilitiesFor(p.engine);
    const version = this.engines.versionFor(p.engine);
    const { context, page, geoPermission } = effectiveSettings(
      p,
      caps?.fixedAudio ?? null,
      version,
    );
    const {
      args,
      page: defaults,
      persona,
    } = nativeOptions({
      ...p,
      fingerprint: { ...p.fingerprint, ...context },
      page,
    });
    if (engine.kind === "chromium") {
      syncGeoPreference(dir, geoPermission);
    }
    const ctx = await engine.driver.launchPersistentContext(dir, {
      ...engine.launch,
      ...(engine.kind === "chromium"
        ? { ignoreDefaultArgs: STEALTH_IGNORE_DEFAULT_ARGS }
        : {}),
      ...(p.engine === "moltskin-browser"
        ? { env: { ...process.env, TZ: p.fingerprint.timezoneId } }
        : {}),
      headless,
      ...context,
      proxy: p.proxy ? { server: p.proxy } : undefined,
      args,
    });
    try {
      if (this.closing) throw Error("shutdown");
      this.store.touch(p.id);
      if (p.blockImages)
        await ctx.route("**/*", (route) =>
          route.request().resourceType() === "image"
            ? route.abort("blockedbyclient")
            : route.continue(),
        );
      const initPayload = { defaults, persona };
      await ctx.addInitScript(applyPageDefaults, initPayload);
      for (const page of ctx.pages()) {
        if (page.url() === "about:blank")
          await page.evaluate(applyPageDefaults, initPayload);
      }
    } catch (error) {
      await ctx.close();
      throw error;
    }
    this.modes.set(ctx, headless);
    if (!p.fingerprint.userAgent && ctx.pages()[0]) {
      const agent = await ctx
        .pages()[0]
        .evaluate(() => navigator.userAgent)
        .catch(() => "");
      if (agent) this.nativeAgents.set(p.id, agent);
    }
    this.active.set(p.id, ctx);
    ctx.on("close", () => {
      this.nativeAgents.delete(p.id);
      this.active.delete(p.id);
    });
    const tabs: Page[] = [];

    if (!startup) return ctx;
    for (let i = 0; i < p.entries.length; i++)
      tabs.push(
        (i === 0 ? ctx.pages()[0] : undefined) ?? (await ctx.newPage()),
      );
    const results = await Promise.allSettled(
      tabs.map((page, i) => page.goto(p.entries[i], { waitUntil: "commit" })),
    );
    const failures = results.flatMap((r, i) =>
      r.status === "rejected" ? [i + 1] : [],
    );
    if (failures.length) throw Error("load-" + failures.join(", "));
    return ctx;
  }

  async acquire(
    p: Profile,
    options: LaunchOptions,
    timeout: number,
  ): Promise<Lease> {
    const id = p.id;
    const existing = this.active.get(id);
    const headless = this.headless || options.headless === true;
    if (existing && headless && !this.modes.get(existing))
      throw Error("script-headless-active");
    const owned = !existing;
    if (existing) this.store.touch(id);
    const ctx = owned ? await this.start(p, false, headless) : existing;
    const close = options.closeAfter === true;
    try {
      const blank = owned ? ctx.pages()[0] : undefined;
      const page = blank?.url() === "about:blank" ? blank : await ctx.newPage();
      page.setDefaultTimeout(timeout);

      return {
        page,
        release: async (failed) => {
          if (
            owned &&
            (headless ||
              ((failed || close) && ctx.pages().every((tab) => tab === page)))
          )
            await ctx.close().catch(() => {});
          else if (close || failed || headless)
            await page.close().catch(() => {});
        },
      };
    } catch (e) {
      if (owned) await ctx.close().catch(() => {});
      throw e;
    }
  }
  async closeAll() {
    const active = [...this.active.values()];
    await Promise.allSettled(active.map((ctx) => ctx.close()));
    return active.length;
  }
  async shutdown() {
    this.closing = true;
    await this.closeAll();
  }
}
