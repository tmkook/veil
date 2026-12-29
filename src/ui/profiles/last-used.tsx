/** @jsxImportSource hono/jsx/dom */
import { useMemo } from "hono/jsx/dom";
import type { Snapshot } from "@/shared/contracts";
import type { Translate } from "../types";
type Profile = Snapshot["profiles"][number];
export function useLastUsed(data: Snapshot, lang: string, t: Translate) {
  const timeFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-GB", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }),
    [lang],
  );
  function lastUsedTime(profile: Profile) {
    const stamp = data.states[profile.id]?.lastUsedAt ?? profile.lastUsedAt;
    if (!stamp) return t("尚未使用", "Never used");
    const date = new Date(stamp);
    if (Number.isNaN(date.getTime())) return t("时间未知", "Unknown time");
    return (
      <time
        dateTime={stamp}
        title={date.toLocaleString(lang === "zh" ? "zh-CN" : "en-GB")}
      >
        {t("上次使用 ", "Last used ")}
        {timeFormat.format(date)}
      </time>
    );
  }
  return lastUsedTime;
}
