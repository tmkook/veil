import { nativeFields } from "./fields";
import {
  categoryFor,
  categoryOf,
  modelFor,
  type Display,
  type Device,
} from "./catalog";
export type { Device } from "./catalog";
export function displayFields([width, height, sw, sh, scale]: Display) {
  return {
    width: String(width),
    height: String(height),
    screenWidth: String(sw),
    screenHeight: String(sh),
    dpr: String(scale),
  };
}
export function devicePreset(device: Device, modelId?: string) {
  const model = modelFor(device, modelId);
  const mobile = categoryOf(device) === "Mobile";
  return {
    device,
    ...displayFields(model.display),
    mobile: mobile ? "1" : "0",
    touch: model.touch ? "1" : "0",
    modelId: model.id,
    ...nativeFields,
    cores: String(model.cpu),
  };
}

export function template(device: Device, modelId?: string) {
  return {
    ...devicePreset(device, modelId),
    userAgent: "",
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    colorScheme: "light",
    reduce: "",
    contrast: "no-preference",
    forcedColors: "none",
    serviceWorkers: "allow",
    webrtc: "proxy-only",
    geoPermission: "prompt",
    coordinates: "",
    accuracy: "",
  };
}
export function randomDevicePreset(
  device: Device,
  current: Record<string, string>,
) {
  const choices = categoryFor(device).models.filter(
    (m) =>
      !m.example &&
      m.id !== current.modelId &&
      m.display[0] !== Number(current.width),
  );
  const model = choices[Math.floor(Math.random() * choices.length)];
  return devicePreset(model.device, model.id);
}
