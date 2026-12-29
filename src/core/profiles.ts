import { isLegacyAgent } from "@/devices/legacy-ua";
import { freshSeed, minSeed, maxSeed } from "@/devices/seed";
import { template, type Device } from "@/devices/templates";

import { pageSettings } from "@/devices/fields";
import {
  renameSync,
  rmSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  options,
  parseWebrtcPolicy,
  type WebrtcPolicy,
} from "@/devices/fingerprint";

import { proxyServer, parseStartUrls } from "@/shared/addresses";
export { proxyServer } from "@/shared/addresses";
function profile(input: Record<string, string>, seed: number) {
  if (input.modelId)
    input = {
      ...template(input.device as Device, input.modelId),
      ...input,
    };
  if (input.uaMode === "preset") input = { ...input, userAgent: "" };
  const name = input.name?.trim();
  if (!name || name.length > 64) throw Error("名称长度应为 1 到 64 字");
  const note = (input.note || "").trim().slice(0, 160);
  const entries = parseStartUrls(input.entry);
  if (input.pwa) throw Error("pwa-retired");
  const tag = (input.tag || "").trim();
  if (tag.length > 64) throw Error("tag-invalid");
  return {
    id: crypto.randomUUID() as string,
    name,
    note,
    seed,
    engine: input.engine || "chrome",
    device: input.device,
    modelId: input.modelId || "",
    tag,
    blockImages: input.blockImages === "1",
    entry: entries[0] || "about:blank",
    entries,
    lastUsedAt: null as string | null,
    proxy: proxyServer(input.proxy),
    webrtc: parseWebrtcPolicy(input.webrtc) as WebrtcPolicy,
    uaMode: input.userAgent?.trim() ? ("custom" as const) : ("native" as const),
    fingerprint: options(input),
    page: pageSettings(input),
  };
}
export type Profile = ReturnType<typeof profile>;
export class Profiles {
  rows = new Map<string, Profile>();
  revision = 0;
  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    for (const file of readdirSync(root)) {
      if (!/^[0-9a-f-]{36}\.json$/.test(file)) continue;
      const p: Profile = JSON.parse(readFileSync(join(root, file), "utf8"));
      if (!/^[0-9a-f-]{36}$/.test(p.id) || p.id + ".json" !== file)
        throw Error("配置文件 ID 不一致");
      const agent = p.fingerprint.userAgent;
      const mode = p.uaMode as string | undefined;
      if (
        mode === "preset" ||
        (!mode && agent && isLegacyAgent(p.device as Device, p.modelId, agent))
      )
        delete p.fingerprint.userAgent;
      p.uaMode = p.fingerprint.userAgent ? "custom" : "native";
      p.engine ??= "chrome";
      p.lastUsedAt ??= null;
      p.note ??= "";
      const legacy = p as Profile & { group?: string };
      p.tag ??= legacy.group ?? "";
      delete legacy.group;
      p.blockImages ??= false;
      p.webrtc ??= "proxy-only";
      p.entries ??= p.entry === "about:blank" ? [] : [p.entry];
      this.rows.set(p.id, p);
    }
    const used = new Set(
      [...this.rows.values()].map((p) => p.seed).filter(Boolean),
    );
    const seen = new Set<number>();
    for (const p of this.rows.values()) {
      if (
        Number.isInteger(p.seed) &&
        p.seed >= minSeed &&
        p.seed <= maxSeed &&
        !seen.has(p.seed)
      ) {
        seen.add(p.seed);
        continue;
      }
      p.seed = freshSeed(used);
      used.add(p.seed);
      this.persist(p);
    }
  }
  touch(id: string) {
    const p = this.rows.get(id)!;
    const next = { ...p, lastUsedAt: new Date().toISOString() };
    this.persist(next);
    p.lastUsedAt = next.lastUsedAt;
  }
  private persist(p: Profile) {
    const path = this.session(p.id) + ".json";
    writeFileSync(path + ".tmp", JSON.stringify(p, null, 2), { mode: 0o600 });
    renameSync(path + ".tmp", path);
  }
  private seed(input: string | undefined, id?: string) {
    const used = new Set(
      [...this.rows.values()].filter((p) => p.id !== id).map((p) => p.seed),
    );
    if (!input) return (id && this.rows.get(id)?.seed) || freshSeed(used);
    const n = Number(input);
    if (!Number.isInteger(n) || n < minSeed || n > maxSeed)
      throw Error("seed-invalid");
    if (used.has(n)) throw Error("seed-used");
    return n;
  }
  add(input: Record<string, string>) {
    const p = profile(input, this.seed(input.seed));
    writeFileSync(join(this.root, p.id + ".json"), JSON.stringify(p, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
    this.rows.set(p.id, p);
    this.revision++;
    return p;
  }
  update(id: string, input: Record<string, string>) {
    const p = {
      ...profile(input, this.seed(input.seed, id)),
      id,
      lastUsedAt: this.rows.get(id)!.lastUsedAt,
    };
    return this.replace(p);
  }
  updateLabels(id: string, name?: string, tag?: string) {
    const p = this.rows.get(id);
    if (!p) throw Error("profile-missing");
    return this.replace({ ...p, name: name ?? p.name, tag: tag ?? p.tag });
  }
  private replace(p: Profile) {
    this.persist(p);
    this.rows.set(p.id, p);
    this.revision++;
    return p;
  }
  remove(id: string) {
    const path = this.session(id);
    rmSync(path, { recursive: true, force: true });
    rmSync(path + ".sessions", { recursive: true, force: true });
    rmSync(path + ".json");
    this.rows.delete(id);
    this.revision++;
  }
  session(id: string) {
    if (!this.rows.has(id)) throw Error("未知窗口");
    return join(this.root, id);
  }
}
