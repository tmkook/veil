/** @jsxImportSource hono/jsx/dom */
import { useLastUsed } from "./last-used";
import { useState } from "hono/jsx/dom";
import { Monitor, Smartphone, X, Plus, Search } from "lucide";
import { icon } from "../components/icon";
import { textInput } from "../components/text-input";
import type { Translate } from "../types";
import type { Snapshot } from "@/shared/contracts";
import {
  categoryOf,
  deviceCategories,
  modelLabel,
  type Device,
} from "@/devices/catalog";
type Profile = Snapshot["profiles"][number];
const modelNames = new Map(
  deviceCategories.flatMap((group) =>
    group.models.map((m) => [m.id, modelLabel(m)] as const),
  ),
);
function deviceName(profile: Profile) {
  return modelNames.get(profile.modelId) ?? profile.device;
}
type Props = {
  data: Snapshot;
  lang: string;
  id: string;
  t: Translate;
  query: string;
  busy: boolean;
  setQuery: (value: string) => void;
  select: (id: string) => void;
  showSection: (section: string) => void;
  setDrawer: (open: boolean) => void;
};
export function ProfileList({
  data,
  lang,
  id,
  t,
  query,
  busy,
  setQuery,
  select,
  showSection,
  setDrawer,
}: Props) {
  const [onlyActive, setOnlyActive] = useState(false);
  const q = query.trim().toLowerCase();
  const rows = data.profiles.filter((p) => {
    if (onlyActive && !data.active.includes(p.id)) return false;

    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.tag.toLowerCase().includes(q) ||
      p.device.toLowerCase().includes(q) ||
      deviceName(p).toLowerCase().includes(q) ||
      (p.note || "").toLowerCase().includes(q)
    );
  });
  const lastUsedTime = useLastUsed(data, lang, t);
  return (
    <aside>
      <div class="brand">
        <span class="logo">
          <img src="/icon.png" alt="Veil" />
        </span>
        <span class="brandTitle">{"Veil"}</span>
        {data.remote?.state === "online" && (
          <button
            type="button"
            class="remoteBadge"
            title={t("远程控制已连接", "Remote control connected")}
            onClick={() => showSection("remote")}
          >
            <i class="online" />
            {t("远程控制", "Remote")}
          </button>
        )}
        <button class="mobile" onClick={() => setDrawer(false)}>
          {icon(X)}
        </button>
      </div>
      <div class="sidehead">
        <span>{t("窗口", "Profiles")}</span>
        <span class="badge" data-variant="secondary">
          {data.profiles.length}
        </span>
        <div class="sideheadActions">
          {data.active.length > 0 && (
            <button
              type="button"
              class={"filterChip " + (onlyActive ? "active" : "")}
              onClick={() => setOnlyActive(!onlyActive)}
            >
              <i class="online" />
              {data.active.length} {t("运行中", "Running")}
            </button>
          )}
          <button
            type="button"
            class="btn sideCreate"
            data-variant="ghost"
            disabled={busy}
            aria-label={t("创建窗口", "New profile")}
            title={t("创建窗口", "New profile")}
            onClick={() => select("new")}
          >
            {icon(Plus, 16)}
          </button>
        </div>
      </div>
      <div class="search">
        {icon(Search)}
        <input
          {...textInput}
          class="input"
          type="search"
          placeholder={t(
            "搜索窗口、标签或备注",
            "Search profiles, tags or notes",
          )}
          value={query}
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
        />
      </div>
      <nav>
        {rows.map((p) => {
          const isOnline = data.active.includes(p.id);
          return (
            <button
              key={p.id}
              aria-label={p.name}
              class={"row profileItem " + (p.id === id ? "chosen" : "")}
              onClick={() => select(p.id)}
            >
              <span class="deviceGlyph">
                {icon(
                  categoryOf(p.device as Device) === "Desktop"
                    ? Monitor
                    : Smartphone,
                  17,
                )}
              </span>
              <span class="rowText">
                <span class="rowName">{p.name}</span>
                <small class="rowMeta">{lastUsedTime(p)}</small>
                {["queued", "warming", "closing", "executing"].includes(
                  data.states[p.id]?.state,
                ) && (
                  <small class="rowMeta">
                    {lang === "zh"
                      ? (
                          {
                            queued: "排队中",
                            warming: "预热中",
                            executing: "执行中",
                            closing: "关闭中",
                          } as Record<string, string>
                        )[data.states[p.id].state]
                      : data.states[p.id].state}{" "}
                    · {data.states[p.id].queued}
                  </small>
                )}
              </span>
              <i class={isOnline ? "online" : ""} />
            </button>
          );
        })}
        {!rows.length && (
          <p>
            {query || onlyActive
              ? t("无匹配窗口", "No matches")
              : t("暂无窗口", "No profiles yet")}
          </p>
        )}
      </nav>
    </aside>
  );
}
