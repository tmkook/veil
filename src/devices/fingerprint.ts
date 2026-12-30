import { catalog } from "./catalog";
import { template, type Device } from "./templates";

export const presets = catalog;
export const webrtcPolicies = [
  "proxy-only",
  "public-only",
  "disabled",
  "default",
] as const;
export type WebrtcPolicy = (typeof webrtcPolicies)[number];

export function parseWebrtcPolicy(value?: string): WebrtcPolicy {
  if (!value) return "proxy-only";
  if (!webrtcPolicies.includes(value as WebrtcPolicy))
    throw Error("WebRTC 策略无效");
  return value as WebrtcPolicy;
}

export const geoPermissions = ["prompt", "allow", "deny"] as const;
export type GeoPermission = (typeof geoPermissions)[number];

export function parseCoordinates(value?: string) {
  const text = value?.trim() || "";
  if (!text) return null;
  const parts = text.split(/\s*[,，]\s*/);
  if (parts.length !== 2 || !parts[0] || !parts[1])
    throw Error("coordinates-format");
  const latitude = Number(parts[0]);
  const longitude = Number(parts[1]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
    throw Error("coordinates-format");
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180)
    throw Error("coordinates-range");
  return { latitude, longitude };
}

export function options(input: Record<string, string>) {
  if (!Object.hasOwn(presets, input.device)) throw Error("请选择设备");
  const device = input.device as Device;
  const d = template(device, input.modelId);
  const { locale, timezoneId, colorScheme } = input;
  if (!locale || !timezoneId) throw Error("请填写语言和时区");
  if (typeof Intl !== "undefined") new Intl.DateTimeFormat(locale, { timeZone: timezoneId });
  if (colorScheme !== "dark" && colorScheme !== "light")
    throw Error("主题无效");
  function number(value: string, fallback: number, min: number, max: number) {
    const n = value ? Number(value) : fallback;
    if (!Number.isFinite(n) || n < min || n > max)
      throw Error("屏幕参数超出范围");
    return n;
  }
  const viewport = {
    width: number(input.width, Number(d.width), 240, 7680),
    height: number(input.height, Number(d.height), 240, 7680),
  };
  if (!Number.isInteger(viewport.width) || !Number.isInteger(viewport.height))
    throw Error("宽高必须是整数");
  const screen = {
    width: number(
      input.screenWidth,
      Math.max(viewport.width, Number(d.screenWidth)),
      viewport.width,
      7680,
    ),
    height: number(
      input.screenHeight,
      Math.max(viewport.height, Number(d.screenHeight)),
      viewport.height,
      7680,
    ),
  };
  if (!Number.isInteger(screen.width) || !Number.isInteger(screen.height))
    throw Error("屏幕尺寸必须是整数");
  function choice<T extends string>(
    value: string | undefined,
    choices: readonly T[],
    fallback: T,
  ): T {
    if (!value) return fallback;
    if (!choices.includes(value as T)) throw Error("配置选项无效");
    return value as T;
  }
  const userAgent = input.userAgent?.trim();
  if (userAgent && !/^[ -~]{1,512}$/.test(userAgent)) throw Error("UA 无效");
  const legacyPair =
    input.latitude?.trim() || input.longitude?.trim()
      ? `${input.latitude?.trim() || ""},${input.longitude?.trim() || ""}`
      : "";
  const coords = parseCoordinates(input.coordinates?.trim() || legacyPair);
  if (!coords && input.accuracy?.trim()) throw Error("请填写经纬度");
  const geoPermission = choice(
    input.geoPermission,
    geoPermissions,
    coords ? "allow" : "prompt",
  );
  parseWebrtcPolicy(input.webrtc);
  return {
    viewport,
    screen,
    ...(userAgent ? { userAgent } : {}),
    geoPermission,
    ...(coords
      ? {
          geolocation: {
            ...coords,
            accuracy: number(input.accuracy, 0, 0, 100000),
          },
        }
      : {}),
    contrast: choice(
      input.contrast,
      ["no-preference", "more"] as const,
      "no-preference",
    ),
    forcedColors: choice(
      input.forcedColors,
      ["none", "active"] as const,
      "none",
    ),
    serviceWorkers: choice(
      input.serviceWorkers,
      ["allow", "block"] as const,
      "allow",
    ),
    deviceScaleFactor: number(input.dpr, Number(d.dpr), 0.5, 5),
    isMobile:
      choice(input.mobile, ["0", "1"] as const, d.mobile as "0" | "1") === "1",
    hasTouch:
      choice(input.touch, ["0", "1"] as const, d.touch as "0" | "1") === "1",
    locale,
    timezoneId,
    colorScheme: colorScheme as "light" | "dark",
    reducedMotion: input.reduce
      ? ("reduce" as const)
      : ("no-preference" as const),
  };
}
