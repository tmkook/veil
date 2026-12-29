/** @jsxImportSource hono/jsx/dom */
import { useRef } from "hono/jsx/dom";
import { deviceAgent } from "@/devices/user-agent";
import { displayFields } from "@/devices/templates";
import { textInput } from "../components/text-input";
import type { Snapshot } from "@/shared/contracts";
import { icon } from "../components/icon";
import {
  Shuffle,
  Monitor,
  Laptop,
  Smartphone,
  Tablet,
  Fingerprint,
} from "lucide";
import {
  categoryFor,
  deviceCategories,
  modelLabel,
  monitors,
  type Device,
} from "@/devices/catalog";

import type { Fields } from "../types";
type Basics = Fields & {
  nativeAgent?: string;
  children: import("hono/jsx").Child;
  profiles: Snapshot["profiles"];
  engines: Snapshot["engines"];
  setModel: (device: Device, id?: string) => void;
  randomize: () => void;
};

export function deviceIcon(device: Device) {
  return device === "Windows"
    ? Monitor
    : device === "MacBook"
      ? Laptop
      : device === "Tablet"
        ? Tablet
        : Smartphone;
}

export function ProfileBasics({
  nativeAgent,
  form,
  patch,
  t,
  profiles,
  engines,
  setModel,
  randomize,
  children,
}: Basics) {
  const device = form.device as Device;
  const { category, models, brands } = categoryFor(device);
  const engine = engines.entries.find((e) => e.id === form.engine);
  const version = engine?.installedVersion || engine?.version;
  const synced = nativeAgent || deviceAgent(device, form.modelId, version);
  const targetKey = `${form.device}:${form.modelId}:${form.engine}`;
  const cleared = useRef(false);
  const prevTarget = useRef(targetKey);
  if (prevTarget.current !== targetKey) {
    prevTarget.current = targetKey;
    cleared.current = false;
  }
  const override = form.userAgent.trim();
  const display =
    form.userAgent !== "" ? form.userAgent : cleared.current ? "" : synced;
  const selected = models.find((m) => m.id === form.modelId);
  const systemLabel =
    selected?.system || (device === "MacBook" ? "macOS" : device);
  const hardwareLabel = [
    form.cores && `${form.cores} CPU`,
    form.memory && `${form.memory} GiB`,
  ]
    .filter(Boolean)
    .join(" · ");
  const customDesktop = category === "Desktop" && !form.modelId;
  const monitorOptions = Object.entries(monitors);
  const monitor = monitorOptions.find(([, display]) =>
    Object.entries(displayFields(display)).every(
      ([key, value]) => form[key] === value,
    ),
  )?.[0];
  function expandOptions() {
    const details = document.querySelector<HTMLDetailsElement>(
      "#editor .fingerprintOptions",
    );
    if (details) details.open = true;
  }
  return (
    <>
      <section
        class="generalFields"
        aria-label={t("窗口信息", "Profile details")}
      >
        <div class="identityFields">
          <label>
            {t("窗口名称", "Profile name")} <em>*</em>
            <input
              {...textInput}
              name="name"
              class="input"
              required
              maxLength={64}
              placeholder={t("给窗口起个名字", "Name this profile")}
              value={form.name}
              onInput={(e) =>
                patch({ name: (e.currentTarget as HTMLInputElement).value })
              }
            />
          </label>
          <label>
            {t("标签", "Tag")}
            <input
              {...textInput}
              class="input"
              name="tag"
              list="profileTags"
              maxLength={64}
              placeholder={t("选择或输入标签", "Enter or select a tag")}
              value={form.tag}
              onInput={(e) =>
                patch({
                  tag: (e.currentTarget as HTMLInputElement).value,
                })
              }
            />
            <datalist id="profileTags">
              {[...new Set(profiles.map((p) => p.tag).filter(Boolean))].map(
                (g) => (
                  <option value={g} />
                ),
              )}
            </datalist>
          </label>

          <label>
            {t("备注", "Notes")}
            <input
              {...textInput}
              class="input"
              name="note"
              maxLength={160}
              value={form.note}
              placeholder={t("可选", "Optional")}
              onInput={(e) =>
                patch({ note: (e.currentTarget as HTMLInputElement).value })
              }
            />
          </label>
        </div>
      </section>
      <section class="deviceFields">
        <h2>
          {icon(Fingerprint, 19)}
          {t("设备指纹", "Device fingerprint")}
        </h2>
        <div class="modelSummary">
          <div class="modelStats">
            <span>{systemLabel}</span>
            <span>
              {form.screenWidth} × {form.screenHeight} · {form.dpr}×
            </span>
            {hardwareLabel && <span>{hardwareLabel}</span>}
            <span>
              {form.locale} · {form.timezoneId}
            </span>
          </div>
          <button
            type="button"
            class="btn random"
            data-variant="outline"
            onClick={randomize}
          >
            {icon(Shuffle, 14)}
            {t("再次随机", "Randomize")}
          </button>
        </div>

        <div class="deviceRow">
          <div class="deviceTypePick">
            <div id="deviceTypeLabel">{t("设备类型", "Device type")}</div>
            <div class="devices" role="group" aria-labelledby="deviceTypeLabel">
              {deviceCategories.map((group) => {
                const active = device === group.device;
                return (
                  <button
                    key={group.device}
                    type="button"
                    aria-pressed={active ? "true" : "false"}
                    onClick={() => {
                      if (!active) setModel(group.defaultDevice);
                    }}
                  >
                    {icon(deviceIcon(group.device), 21)}
                    <span>{group.device}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <label class="modelPick">
            {t("品牌与型号", "Brand and model")}
            <select
              class="select"
              name="modelId"
              key={device}
              value={customDesktop ? "custom-" + form.device : form.modelId}
              onChange={(e) => {
                const id = (e.currentTarget as HTMLSelectElement).value;
                if (id === "custom-Windows" || id === "custom-MacBook") {
                  patch({
                    modelId: "",
                    device: id === "custom-Windows" ? "Windows" : "MacBook",
                  });
                  expandOptions();
                  return;
                }
                const model = models.find((m) => m.id === id);
                if (model) setModel(model.device, model.id);
              }}
            >
              {category === "Desktop" && (
                <optgroup label={t("自定义配置", "Custom")}>
                  {device === "Windows" ? (
                    <option value="custom-Windows">
                      {t("自定义 Windows", "Custom Windows")}
                    </option>
                  ) : (
                    <option value="custom-MacBook">
                      {t("自定义 macOS", "Custom macOS")}
                    </option>
                  )}
                </optgroup>
              )}
              {!selected && !customDesktop && (
                <option value="" disabled>
                  {t("自定义配置", "Custom")}
                </option>
              )}
              {brands.map(({ brand, desktop, models }) => (
                <optgroup
                  key={String(desktop) + brand}
                  label={
                    category === "Desktop"
                      ? (desktop
                          ? t("台式机", "Desktop PC")
                          : t("笔记本", "Laptop")) +
                        " · " +
                        brand
                      : brand
                  }
                >
                  {models
                    .filter((m) => !m.example || m.id === form.modelId)
                    .map((m) => (
                      <option value={m.id}>
                        {modelLabel(m)}
                        {m.example
                          ? t(" · 自定义示例", " · Custom example")
                          : ""}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label class="enginePick">
            {t("浏览器内核", "Browser engine")}
            <select
              class="select"
              aria-label={t("浏览器内核", "Browser engine")}
              name="engine"
              value={form.engine}
              onChange={(e) =>
                patch({
                  engine: (e.currentTarget as HTMLSelectElement).value,
                })
              }
            >
              {!engines.entries.some((e) => e.id === form.engine) && (
                <option value={form.engine}>
                  {form.engine
                    ? form.engine + t("（原窗口内核）", "(Legacy)")
                    : t(
                        "暂无可用的指纹内核",
                        "No fingerprint engine available",
                      )}
                </option>
              )}
              {engines.entries.map((e) => (
                <option
                  title={e.version}
                  value={e.id}
                  disabled={!e.ready && engines.entries.some((x) => x.ready)}
                >
                  {e.id === "cloakbrowser"
                    ? t("CloakBrowser 免费版", "CloakBrowser Free")
                    : e.name}
                  {!e.installed
                    ? t(" · 未安装", " · Not installed")
                    : engines.preferred === e.id
                      ? t(" · 默认", " · Default")
                      : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        {(customDesktop || (selected?.desktop && !selected.panel)) && (
          <label class="monitorPick">
            {t("显示器布局", "Monitor layout")}
            <select
              class="select"
              name="monitor"
              value={monitor || ""}
              onChange={(e) => {
                const value = (e.currentTarget as HTMLSelectElement).value;
                const layout = monitorOptions.find(([name]) => name === value);
                if (layout) patch(displayFields(layout[1]));
                else {
                  expandOptions();
                  (e.currentTarget as HTMLSelectElement).value = monitor || "";
                  document
                    .querySelector<HTMLInputElement>(
                      "#editor [name=screenWidth]",
                    )
                    ?.focus();
                }
              }}
            >
              {monitorOptions.map(([key, [, , w, h, dpr]]) => (
                <option value={key}>
                  {key} · {w * dpr} × {h * dpr} px
                </option>
              ))}
              <option value="">{t("自定义尺寸", "Custom dimensions")}</option>
            </select>
          </label>
        )}
        <div class="uaPreview">
          <div class="uaHeader">
            <label for="uaPreview">User-Agent</label>
            <small>
              {override
                ? t("手动覆盖", "Manual override")
                : nativeAgent
                  ? t("内核实测", "Reported by engine")
                  : t("跟随设备与内核", "Synced with device & engine")}
            </small>
            {override && (
              <button
                type="button"
                class="uaReset"
                onClick={() => {
                  cleared.current = false;
                  patch({ userAgent: "" });
                }}
              >
                {t("恢复同步", "Reset")}
              </button>
            )}
          </div>
          <textarea
            {...textInput}
            id="uaPreview"
            class="textarea"
            rows={2}
            name="userAgent"
            maxLength={512}
            placeholder={
              synced ||
              t(
                "留空跟随设备与浏览器内核",
                "Leave blank to sync with device and browser engine",
              )
            }
            value={display}
            onInput={(e) => {
              const next = (e.currentTarget as HTMLTextAreaElement).value;
              if (!next) {
                cleared.current = true;
                patch({ userAgent: "" });
              } else if (next === synced) {
                cleared.current = false;
                patch({ userAgent: "" });
              } else {
                cleared.current = false;
                patch({ userAgent: next });
              }
            }}
            onBlur={() => {
              if (
                cleared.current ||
                (form.userAgent && (!override || override === synced))
              ) {
                cleared.current = false;
                patch({ userAgent: "" });
              }
            }}
          />
        </div>
        {children}
      </section>
    </>
  );
}
