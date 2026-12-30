import { template, type Device } from "@/devices/templates";

import { pageSettings } from "@/devices/fields";
import {
  options,
  parseWebrtcPolicy,
  type WebrtcPolicy,
} from "@/devices/fingerprint";

import { proxyServer, parseStartUrls } from "@/shared/addresses";
export { proxyServer } from "@/shared/addresses";
export function profile(input: Record<string, string>, seed: number, id: string) {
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
    id,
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
