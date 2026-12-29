/** @jsxImportSource hono/jsx/dom */
import type { Translate } from "../types";
import { icon } from "../components/icon";
import { useLayoutEffect } from "hono/jsx/dom";
import type { Child } from "hono/jsx";
import {
  Settings,
  Settings2,
  X,
  Boxes,
  ListChecks,
  Server,
  Stethoscope,
  Info,
} from "lucide";
type Props = {
  t: Translate;
  section: string;
  setSection: (section: string) => void;
  children: Child;
};
export function SettingsDialog({ t, section, setSection, children }: Props) {
  useLayoutEffect(() => {
    document.querySelector(".settingBody")?.scrollTo(0, 0);
    document
      .querySelector(".sections .chosen")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [section]);
  return (
    <dialog
      id="settings"
      aria-labelledby="settings-title"
      onClose={() => {
        setSection("general");
      }}
    >
      <h2 id="settings-title">
        {icon(Settings, 20)}
        {t("设置", "Settings")}
        <button
          class="btn help"
          data-variant="ghost"
          aria-label={t("关闭设置", "Close settings")}
          onClick={() =>
            document.querySelector<HTMLDialogElement>("#settings")?.close()
          }
        >
          {icon(X)}
        </button>
      </h2>
      <div class="settingsGrid">
        <div class="sections">
          {[
            {
              key: "general",
              glyph: Settings2,
              title: t("通用设置", "General"),
            },
            {
              key: "engines",
              glyph: Boxes,
              title: t("内核管理", "Engines"),
            },
            {
              key: "scripts",
              glyph: ListChecks,
              title: t("自动脚本", "Automation"),
            },
            {
              key: "remote",
              glyph: Server,
              title: t("远程控制", "Remote control"),
            },
            {
              key: "diagnostics",
              glyph: Stethoscope,
              title: t("诊断工具", "Diagnostics"),
            },
            {
              key: "updates",
              glyph: Info,
              title: t("关于我们", "About"),
            },
          ].map((item) => (
            <button
              aria-current={section === item.key ? "page" : undefined}
              class={"row " + (section === item.key ? "chosen" : "")}
              onClick={() => {
                setSection(item.key);
              }}
            >
              {icon(item.glyph)}
              {item.title}
            </button>
          ))}
        </div>
        <div class="settingBody">{children}</div>
      </div>
    </dialog>
  );
}
