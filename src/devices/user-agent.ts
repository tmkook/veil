import { androidVersions, iosVersions } from "./legacy-ua";
import { modelFor, type Device } from "./catalog";

const mac = "Macintosh; Intel Mac OS X 10_15_7";
const windows = "Windows NT 10.0; Win64; x64";
const blink = "AppleWebKit/537.36 (KHTML, like Gecko)";
const iosWebkit = "AppleWebKit/605.1.15 (KHTML, like Gecko)";

const tabletTokens: Record<string, string> = {
  "mi-pad6": "Android 14; Xiaomi Pad 6",
  "mi-pad7": "Android 15; Xiaomi Pad 7",
  "mi-pad7pro": "Android 15; Xiaomi Pad 7 Pro",
  matepad115s: "Android 12; MatePad 11.5 S",
  matepadpro122: "Android 12; MatePad Pro 12.2",
};

function chromium(version: string, platform: string, mobile = false) {
  return `Mozilla/5.0 (${platform}) ${blink} Chrome/${version}.0.0.0${mobile ? " Mobile" : ""} Safari/537.36`;
}

export function deviceAgent(
  device: Device,
  modelId?: string,
  version?: string,
) {
  const major = version?.match(/^\d+/)?.[0];
  if (!major) return "";
  if (device === "Windows") return chromium(major, windows);
  if (device === "MacBook") return chromium(major, mac);

  const id = modelId || modelFor(device).id;
  if (device === "iPhone") {
    const ios = (iosVersions[id] || "18.5").replace(".", "_");
    return `Mozilla/5.0 (iPhone; CPU iPhone OS ${ios} like Mac OS X) ${iosWebkit} CriOS/${major}.0.0.0 Mobile/15E148 Safari/604.1`;
  }
  if (device === "Tablet") {
    if (id.startsWith("ipad-")) {
      return `Mozilla/5.0 (iPad; CPU OS 27_0 like Mac OS X) ${iosWebkit} CriOS/${major}.0.0.0 Mobile/15E148 Safari/604.1`;
    }
    return chromium(
      major,
      `Linux; ${tabletTokens[id] || "Android 15; Tablet"}`,
    );
  }
  return chromium(
    major,
    `Linux; ${androidVersions[id] || "Android 15; K"}`,
    true,
  );
}
