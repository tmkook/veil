import { capabilities } from "./adapters";
import {
  compareVersions,
  defaultVendors,
  platformKey,
  type PackageFormat,
  type PlatformKey,
  type VendorBuild,
} from "./catalog";
import { readAccelerator } from "@/core/downloads";
import { githubDownloadUrl } from "@/shared/downloads";
import { installVendor } from "./installer";
import { assertSafeDownloadUrl } from "./download";
import { fetchRemoteCatalog, type RemoteEngineSpec } from "./manifest";

import * as playwright from "playwright-core";
import {
  accessSync,
  constants,
  statSync,
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  renameSync,
  rmSync,
  mkdirSync,
  mkdtempSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
type ProfileIndex = {
  readonly root: string;
  readonly rows: ReadonlyMap<string, { engine: string }>;
};

// Retain launch paths only for existing windows bound to retired engines.
const retiredBuilds = (["chromium", "firefox", "webkit"] as const).map(
  (kind) => {
    const driver = playwright[kind] as typeof playwright.chromium;
    const parts = driver.executablePath().split(sep);
    const pos = parts.findLastIndex(
      (x) => x.startsWith(kind + "-") && /\d+$/.test(x),
    );
    if (pos < 0) throw Error("Unknown browser layout");
    const revision = parts[pos].split("-").at(-1)!;
    return {
      id: kind + "-" + revision,
      kind,
      driver,
      file: parts.slice(pos).join(sep),
    };
  },
);

type StoredCatalog = {
  manifestUrl?: string;
  checkedAt?: string;
  remotes?: Record<string, RemoteEngineSpec>;
};

export type EngineOptions = {
  platform?: NodeJS.Platform;
  arch?: string;
  isBusy?: (engineId: string) => boolean;
  probeLaunch?: boolean;
};

function accessible(path: string, mode: number) {
  try {
    accessSync(path, mode);
    return true;
  } catch {
    return false;
  }
}
function executable(path: string) {
  const stat = statSync(path, { throwIfNoEntry: false });
  return !!stat?.isFile() && stat.size > 0 && accessible(path, constants.X_OK);
}

export class Engines {
  private trials = new Map<string, playwright.BrowserContext>();
  private starting = new Set<string>();
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly target: PlatformKey | null;
  private readonly baseVendors: VendorBuild[];
  private readonly isBusy?: (engineId: string) => boolean;
  private readonly probeLaunch: boolean;
  private manifestUrl = process.env.ENGINE_MANIFEST_URL?.trim() || "";
  private checkedAt = "";
  private remotes: Record<string, RemoteEngineSpec> = {};
  private chromeVersion: string | null = null;
  checking = false;

  readonly root: string;
  readonly config: string;
  private readonly catalogPath: string;
  private choice = "";
  job: {
    id: string;
    action: "install" | "update";
    progress: number;
    error: boolean;
    message?: string;
  } | null = null;

  constructor(
    readonly store: ProfileIndex,
    opts: EngineOptions = {},
  ) {
    this.platform = opts.platform ?? process.platform;
    this.arch = opts.arch ?? process.arch;
    this.target = platformKey(this.platform, this.arch);
    this.baseVendors = defaultVendors(this.platform, this.arch);
    this.isBusy = opts.isBusy;
    this.probeLaunch = opts.probeLaunch ?? true;
    this.root = resolve(store.root, "engines");
    this.config = join(this.root, "default.json");
    this.catalogPath = join(this.root, "remote-catalog.json");
    mkdirSync(this.root, { recursive: true });

    if (existsSync(this.config)) {
      try {
        this.choice = JSON.parse(readFileSync(this.config, "utf8"));
      } catch {}
    }
    if (existsSync(this.catalogPath)) {
      try {
        const saved = JSON.parse(
          readFileSync(this.catalogPath, "utf8"),
        ) as StoredCatalog;
        if (typeof saved.manifestUrl === "string")
          this.manifestUrl = saved.manifestUrl;
        if (typeof saved.checkedAt === "string")
          this.checkedAt = saved.checkedAt;
        if (saved.remotes && typeof saved.remotes === "object")
          this.remotes = saved.remotes;
      } catch {}
    }
  }

  private saveCatalog() {
    const tmp = this.catalogPath + "." + crypto.randomUUID();
    const payload: StoredCatalog = {
      manifestUrl: this.manifestUrl,
      checkedAt: this.checkedAt,
      remotes: this.remotes,
    };
    try {
      writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
      renameSync(tmp, this.catalogPath);
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  private installedVersionOf(id: string, fallback: string) {
    const meta = join(this.root, id, "version.json");
    if (existsSync(meta)) {
      try {
        const parsed = JSON.parse(readFileSync(meta, "utf8")) as {
          version?: string;
        };
        if (parsed.version && /^\d+(?:\.\d+){2,5}$/.test(parsed.version))
          return parsed.version;
      } catch {}
    }
    return fallback;
  }

  private effectiveVendor(base: VendorBuild): VendorBuild {
    const remote = this.remotes[base.id];
    if (!remote?.url || compareVersions(remote.version, base.version) < 0) {
      return base;
    }
    return {
      ...base,
      version: remote.version,
      url: remote.url,
      format: (remote.format || base.format) as PackageFormat,
      digest: remote.digest ?? "",
      size: remote.size ?? 0,
    };
  }

  get preferred() {
    return this.list().preferred;
  }

  async checkUpdates(manifestUrl?: string) {
    if (this.checking) return this.list();
    if (manifestUrl !== undefined) {
      const trimmed = manifestUrl.trim();
      if (trimmed) assertSafeDownloadUrl(trimmed);
      this.manifestUrl = trimmed;
    }
    this.checking = true;
    try {
      const discovered = await fetchRemoteCatalog({
        manifestUrl: this.manifestUrl || undefined,
        platform: this.platform,
        arch: this.arch,
      });
      this.remotes = { ...this.remotes, ...discovered };
      this.checkedAt = new Date().toISOString();
      this.saveCatalog();
      return this.list();
    } finally {
      this.checking = false;
    }
  }

  async trial(id: string, headless = false) {
    const item = this.list().entries.find((e) => e.id === id);
    if (!item?.ready || this.starting.has(id)) throw Error("engine-invalid");
    const current = this.trials.get(id);
    if (current) {
      await current.pages()[0]?.bringToFront();
      return;
    }
    this.starting.add(id);
    try {
      const engine = this.resolve(id);
      const ctx = await engine.driver.launchPersistentContext("", {
        ...engine.launch,
        headless,
        ignoreDefaultArgs: [
          "--enable-automation",
          "--enable-unsafe-swiftshader",
        ],
      });
      this.trials.set(id, ctx);
      ctx.on("close", () => this.trials.delete(id));
    } finally {
      this.starting.delete(id);
    }
  }

  get updateBusy() {
    return (
      this.starting.size > 0 ||
      this.trials.size > 0 ||
      this.checking ||
      !!(this.job && !this.job.error)
    );
  }

  async closeTrials() {
    await Promise.all([...this.trials.values()].map((c) => c.close()));
  }

  list() {
    const rawEntries = this.baseVendors.map((base) => {
      const installed = executable(join(this.root, base.id, base.file));
      const installedVersion = installed
        ? this.installedVersionOf(base.id, base.version)
        : "";
      const targetBuild = this.effectiveVendor(base);
      const latestVersion =
        installed && compareVersions(installedVersion, targetBuild.version) > 0
          ? installedVersion
          : targetBuild.version;
      return {
        id: base.id,
        name: base.name,
        installed,
        installedVersion,
        latestVersion,
        version: installed ? installedVersion : targetBuild.version,
        format: targetBuild.format,
        platform: base.platform,
      };
    });

    const entries = rawEntries.map((e) => {
      const running =
        this.trials.has(e.id) ||
        this.starting.has(e.id) ||
        Boolean(this.isBusy?.(e.id));
      const ready = e.installed;
      const updateAvailable =
        e.installed &&
        Boolean(e.installedVersion) &&
        compareVersions(e.latestVersion, e.installedVersion) > 0;
      return {
        ...e,
        capabilities: capabilities(e.platform, e.id, e.version),
        running,
        ready,
        updateAvailable,
        refs: [...this.store.rows.values()].filter((p) => p.engine === e.id)
          .length,
      };
    });

    const preferred =
      entries.find((e) => e.id === this.choice && e.ready)?.id ??
      entries.find((e) => e.ready)?.id ??
      this.baseVendors[0]?.id ??
      "";

    return {
      writable: [this.store.root, this.root].every((path) =>
        accessible(path, constants.W_OK | constants.X_OK),
      ),
      platform: this.target || `${this.platform}-${this.arch}`,
      manifestUrl: this.manifestUrl,
      checkedAt: this.checkedAt,
      checking: this.checking,
      preferred,
      job: this.job,
      entries,
    };
  }

  capabilitiesFor(id: string) {
    return this.list().entries.find((e) => e.id === id)?.capabilities;
  }
  versionFor(id: string) {
    const entry = this.list().entries.find((e) => e.id === id);
    if (entry) return entry.installedVersion || entry.version;
    if (id === "chrome") return this.systemChromeVersion();
    return "";
  }
  private systemChromeVersion() {
    if (this.chromeVersion !== null) return this.chromeVersion;
    let found = "";
    try {
      if (this.platform === "darwin") {
        const plist = readFileSync(
          "/Applications/Google Chrome.app/Contents/Info.plist",
          "utf8",
        );
        found =
          plist.match(
            /CFBundleShortVersionString<\/key>\s*<string>(\d+(?:\.\d+)+)</,
          )?.[1] || "";
      } else if (this.platform === "win32") {
        for (const base of [
          process.env.PROGRAMFILES,
          process.env["PROGRAMFILES(X86)"],
          process.env.LOCALAPPDATA,
        ]) {
          if (!base) continue;
          const dir = join(base, "Google", "Chrome", "Application");
          if (!existsSync(dir)) continue;
          const ver = readdirSync(dir).find((f) => /^\d+(?:\.\d+){3}$/.test(f));
          if (ver) {
            found = ver;
            break;
          }
        }
      }
    } catch {}
    this.chromeVersion = found;
    return found;
  }
  resolve(id: string) {
    if (id === "chrome")
      return {
        driver: playwright.chromium,
        kind: "chromium",
        launch: { channel: "chrome" },
      };
    const vendor = this.baseVendors.find((v) => v.id === id);
    if (vendor) {
      const executablePath = join(this.root, id, vendor.file);
      if (!executable(executablePath)) throw Error("engine-missing");
      return {
        driver: playwright.chromium,
        kind: "chromium",
        launch: { executablePath },
      };
    }
    const build = retiredBuilds.find((b) => b.id === id);
    if (!build || !existsSync(join(this.root, id, build.file)))
      throw Error("engine-missing");
    return {
      driver: build.driver,
      kind: build.kind,
      launch: { executablePath: join(this.root, id, build.file) },
    };
  }

  change(id: string, action: string) {
    const item = this.list().entries.find((e) => e.id === id);
    if (!item || (this.job && !this.job.error)) throw Error("engine-busy");

    if (action === "default" && item.ready) {
      writeFileSync(this.config + ".tmp", JSON.stringify(id));
      renameSync(this.config + ".tmp", this.config);
      this.choice = id;
      return;
    }

    if (action === "uninstall") {
      if (item.running || item.refs || id === this.preferred)
        throw Error("engine-used");
      rmSync(join(this.root, id), { recursive: true, force: true });
      return;
    }

    if (action === "install") {
      if (item.installed) throw Error("engine-invalid");
    } else if (action === "update") {
      if (!item.installed || !item.updateAvailable)
        throw Error("engine-invalid");
      if (item.running) throw Error("engine-used");
    } else {
      throw Error("engine-invalid");
    }

    const jobAction = action as "install" | "update";
    this.job = { id, action: jobAction, progress: 0, error: false };
    void this.download(id).then(
      () => {
        this.job = null;
      },
      (err) => {
        this.job = {
          id,
          action: jobAction,
          progress: 0,
          error: true,
          message: err instanceof Error ? err.message : "engine-install",
        };
      },
    );
  }

  private async download(id: string) {
    const base = this.baseVendors.find((v) => v.id === id);
    if (!base) throw Error("engine-invalid");
    const vendor = this.effectiveVendor(base);
    const tmp = mkdtempSync(join(this.root, ".install-"));
    let backup = "";
    try {
      // Only install third-party downloads when the catalog supplies a checksum.
      const url = /^[a-f0-9]{64}$/i.test(vendor.digest)
        ? githubDownloadUrl(vendor.url, readAccelerator(this.store.root))
        : vendor.url;
      const archive = await installVendor(
        this.root,
        tmp,
        { ...vendor, url },
        (n) => {
          if (this.job) this.job.progress = n;
        },
      );
      if (this.probeLaunch && this.platform === process.platform) {
        const probe = await playwright.chromium.launch({
          executablePath: join(tmp, vendor.file),
          headless: true,
        });
        await probe.close();
      } else if (!existsSync(join(tmp, vendor.file))) {
        throw Error("engine-install");
      }
      writeFileSync(
        join(tmp, "version.json"),
        JSON.stringify(
          {
            version: vendor.version,
            format: vendor.format,
            platform: vendor.platform,
            updatedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
      const dest = join(this.root, id);
      if (existsSync(dest)) {
        backup = join(this.root, `.backup-${id}-${crypto.randomUUID()}`);
        renameSync(dest, backup);
      }
      try {
        renameSync(tmp, dest);
      } catch (swapErr) {
        if (backup && existsSync(backup) && !existsSync(dest)) {
          renameSync(backup, dest);
        }
        throw swapErr;
      }
      if (backup) rmSync(backup, { recursive: true, force: true });
      rmSync(archive, { force: true });
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  }
}
