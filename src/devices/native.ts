import { adapterFor } from "@/engines/adapters";
import type { Profile } from "@/core/profiles";
function buildLanguageList(locale: string): string[] {
  let canonical = locale.trim();
  try {
    canonical = Intl.getCanonicalLocales(canonical)[0] || canonical;
  } catch {}
  const base = canonical.split("-")[0];
  return base && base !== canonical ? [canonical, base] : [canonical];
}

export function nativeOptions(p: Profile) {
  const adapter = adapterFor(p.engine);
  const isChromium =
    !!adapter || p.engine === "chrome" || p.engine.startsWith("chromium-");
  const page = { ...p.page };
  const f = p.fingerprint;
  const args: string[] = [];
  const languages = buildLanguageList(f.locale);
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

  if (!adapter) return { args };

  const acceptLang = languages.join(",");
  args.push("--lang=" + languages[0]);
  if (f.userAgent) args.push("--user-agent=" + f.userAgent);

  adapter.apply({
    args,
    seed: p.seed,
    device: p.device,
    languages,
    page,
    f,
    acceptLang,
    touchPoints: f.hasTouch ? (f.isMobile ? 5 : 10) : 0,
    screen: f.screen ?? f.viewport,
  });
  return { args };
}
