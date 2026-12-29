import { categoryOf, type Device } from "@/devices/catalog";
import type { Profile } from "@/core/profiles";
import { deviceAgent } from "@/devices/user-agent";
import measurements from "./audio-checks.json";
interface LaunchPlan {
  args: string[];
  seed: number;
  device: Profile["device"];
  languages: string[];
  f: Profile["fingerprint"];
  page: Profile["page"];
  acceptLang: string;
  touchPoints: number;
  screen: { width: number; height: number };
}
export interface EngineAdapter {
  readonly family: string;
  apply(plan: LaunchPlan): void;
}
function applyFingerprintBase(plan: LaunchPlan) {
  const { args, seed, device, page } = plan;
  args.push("--fingerprint=" + seed);
  if (device === "Windows" || device === "MacBook") {
    args.push(
      "--fingerprint-platform=" + (device === "Windows" ? "windows" : "macos"),
    );
  }
  if (page.cores) {
    args.push("--fingerprint-hardware-concurrency=" + page.cores);
    page.cores = "";
  }
}
const moltskin: EngineAdapter = {
  family: "Moltskin Browser",
  apply({ args, seed, device, languages, page, f, screen }) {
    args.push(
      "--moltskin-hide-webdriver",
      "--moltskin-cdp-stealth",
      "--moltskin-runtime-enable-stealth",
      "--moltskin-canvas-noise=" + seed,
      "--moltskin-client-rects-noise=" + seed,
      "--moltskin-audio-noise=" + seed,
      "--moltskin-hardware-seed=" + seed,
      "--moltskin-locale=" + languages[0],
      `--moltskin-screen-metrics=${screen.width}x${screen.height}x24@${f.deviceScaleFactor}`,
    );
    if (device === "Windows") {
      args.push("--moltskin-platform=windows:10.0.0:x86_64");
    } else if (device === "MacBook") {
      args.push("--moltskin-platform=macos:15.0.0:arm64");
    }
    if (page.cores) {
      args.push("--moltskin-hardware-concurrency=" + page.cores);
      page.cores = "";
    }
    if (page.memory && Number(page.memory) >= 1) {
      args.push("--moltskin-device-memory=" + page.memory);
      page.memory = "";
    }
  },
};
const cloak: EngineAdapter = {
  family: "CloakBrowser",
  apply(plan) {
    applyFingerprintBase(plan);
    const { args, page, f, acceptLang, touchPoints, screen } = plan;
    args.push(
      "--fingerprint-timezone=" + f.timezoneId,
      "--fingerprint-locale=" + acceptLang,
      "--fingerprint-screen-width=" + screen.width,
      "--fingerprint-screen-height=" + screen.height,
      "--fingerprint-display-dpr=" + f.deviceScaleFactor,
      "--fingerprint-max-touch-points=" + touchPoints,
    );
    if (page.memory && Number(page.memory) >= 1) {
      args.push("--fingerprint-device-memory=" + page.memory);
      page.memory = "";
    }
  },
};
const fingerprint: EngineAdapter = {
  family: "Fingerprint Chromium",
  apply(plan) {
    applyFingerprintBase(plan);
    const { args, f, acceptLang, screen } = plan;
    args.push(
      "--timezone=" + f.timezoneId,
      "--accept-lang=" + acceptLang,
      "--fingerprint-screen-width=" + screen.width,
      "--fingerprint-screen-height=" + screen.height,
      "--fingerprint-device-scale-factor=" + f.deviceScaleFactor,
    );
  },
};
const registry = new Map<string, EngineAdapter>([
  ["moltskin-browser", moltskin],
  ["cloakbrowser", cloak],
  ["fingerprint-chromium", fingerprint],
]);
export function adapterFor(engine: string) {
  return registry.get(engine);
}
// Observations from tools/check-profiles.ts are scoped to the tested platform and build.
export function capabilities(platform: string, id: string, version: string) {
  const key = [platform, id, version].join("/");
  const audio = (measurements as Record<string, number[]>)[key];
  return {
    family: adapterFor(id)?.family ?? id,
    fixedAudio: audio && new Set(audio).size === 1 ? audio[0] : null,
    audioChecked: !!audio,
  };
}
export function effectiveSettings(
  p: Profile,
  fixedAudio: number | null,
  engineVersion?: string,
) {
  const page = { ...p.page };
  if (fixedAudio) page.audio = "";
  const autoAgent =
    !p.fingerprint.userAgent &&
    p.device &&
    (categoryOf(p.device as Device) === "Mobile" || !adapterFor(p.engine))
      ? deviceAgent(p.device as Device, p.modelId, engineVersion)
      : "";
  const userAgent = p.fingerprint.userAgent || autoAgent;
  const {
    geoPermission = p.fingerprint.geolocation ? "allow" : "prompt",
    ...restFingerprint
  } = p.fingerprint;
  const context = {
    ...restFingerprint,
    ...(userAgent ? { userAgent } : {}),
    ...(geoPermission === "allow" ? { permissions: ["geolocation"] } : {}),
    serviceWorkers: p.blockImages
      ? ("block" as const)
      : p.fingerprint.serviceWorkers,
  };
  return { page, context, geoPermission };
}
