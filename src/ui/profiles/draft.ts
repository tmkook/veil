import type { Snapshot } from "@/shared/contracts";
import type { Draft } from "../types";
import { template, type Device } from "@/devices/templates";
import { nativeFields } from "@/devices/fields";
type Profile = Snapshot["profiles"][number];

export function profileDraft(p: Profile | undefined, preferred: string): Draft {
  const f = p?.fingerprint;
  const defaults = template((p?.device || "Windows") as Device);
  return {
    ...defaults,
    seed: String(p?.seed ?? ""),
    name: p?.name || "",
    note: p?.note || "",
    engine: p?.engine || preferred,
    tag: p?.tag || "",
    blockImages: p?.blockImages ? "1" : "",
    entry: p?.entries.join("\n") || "",
    proxy: p?.proxy || "",
    webrtc: p?.webrtc || "proxy-only",
    ...(f
      ? {
          modelId: p?.modelId || "",
          width: String(f.viewport.width),
          height: String(f.viewport.height),
          screenWidth: String(f.screen?.width ?? f.viewport.width),
          screenHeight: String(f.screen?.height ?? f.viewport.height),
          dpr: String(f.deviceScaleFactor),
          mobile: f.isMobile ? "1" : "0",
          touch: f.hasTouch ? "1" : "0",
          locale: f.locale,
          timezoneId: f.timezoneId,
          colorScheme: f.colorScheme,
          reduce: f.reducedMotion === "reduce" ? "1" : "",
          contrast: f.contrast ?? "no-preference",
          forcedColors: f.forcedColors ?? "none",
          serviceWorkers: f.serviceWorkers ?? "allow",
          geoPermission:
            f.geoPermission ?? (f.geolocation ? "allow" : "prompt"),
          coordinates: f.geolocation
            ? `${f.geolocation.latitude},${f.geolocation.longitude}`
            : "",
          accuracy: String(f.geolocation?.accuracy ?? ""),
          ...(p?.page ?? nativeFields),
          userAgent: f.userAgent || "",
        }
      : {}),
  };
}
