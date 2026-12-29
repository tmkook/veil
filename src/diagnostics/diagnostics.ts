import type { BrowserContext } from "playwright-core";

export const schema = {
  type: "object",
  title: "环境自检",
  additionalProperties: false,
  properties: {
    details: { type: "boolean", title: "包含屏幕和硬件信息", default: true },
  },
};
export async function inspect(ctx: BrowserContext, details: boolean) {
  const page = await ctx.newPage();
  try {
    // Serve the self-check in a secure context without contacting a website.
    const url = "https://" + crypto.randomUUID() + ".invalid/";
    await page.route("**/*", (route) =>
      route.request().url() === url
        ? route.fulfill({
            contentType: "text/html",
            body: '<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1">',
          })
        : route.abort(),
    );
    await page.goto(url);
    const values = await page.evaluate(async (extra) => {
      const n = navigator;
      async function measurements() {
        const c2d = document.createElement("canvas");
        const canvas =
          c2d.getContext("2d")?.getContextAttributes()?.colorSpace ?? null;
        const gl = document.createElement("canvas").getContext("webgl");
        const webgl = gl?.getContextAttributes()?.powerPreference ?? null;
        const dbg = gl?.getExtension("WEBGL_debug_renderer_info");
        const gpu = dbg
          ? {
              vendor: gl?.getParameter(dbg.UNMASKED_VENDOR_WEBGL) ?? null,
              renderer: gl?.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? null,
            }
          : null;
        const font = getComputedStyle(document.documentElement)
          .fontFamily.split(",")[0]
          .replace(/["']/g, "");
        let audio: number | null = null;
        try {
          const ctx = new AudioContext();
          audio = ctx.sampleRate;
          await ctx.close();
        } catch {}

        // Stealth & anti-detection self-audit (mirrors third-party lie detectors)
        const navOwnLeaks = [
          "webdriver",
          "hardwareConcurrency",
          "deviceMemory",
          "platform",
          "vendor",
          "languages",
          "maxTouchPoints",
        ].filter((k) => Object.hasOwn(n, k));

        const nativeCodeRe = /^function [\w$ ]*\(\) \{ \[native code\] \}$/;
        const getCtxFn = HTMLCanvasElement.prototype.getContext;
        const audioFn = window.AudioContext;
        const toStrFn = Function.prototype.toString;
        const swRegFn = n.serviceWorker?.register;
        const swClean =
          !n.serviceWorker ||
          (!Object.hasOwn(n.serviceWorker, "register") &&
            !!swRegFn &&
            nativeCodeRe.test(swRegFn.toString()) &&
            !("prototype" in swRegFn));
        const rtcAliasCoherent =
          !("webkitRTCPeerConnection" in window) ||
          (window as unknown as { webkitRTCPeerConnection?: unknown })
            .webkitRTCPeerConnection === window.RTCPeerConnection;
        const nativeIntegrity =
          nativeCodeRe.test(getCtxFn.toString()) &&
          !("prototype" in getCtxFn) &&
          nativeCodeRe.test(audioFn.toString()) &&
          nativeCodeRe.test(toStrFn.toString()) &&
          !("prototype" in toStrFn) &&
          swClean &&
          rtcAliasCoherent;

        const uaDataRaw = (
          n as Navigator & {
            userAgentData?: {
              brands: Array<{ brand: string; version: string }>;
              mobile: boolean;
              platform: string;
              getHighEntropyValues: (
                hints: string[],
              ) => Promise<Record<string, unknown>>;
            };
          }
        ).userAgentData;
        const clientHints = uaDataRaw
          ? await uaDataRaw
              .getHighEntropyValues([
                "platform",
                "platformVersion",
                "architecture",
                "model",
                "uaFullVersion",
              ])
              .catch(() => null)
          : null;

        let webrtcLocalLeak = false;
        if (typeof RTCPeerConnection === "function") {
          try {
            const pc = new RTCPeerConnection({ iceServers: [] });
            pc.createDataChannel("probe");
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 180);
              pc.onicecandidate = (ev) => {
                const cand = ev.candidate?.candidate || "";
                if (
                  /\b(?:10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/.test(
                    cand,
                  )
                ) {
                  webrtcLocalLeak = true;
                }
                if (!ev.candidate) {
                  clearTimeout(t);
                  resolve();
                }
              };
            });
            pc.close();
          } catch {}
        }

        const swiftShader = Boolean(
          gpu?.renderer && /swiftshader/i.test(String(gpu.renderer)),
        );

        const stealthChecks = {
          webdriverHidden: n.webdriver === false,
          noOwnNavigatorLeaks: navOwnLeaks.length === 0,
          nativeFunctionMask: nativeIntegrity,
          outerWindowCoherent:
            outerWidth >= innerWidth && outerHeight >= innerHeight,
          languagesCoherent:
            Array.isArray(n.languages) &&
            n.languages.length >= 1 &&
            n.languages[0] === n.language,
          hardwareGpuActive: !swiftShader,
          webrtcPrivateIpProtected: !webrtcLocalLeak,
        };
        const passedCount = Object.values(stealthChecks).filter(Boolean).length;

        return {
          canvas,
          webgl,
          gpu,
          font,
          audio,
          memory:
            (n as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
          clientHints,
          stealth: {
            passed: passedCount === Object.keys(stealthChecks).length,
            score: `${passedCount}/${Object.keys(stealthChecks).length}`,
            checks: stealthChecks,
          },
        };
      }
      return {
        viewport: [innerWidth, innerHeight],
        deviceScaleFactor: devicePixelRatio,
        touchPoints: n.maxTouchPoints,
        language: n.language,
        languages: n.languages,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        screen: [screen.width, screen.height],
        contrast: matchMedia("(prefers-contrast: more)").matches,
        forcedColors: matchMedia("(forced-colors: active)").matches,
        dark: matchMedia("(prefers-color-scheme: dark)").matches,
        reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
        ...(extra
          ? {
              ...(await measurements()),
              hover: matchMedia("(hover: hover)").matches,
              coarsePointer: matchMedia("(pointer: coarse)").matches,
              calendar: Intl.DateTimeFormat().resolvedOptions().calendar,
              numerals: Intl.NumberFormat().resolvedOptions().numberingSystem,
              support: {
                fonts: "fonts" in document,
                canvas2d: !!document.createElement("canvas").getContext("2d"),
                offscreenCanvas: "OffscreenCanvas" in window,
                webGL: "WebGLRenderingContext" in window,
                webGL2: "WebGL2RenderingContext" in window,
                webGPU: "gpu" in n,
                audio: "AudioContext" in window,
                media: "mediaDevices" in n,
                speech: "speechSynthesis" in window,
                motion: "DeviceMotionEvent" in window,
                orientation: "DeviceOrientationEvent" in window,
                pdf: n.pdfViewerEnabled,
                wasm: "WebAssembly" in window,
                worker: "Worker" in window,
              },
              available: [screen.availWidth, screen.availHeight],
              outer: [outerWidth, outerHeight],
              colorDepth: screen.colorDepth,
              orientation: screen.orientation.type,
              cores: n.hardwareConcurrency,
              platform: n.platform,
              vendor: n.vendor,
              userAgent: n.userAgent,
            }
          : {}),
      };
    }, details);
    let renderedFonts: string[] | null = null;
    if (details && ctx.browser()?.browserType().name() === "chromium") {
      const session = await ctx.newCDPSession(page);
      try {
        await page.evaluate(async () => {
          const sample = document.createElement("span");
          sample.id = "font-sample";
          sample.textContent = "Studio 123";
          document.body.append(sample);
          await document.fonts.ready;
          sample.getBoundingClientRect();
        });
        await session.send("DOM.enable");
        await session.send("CSS.enable");
        const { root } = await session.send("DOM.getDocument");
        const { nodeId } = await session.send("DOM.querySelector", {
          nodeId: root.nodeId,
          selector: "#font-sample",
        });
        const { fonts } = await session.send("CSS.getPlatformFontsForNode", {
          nodeId,
        });
        renderedFonts = fonts
          .filter((f) => f.glyphCount > 0)
          .map((f) => f.familyName);
      } finally {
        await session.detach();
      }
    }
    return { values, renderedFonts };
  } finally {
    await page.close();
  }
}
