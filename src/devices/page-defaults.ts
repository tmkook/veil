import type { nativeFields } from "./fields";

export type PagePersona = {
  seed: number;
  device: string;
  platform: string;
  languages: string[];
  mobile: boolean;
  touchPoints: number;
  viewport: [number, number];
  screen: [number, number];
  taskbar: number;
  menuTop: number;
  webrtc: string;
  blockServiceWorkers?: boolean;
};

export type PageInitPayload = {
  defaults: typeof nativeFields;
  persona?: PagePersona;
};

// Serialized by Playwright into each new document. Keep this function self-contained.
// Uses native-masked prototype descriptors & Proxy constructors so Function.prototype.toString,
// prototype chains, non-constructibility, and Object.hasOwn checks exhibit zero tampering lies.
export function applyPageDefaults(
  input: typeof nativeFields | PageInitPayload,
) {
  const config = "defaults" in input ? input.defaults : input;
  const persona = "defaults" in input ? input.persona : undefined;

  const nativeStrings = new WeakMap<Function, string>();
  const origToString = Function.prototype.toString;
  const maskedToString = {
    toString() {
      if (typeof this === "function" && nativeStrings.has(this)) {
        return nativeStrings.get(this)!;
      }
      return Reflect.apply(origToString, this, arguments);
    },
  }.toString;
  nativeStrings.set(maskedToString, "function toString() { [native code] }");
  Object.defineProperty(Function.prototype, "toString", {
    value: maskedToString,
    writable: true,
    configurable: true,
    enumerable: false,
  });

  function markNative<T extends Function>(
    fn: T,
    label: string,
    len?: number,
  ): T {
    if (len !== undefined) {
      try {
        Object.defineProperty(fn, "length", { value: len, configurable: true });
      } catch {}
    }
    nativeStrings.set(fn, `function ${label}() { [native code] }`);
    return fn;
  }

  function defineProtoGetter(
    proto: object | undefined,
    instance: object | undefined,
    prop: string,
    compute: () => unknown,
  ) {
    if (!proto) return;
    const holder = {
      get [prop]() {
        return compute();
      },
    };
    const getter = Object.getOwnPropertyDescriptor(holder, prop)?.get;
    if (!getter) return;
    markNative(getter, `get ${prop}`, 0);
    const existing = Object.getOwnPropertyDescriptor(proto, prop);
    try {
      Object.defineProperty(proto, prop, {
        get: getter,
        set: existing?.set,
        enumerable: existing?.enumerable ?? true,
        configurable: true,
      });
      if (instance && Object.hasOwn(instance, prop)) {
        delete (instance as Record<string, unknown>)[prop];
      }
    } catch {}
  }

  const navProto = Object.getPrototypeOf(navigator);
  const screenProto =
    typeof screen !== "undefined" ? Object.getPrototypeOf(screen) : undefined;

  // 1. Ensure navigator.webdriver is always false on prototype
  if (navigator.webdriver) {
    defineProtoGetter(navProto, navigator, "webdriver", () => false);
  }

  // 2. Hardware resources on Navigator.prototype (never own properties on navigator)
  if (config.cores) {
    const cores = Number(config.cores);
    defineProtoGetter(navProto, navigator, "hardwareConcurrency", () => cores);
  }
  if (config.memory) {
    const mem = Number(config.memory);
    defineProtoGetter(navProto, navigator, "deviceMemory", () => mem);
  }

  // 3. Persona coherence: platform, vendor, languages, touch, UA-CH, screen taskbar, window outer size, PDF
  if (persona) {
    if (navigator.platform !== persona.platform) {
      defineProtoGetter(
        navProto,
        navigator,
        "platform",
        () => persona.platform,
      );
    }
    if (navigator.maxTouchPoints !== persona.touchPoints) {
      defineProtoGetter(
        navProto,
        navigator,
        "maxTouchPoints",
        () => persona.touchPoints,
      );
    }
    if (persona.languages.length) {
      const frozenLangs = Object.freeze([...persona.languages]);
      defineProtoGetter(navProto, navigator, "language", () => frozenLangs[0]);
      defineProtoGetter(navProto, navigator, "languages", () => frozenLangs);
    }
    if (persona.mobile && navigator.pdfViewerEnabled) {
      defineProtoGetter(navProto, navigator, "pdfViewerEnabled", () => false);
    }

    // Desktop taskbar / menu bar realism when headless/emulation sets availHeight === height
    if (
      screenProto &&
      !persona.mobile &&
      persona.taskbar > 0 &&
      screen.availHeight === screen.height &&
      screen.height > 320
    ) {
      const availH = Math.max(240, screen.height - persona.taskbar);
      defineProtoGetter(screenProto, screen, "availHeight", () => availH);
      if (persona.menuTop > 0) {
        defineProtoGetter(
          screenProto,
          screen,
          "availTop",
          () => persona.menuTop,
        );
      }
    }

    // Coherent outerWidth / outerHeight (never 0 or smaller than innerWidth / innerHeight)
    if (
      window.outerWidth === 0 ||
      window.outerHeight === 0 ||
      window.outerWidth < window.innerWidth ||
      window.outerHeight < window.innerHeight
    ) {
      const chromeFrame = persona.mobile ? 0 : 78;
      defineProtoGetter(
        window,
        undefined,
        "outerWidth",
        () => window.innerWidth || persona.viewport[0],
      );
      defineProtoGetter(
        window,
        undefined,
        "outerHeight",
        () => (window.innerHeight || persona.viewport[1]) + chromeFrame,
      );
    }

    // Clean up Playwright's detectable `navigator.serviceWorker.register` wrapper when SW is blocked
    if (
      persona.blockServiceWorkers &&
      typeof ServiceWorkerContainer !== "undefined" &&
      navigator.serviceWorker
    ) {
      if (Object.hasOwn(navigator.serviceWorker, "register")) {
        delete (navigator.serviceWorker as unknown as Record<string, unknown>)
          .register;
      }
      const origRegister = ServiceWorkerContainer.prototype.register;
      const blockedRegister = markNative(
        {
          register() {
            return Promise.reject(
              new DOMException(
                "Failed to register a ServiceWorker: The user denied permission to use Service Worker.",
                "SecurityError",
              ),
            );
          },
        }.register,
        "register",
        origRegister?.length ?? 1,
      );
      Object.defineProperty(ServiceWorkerContainer.prototype, "register", {
        value: blockedRegister,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }

    // Strict WebRTC disable policy backup at page level
    if (
      persona.webrtc === "disabled" &&
      typeof RTCPeerConnection === "function"
    ) {
      const OrigRTC = RTCPeerConnection;
      const denyRtc = (label: string) =>
        markNative(
          {
            [label]() {
              return Promise.reject(
                new DOMException(
                  "WebRTC disabled by profile policy",
                  "NotAllowedError",
                ),
              );
            },
          }[label],
          label,
          0,
        );
      const ProxiedRTC = new Proxy(OrigRTC, {
        construct(target, args, newTarget) {
          const cfg =
            args[0] && typeof args[0] === "object"
              ? { ...(args[0] as RTCConfiguration), iceServers: [] }
              : { iceServers: [] };
          const pc = Reflect.construct(
            target,
            [cfg],
            newTarget,
          ) as RTCPeerConnection;
          pc.createOffer = denyRtc("createOffer") as typeof pc.createOffer;
          pc.createAnswer = denyRtc("createAnswer") as typeof pc.createAnswer;
          return pc;
        },
      });
      markNative(ProxiedRTC, "RTCPeerConnection", 0);
      window.RTCPeerConnection = ProxiedRTC;
      if ("webkitRTCPeerConnection" in window) {
        (
          window as Window & {
            webkitRTCPeerConnection?: typeof RTCPeerConnection;
          }
        ).webkitRTCPeerConnection = ProxiedRTC;
      }
    }
  }

  // 4. Default document typography
  if (config.font) {
    const applyFont = () => {
      try {
        const style = new CSSStyleSheet();
        style.replaceSync(
          ':where(html) { font-family: "' +
            CSS.escape(config.font) +
            '", sans-serif; }',
        );
        if (!document.adoptedStyleSheets.includes(style)) {
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
        }
      } catch {}
    };
    if (document.documentElement) applyFont();
    else
      document.addEventListener("DOMContentLoaded", applyFont, { once: true });
  }

  // 5. Canvas 2D & WebGL default context attributes (non-constructible [native code] method)
  if (config.canvas || config.webgl) {
    const patchCanvasProto = (proto: { getContext?: Function } | undefined) => {
      if (!proto || typeof proto.getContext !== "function") return;
      const origGetContext = proto.getContext;
      const wrapped = markNative(
        {
          getContext(type: string, attributes?: object) {
            const defaults =
              type === "2d" && config.canvas
                ? { colorSpace: config.canvas }
                : ["webgl", "webgl2", "experimental-webgl"].includes(type) &&
                    config.webgl
                  ? { powerPreference: config.webgl }
                  : null;
            return Reflect.apply(
              origGetContext,
              this,
              defaults ? [type, { ...defaults, ...attributes }] : arguments,
            );
          },
        }.getContext,
        "getContext",
        origGetContext.length,
      );
      Object.defineProperty(proto, "getContext", {
        value: wrapped,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    };
    patchCanvasProto(HTMLCanvasElement.prototype);
    if (typeof OffscreenCanvas !== "undefined") {
      patchCanvasProto(OffscreenCanvas.prototype);
    }
  }

  // 6. AudioContext default sample rate via constructor Proxy (preserves prototype identity & native toString)
  if (config.audio && typeof window.AudioContext === "function") {
    const OrigAudio = window.AudioContext;
    const sampleRate = Number(config.audio);
    const ProxiedAudio = new Proxy(OrigAudio, {
      construct(target, args, newTarget) {
        const userOpts =
          args[0] && typeof args[0] === "object"
            ? (args[0] as AudioContextOptions)
            : {};
        return Reflect.construct(
          target,
          [{ sampleRate, ...userOpts }],
          newTarget,
        );
      },
    });
    markNative(ProxiedAudio, "AudioContext", OrigAudio.length);
    window.AudioContext = ProxiedAudio;
  }
}
