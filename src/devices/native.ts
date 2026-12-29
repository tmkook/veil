import { adapterFor } from "@/engines/adapters";
import type { Profile } from "@/core/profiles";
import type { PagePersona } from "./page-defaults";

export const STEALTH_IGNORE_DEFAULT_ARGS = [
  "--enable-automation",
  "--enable-unsafe-swiftshader",
];

export function buildLanguageList(locale: string): string[] {
  let canonical = locale.trim();
  try {
    canonical = Intl.getCanonicalLocales(canonical)[0] || canonical;
  } catch {}
  const base = canonical.split("-")[0];
  return base && base !== canonical ? [canonical, base] : [canonical];
}

export function buildPersona(p: Profile): PagePersona {
  const f = p.fingerprint;
  const languages = buildLanguageList(f.locale);
  const device = p.device;
  const platform =
    device === "Windows"
      ? "Win32"
      : device === "MacBook"
        ? "MacIntel"
        : device === "iPhone"
          ? "iPhone"
          : device === "Tablet" && p.modelId.startsWith("ipad-")
            ? "iPad"
            : "Linux armv81";
  const taskbar = f.isMobile ? 0 : device === "Windows" ? 40 : 28;
  const menuTop = !f.isMobile && device === "MacBook" ? 28 : 0;

  return {
    seed: p.seed,
    device,
    platform,
    languages,
    mobile: f.isMobile,
    touchPoints: f.hasTouch ? (f.isMobile ? 5 : 10) : 0,
    viewport: [f.viewport.width, f.viewport.height],
    screen: [(f.screen ?? f.viewport).width, (f.screen ?? f.viewport).height],
    taskbar,
    menuTop,
    webrtc: p.webrtc || "proxy-only",
    blockServiceWorkers: f.serviceWorkers === "block" || p.blockImages,
  };
}

export function nativeOptions(p: Profile) {
  const adapter = adapterFor(p.engine);
  const isChromium =
    !!adapter || p.engine === "chrome" || p.engine.startsWith("chromium-");
  const page = { ...p.page };
  const f = p.fingerprint;
  const args: string[] = [];
  const persona = buildPersona(p);
  const webrtc = p.webrtc || "proxy-only";

  if (isChromium) {
    args.push("--disable-blink-features=AutomationControlled");
    args.push(
      `--window-size=${f.viewport.width},${f.viewport.height + (f.isMobile ? 0 : 84)}`,
    );
    if (webrtc === "proxy-only" || webrtc === "disabled") {
      args.push("--webrtc-ip-handling-policy=disable_non_proxied_udp");
    } else if (webrtc === "public-only") {
      args.push("--webrtc-ip-handling-policy=default_public_interface_only");
    }
  }

  if (!adapter) return { args, page, persona };

  const acceptLang = persona.languages.join(",");
  args.push("--lang=" + persona.languages[0]);
  if (f.userAgent) args.push("--user-agent=" + f.userAgent);

  adapter.apply({
    args,
    seed: p.seed,
    device: p.device,
    languages: persona.languages,
    page,
    f,
    acceptLang,
    touchPoints: persona.touchPoints,
    screen: f.screen ?? f.viewport,
  });
  return { args, page, persona };
}
