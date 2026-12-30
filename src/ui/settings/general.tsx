/** @jsxImportSource hono/jsx/dom */
import { invoke } from "@/shared/ipc";
import { useState } from "hono/jsx/dom";
import {
  downloadAccelerators,
  type DownloadAccelerator,
} from "@/shared/downloads";
import { useAccelerator } from "./use-accelerator";
import { textInput } from "../components/text-input";
import { Download, Monitor, Palette, Languages, Power } from "lucide";
import { icon } from "../components/icon";
import type { Translate } from "../types";
type LaunchAtLoginStatus = {
  supported: boolean;
  enabled: boolean;
  requiresApproval: boolean;
  failed: boolean;
};
type LaunchAtLoginBridge = {
  postMessage: (
    command: "status" | "enable" | "disable",
  ) => Promise<LaunchAtLoginStatus>;
};
const launchAtLogin: LaunchAtLoginBridge = {
  postMessage: (command) => invoke("login", {command}),
};
export function useLoginItem() {
  const [loginItem, setLoginItem] = useState<LaunchAtLoginStatus>();
  const [loginPending, setLoginPending] = useState(false);
  async function sendLaunchAtLogin(command: "status" | "enable" | "disable") {
    if (!launchAtLogin) return;
    if (command !== "status") setLoginPending(true);
    try {
      setLoginItem(await launchAtLogin.postMessage(command));
    } catch {
      setLoginItem((old) => ({
        supported: old?.supported ?? true,
        enabled: old?.enabled ?? false,
        requiresApproval: old?.requiresApproval ?? false,
        failed: true,
      }));
    } finally {
      setLoginPending(false);
    }
  }
  return { loginItem, loginPending, sendLaunchAtLogin };
}
type Preferences = {
  t: Translate;
  mode: string;
  lang: string;
  theme: string;
  setMode: (mode: string) => void;
  setLang: (lang: string) => void;
  setTheme: (theme: string) => void;
  accelerator: DownloadAccelerator;
  setAccelerator: (value: DownloadAccelerator) => void;
  login: ReturnType<typeof useLoginItem>;
};
export function GeneralSettings({
  t,
  mode,
  lang,
  theme,
  setMode,
  setLang,
  setTheme,
  login,
  accelerator,
  setAccelerator,
}: Preferences) {
  const mirror = useAccelerator(accelerator, setAccelerator);
  const { loginItem, loginPending, sendLaunchAtLogin } = login;
  return (
    <div class="preferences">
      <div class="fieldGroup modeField">
        <label for="pref-mode">
          {icon(Monitor, 15)}
          {t("显示模式", "Display mode")}
        </label>
        <select
          id="pref-mode"
          class="select"
          value={mode}
          onChange={(e) =>
            setMode((e.currentTarget as HTMLSelectElement).value)
          }
        >
          <option value="system">{t("跟随系统", "System")}</option>
          <option value="dark">{t("暗黑", "Dark")}</option>
          <option value="light">{t("明亮", "Light")}</option>
        </select>
      </div>{" "}
      <div class="fieldGroup">
        <label for="pref-theme">
          {icon(Palette, 15)}
          {t("主题风格", "Theme")}
        </label>
        <select
          id="pref-theme"
          class="select"
          aria-label="Theme"
          value={theme}
          onChange={(e) =>
            setTheme((e.currentTarget as HTMLSelectElement).value)
          }
        >
          <option value="violet">{t("紫罗兰", "Violet")}</option>
          <option value="ocean">{t("海蓝", "Ocean")}</option>
          <option value="jade">{t("翡翠", "Jade")}</option>
        </select>
      </div>
      <div class="fieldGroup">
        <label for="pref-lang">
          {icon(Languages, 15)}
          {t("界面语言", "Language")}
        </label>
        <select
          id="pref-lang"
          class="select"
          aria-label="Language"
          value={lang}
          onChange={(e) =>
            setLang((e.currentTarget as HTMLSelectElement).value)
          }
        >
          <option value="zh">简体中文</option>
          <option value="en">English</option>
        </select>
      </div>
      <div class="fieldGroup">
        <label for="pref-accelerator">
          {icon(Download, 15)}
          {t("下载加速", "Download accelerator")}
        </label>
        <div class="inlineField" data-update-blocked={mirror.pending ? "true" : undefined}>
          <input
            id="pref-accelerator"
            {...textInput}
            class="input"
            type="search"
            list="acceleratorPresets"
            maxLength={256}
            placeholder={t(
              "留空不加速，选择或输入 https:// 加速地址",
              "Blank for direct, or select/enter an https:// URL",
            )}
            value={mirror.value}
            aria-invalid={mirror.failed ? "true" : undefined}
            onInput={(e) => mirror.change(e.currentTarget.value)}
            onBlur={mirror.flush}
            onKeyDown={(e) => { if (e.key === "Enter") mirror.flush(); }}
          />
          <datalist id="acceleratorPresets">
            {downloadAccelerators.map((prefix) => (
              <option key={prefix} value={prefix} />
            ))}
          </datalist>
        </div>
        <p class="loginHint">
          {t(
            "应用到所有 GitHub 下载链接",
            "Applies to all GitHub download links",
          )}
        </p>
        {mirror.failed === "storage" && (
          <p role="alert">{t("保存失败，请检查数据目录写入权限。", "Save failed. Check directory permissions.")}</p>
        )}
        {mirror.failed === "invalid" && (
          <p role="alert">
            {t(
              "请输入有效的 https:// 加速地址（不含账号密码或查询参数），或留空恢复直连。",
              "Enter a valid https:// mirror URL (no credentials or query), or leave blank.",
            )}
          </p>
        )}
      </div>
      <div class="fieldGroup">
        <label for="pref-login">
          {icon(Power, 15)}
          {t("开机自启动", "Launch at login")}
        </label>
        <select
          id="pref-login"
          class="select"
          value={loginItem?.enabled ? "enable" : "disable"}
          disabled={!launchAtLogin || !loginItem?.supported || loginPending}
          onChange={(e) => {
            const el = e.currentTarget as HTMLSelectElement;
            const command = el.value === "enable" ? "enable" : "disable";
            el.value = loginItem?.enabled ? "enable" : "disable";
            void sendLaunchAtLogin(command);
          }}
        >
          <option value="enable">{t("开启", "On")}</option>
          <option value="disable">{t("关闭", "Off")}</option>
        </select>
      </div>
      {(!launchAtLogin || loginItem?.requiresApproval || loginItem?.failed) && (
        <p class="loginHint">
          {!launchAtLogin
            ? t(
                "请在 macOS 客户端中设置开机自启动。",
                "Configure launch at login in the macOS app.",
              )
            : loginItem?.requiresApproval
              ? t(
                  "请在系统设置 → 通用 → 登录项中允许 Veil。",
                  "Allow Veil in System Settings → General → Login Items.",
                )
              : t(
                  "开机自启动设置失败，请确认应用已放入应用程序目录。",
                  "Failed to update login item. Make sure Veil is in Applications.",
                )}
        </p>
      )}
    </div>
  );
}
