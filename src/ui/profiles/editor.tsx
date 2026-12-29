/** @jsxImportSource hono/jsx/dom */
import { textInput } from "../components/text-input";
import { Shuffle, ChevronDown, Globe } from "lucide";
import { parseStartUrls, proxyServer } from "@/shared/addresses";
import { parseCoordinates } from "@/devices/fingerprint";
import {
  devicePreset,
  randomDevicePreset,
  type Device,
} from "@/devices/templates";
import type { Snapshot } from "@/shared/contracts";
import type { Draft, Translate } from "../types";
import { minSeed, maxSeed } from "@/devices/seed";
import { icon } from "../components/icon";
import { LaunchSettings } from "./launch-settings";
import { ProfileBasics } from "./basics";

const commonLocales = [
  "zh-CN",
  "en-US",
  "en-GB",
  "ja-JP",
  "ko-KR",
  "de-DE",
  "fr-FR",
  "es-ES",
  "pt-BR",
  "zh-TW",
];

const commonTimezones = [
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Singapore",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "UTC",
];

function validate(editor: HTMLFormElement, form: Draft, t: Translate) {
  const invalid = (name: string, error: string) => {
    const input = editor.elements.namedItem(name) as HTMLInputElement;
    input.closest("details")?.setAttribute("open", "");
    input.setCustomValidity(error);
    input.scrollIntoView({ block: "center" });
    input.reportValidity();
    input.setCustomValidity("");
    return false;
  };
  if (!form.name.trim())
    return invalid("name", t("请填写窗口名称", "Enter a window name"));
  try {
    parseStartUrls(form.entry);
  } catch (error) {
    const line = (error as Error).message.slice(6);
    return invalid(
      "entry",
      t(
        `第 ${line} 行网址无效，请填写 HTTP 或 HTTPS 网址`,
        `Invalid URL on line ${line}. Use HTTP or HTTPS.`,
      ),
    );
  }
  try {
    proxyServer(form.proxy);
  } catch {
    return invalid(
      "proxy",
      t("请输入协议、主机和端口", "Enter protocol, host and port"),
    );
  }
  try {
    new Intl.DateTimeFormat(form.locale);
  } catch {
    return invalid("locale", t("语言代码无效", "Invalid locale"));
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: form.timezoneId });
  } catch {
    return invalid("timezoneId", t("时区无效", "Invalid time zone"));
  }
  if (form.accuracy.trim() && !form.coordinates.trim())
    return invalid(
      "coordinates",
      t("请先填写经纬度（纬度,经度）", "Enter coordinates (lat,lng)"),
    );
  try {
    parseCoordinates(form.coordinates);
  } catch (err) {
    return invalid(
      "coordinates",
      (err as Error).message === "coordinates-range"
        ? t(
            "纬度范围为 -90~90，经度范围为 -180~180",
            "Latitude must be -90..90 and longitude -180..180",
          )
        : t(
            "请按 纬度,经度 格式填写，如 31.2304,121.4737",
            "Use lat,lng format, e.g. 31.2304,121.4737",
          ),
    );
  }
  if (form.userAgent.trim() && !/^[ -~]{1,512}$/.test(form.userAgent.trim()))
    return invalid(
      "userAgent",
      t(
        "UA 仅支持单行可见 ASCII 字符",
        "Use single-line printable ASCII for UA",
      ),
    );
  const first = editor.querySelector<HTMLInputElement>(":invalid");
  return !first || invalid(first.name, first.validationMessage);
}
type EditorProps = {
  nativeAgent?: string;
  form: Draft;
  t: Translate;
  patch: (fields: Draft) => void;
  profiles: Snapshot["profiles"];
  engines: Snapshot["engines"];
  newSeed: () => string;
  setNotice: (message: string) => void;
  save: (draft: Draft) => void;
};
export function ProfileEditor({
  nativeAgent,
  form,
  t,
  patch,
  profiles,
  engines,
  newSeed,
  setNotice,
  save,
}: EditorProps) {
  function field(
    key: string,
    title: string,
    placeholder = "",
    type = "text",
    required = false,
    listId?: string,
  ) {
    const bounds: Record<string, number[]> = {
      seed: [minSeed, maxSeed],
      cores: [1, 128],
      accuracy: [0, 100000],
      dpr: [0.5, 5],
      screenWidth: [Number(form.width) || 240, 7680],
      screenHeight: [Number(form.height) || 240, 7680],
    };
    const [min, max] = bounds[key] || [240, 7680];
    return (
      <label>
        {title}
        {required && <em> *</em>}
        <input
          {...textInput}
          class="input"
          type={type}
          name={key}
          list={listId}
          required={required}

          min={type === "number" ? min : undefined}
          max={type === "number" ? max : undefined}
          step={["accuracy", "dpr"].includes(key) ? "any" : undefined}
          placeholder={placeholder}
          value={form[key] ?? ""}
          onInput={(e) =>
            patch({ [key]: (e.currentTarget as HTMLInputElement).value })
          }
        />
      </label>
    );
  }

  function generate(device: Device, random = false, modelId?: string) {
    patch(
      random
        ? { ...randomDevicePreset(device, form), seed: newSeed() }
        : devicePreset(device, modelId),
    );
    setNotice(
      random
        ? t("已重新生成设备参数", "Updated device settings")
        : t("已载入设备默认值", "Device defaults loaded"),
    );
  }

  function choices(key: string, label: string, values: string[][]) {
    if (key === "audio" && fixedAudio)
      return (
        <label>
          {label}
          <output class="input" data-fixed-audio={fixedAudio}>
            {fixedAudio / 1000} kHz
          </output>
        </label>
      );
    if (key === "serviceWorkers" && form.blockImages)
      return (
        <label>
          {label}
          <output class="input" data-policy="block">
            {t("不加载图片时阻止注册", "Blocked with images off")}
          </output>
        </label>
      );
    return (
      <label>
        {label}
        <select
          class="select"
          name={key}
          value={form[key]}
          onChange={(e) =>
            patch({ [key]: (e.currentTarget as HTMLSelectElement).value })
          }
        >
          {values.map(([value, text]) => (
            <option value={value}>{text}</option>
          ))}
        </select>
      </label>
    );
  }

  const yesNo = [
    ["1", t("开启", "On")],
    ["0", t("关闭", "Off")],
  ];
  const platform = form.device as Device;
  const engineEntry = engines.entries.find((e) => e.id === form.engine);
  const fixedAudio = engineEntry?.capabilities.fixedAudio;

  const native = t("浏览器默认", "Browser default");
  return (
    <form
      id="editor"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (validate(e.currentTarget as HTMLFormElement, form, t))
          save(fixedAudio ? { ...form, audio: "" } : form);
      }}
    >
      <datalist id="localePresets">
        {commonLocales.map((loc) => (
          <option value={loc} />
        ))}
      </datalist>
      <datalist id="tzPresets">
        {commonTimezones.map((tz) => (
          <option value={tz} />
        ))}
      </datalist>

      <ProfileBasics
        nativeAgent={nativeAgent}
        form={form}
        t={t}
        patch={patch}
        profiles={profiles}
        engines={engines}
        setModel={(device, id) => generate(device, false, id)}
        randomize={() => generate(platform, true)}
      >
        <details
          class="fingerprintOptions"
          onToggle={(e: Event) => {
            const details = e.currentTarget as HTMLDetailsElement;
            if (!details.open && details.getBoundingClientRect().top < 0)
              details
                .closest(".deviceFields")
                ?.scrollIntoView({ block: "center" });
          }}
        >
          <summary aria-label={t("设备指纹参数", "Device fingerprint options")}>
            {icon(ChevronDown, 20)}
          </summary>
          <div class="grid three">
            {engines.entries.some((e) => e.id === form.engine) && (
              <div class="seedFieldBox">
                {field(
                  "seed",
                  t("指纹种子", "Fingerprint seed"),
                  t("保存时自动分配", "Assigned on save"),
                  "number",
                )}
                <button
                  class="btn seedBtn"
                  type="button"
                  data-variant="outline"
                  onClick={() => patch({ seed: newSeed() })}
                >
                  {icon(Shuffle, 14)}
                  {t("随机种子", "Randomize seed")}
                </button>
              </div>
            )}
            {field(
              "locale",
              t("浏览器语言", "Locale"),
              "zh-CN",
              "text",
              true,
              "localePresets",
            )}
            {field(
              "timezoneId",
              t("时区", "Time zone"),
              "Asia/Shanghai",
              "text",
              true,
              "tzPresets",
            )}
          </div>
          <div class="grid three">
            {field(
              "width",
              t("视口宽度 (px)", "Viewport width (px)"),
              "",
              "number",
              true,
            )}
            {field(
              "height",
              t("视口高度 (px)", "Viewport height (px)"),
              "",
              "number",
              true,
            )}
            {field("dpr", t("像素比", "Pixel ratio"), "", "number", true)}
            {field(
              "screenWidth",
              t("屏幕宽度 (px)", "Screen width (px)"),
              "",
              "number",
              true,
            )}
            {field(
              "screenHeight",
              t("屏幕高度 (px)", "Screen height (px)"),
              "",
              "number",
              true,
            )}
            {choices("touch", t("触控", "Touch"), yesNo)}
            {field(
              "cores",
              t("CPU 逻辑核心数", "Logical processors"),
              native,
              "number",
            )}
            {choices("memory", t("网页可见内存", "Device memory"), [
              ["", native],
              ...["0.25", "0.5", "1", "2", "4", "8"].map((n) => [
                n,
                n + " GiB",
              ]),
            ])}
            {field(
              "font",
              t("首选字体（缺失时回退）", "Preferred font (may fall back)"),
              native,
            )}
            {choices(
              "canvas",
              t("Canvas 2D 色彩空间", "Canvas 2D color space"),
              [
                ["", native],
                ["srgb", "sRGB"],
                ["display-p3", "Display P3"],
              ],
            )}
            {choices("webgl", t("WebGL 功耗偏好", "WebGL power preference"), [
              ["", native],
              ["default", t("自动", "Auto")],
              ["low-power", t("低功耗", "Low power")],
              ["high-performance", t("高性能", "High performance")],
            ])}
            {choices("audio", t("默认采样率", "Default sample rate"), [
              ["", native],
              ["44100", "44.1 kHz"],
              ["48000", "48 kHz"],
              ["96000", "96 kHz"],
            ])}
            {choices("colorScheme", t("网页外观", "Page appearance"), [
              ["light", t("浅色", "Light")],
              ["dark", t("深色", "Dark")],
            ])}
            {choices("mobile", t("移动布局", "Mobile layout"), yesNo)}
            {choices("serviceWorkers", "Service Worker", [
              ["allow", t("允许注册", "Allow")],
              ["block", t("阻止注册", "Block")],
            ])}
            {choices("reduce", t("减少动态效果", "Reduce motion"), [
              ["", t("无偏好", "No preference")],
              ["1", t("减少", "Reduce")],
            ])}
            {choices("contrast", t("对比度", "Contrast"), [
              ["no-preference", t("无偏好", "No preference")],
              ["more", t("增强", "More")],
            ])}
            {choices("forcedColors", t("强制颜色", "Forced colors"), [
              ["none", t("关闭", "Off")],
              ["active", t("开启", "On")],
            ])}
            {choices("geoPermission", t("定位权限", "Location permission"), [
              ["prompt", t("询问", "Ask")],
              ["allow", t("允许", "Allow")],
              ["deny", t("拒绝", "Deny")],
            ])}
            {field(
              "coordinates",
              t("经纬度", "Coordinates"),
              t("纬度,经度 · 31.2304,121.4737", "lat,lng · 31.2304,121.4737"),
            )}
            {field("accuracy", t("精度 (米)", "Accuracy (m)"), "0", "number")}
          </div>
        </details>
      </ProfileBasics>
      <LaunchSettings form={form} t={t} patch={patch} />
      <section>
        <h2>
          {icon(Globe, 19)}
          {t("网络与代理", "Network & proxy")}
        </h2>
        <div class="grid">
          {field(
            "proxy",
            t("代理地址", "Proxy URL"),
            t(
              "HTTP / HTTPS / SOCKS5 · 留空直连",
              "HTTP / HTTPS / SOCKS5 · Blank for direct",
            ),
          )}
          {choices("webrtc", t("WebRTC IP 防护", "WebRTC IP protection"), [
            [
              "proxy-only",
              t(
                "禁用非代理 UDP（推荐）",
                "Disable non-proxied UDP (Recommended)",
              ),
            ],
            [
              "public-only",
              t(
                "仅公网接口（隐藏局域网内网 IP）",
                "Public interface only (Hide LAN IP)",
              ),
            ],
            [
              "disabled",
              t(
                "严格拦截 WebRTC 候选收集",
                "Strictly block WebRTC ICE gathering",
              ),
            ],
            ["default", t("浏览器默认", "Browser default")],
          ])}
        </div>
      </section>
    </form>
  );
}
