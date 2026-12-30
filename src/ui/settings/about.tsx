/** @jsxImportSource hono/jsx/dom */
import { Download, ExternalLink, RefreshCw } from "lucide";
import { icon } from "../components/icon";
import type { Translate } from "../types";

import type { useReleaseCheck } from "./updates";
const DEFAULT_PROJECT_URL = "https://github.com/tmkook/veil";

export function About({
  release,
  version,
  projectUrl,
  t,
}: {
  release: ReturnType<typeof useReleaseCheck>;
  version: string;
  projectUrl?: string;
  t: Translate;
}) {
  const { status, pending, send } = release;
  const repoBase = (projectUrl || DEFAULT_PROJECT_URL).replace(/\/+$/, "");
  const projectLinks = [
    { label: t("项目主页", "Homepage"), url: repoBase },
    { label: t("问题反馈", "Issues"), url: `${repoBase}/issues` },
    { label: t("交流社区", "Community"), url: `${repoBase}/discussions` },
  ];

  const { tag, checking, check } = release;
  const disabled = release.busy || checking || pending;
  const updateLabel = t("立即更新", "Update now");
  return (
    <div class="appUpdates">
      <div class="appVersion">
        <div class="appVersionTop">
          <span class="logo">
            <img src="/icon.png" alt="Veil" />
          </span>
          <div class="appVersionMeta">
            <strong>
              Veil - v{version}
            </strong>
            <div class="aboutInlineLinks">
              {projectLinks.map((item) => (
                <a
                  key={item.url}
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {item.label}
                  {icon(ExternalLink, 12)}
                </a>
              ))}
            </div>
          </div>
          {tag && !release.installable && !release.busy ? (
            <a
              class="btn primary"
              role="button"
              href={DEFAULT_PROJECT_URL + "/releases/tag/" + tag}
              target="_blank"
              rel="noreferrer"
            >
              {icon(Download)}
              {updateLabel}
            </a>
          ) : (
            <button
              class="btn primary"
              disabled={disabled}
              onClick={() =>
                void (!tag ? check() : send("install"))
              }
            >
              {icon(tag ? Download : RefreshCw)}
              {release.label ||
                (checking
                  ? t("检查中…", "Checking…")
                  : tag
                    ? updateLabel
                    : t("检查更新", "Check for updates"))}
            </button>
          )}
        </div>
        <p class="aboutIntro">
          {t(
            "Veil 是一款多窗口指纹浏览器工作台。每个窗口均拥有独立的设备指纹、代理配置与本地登录会话，内置多个反检测内核热管理、JavaScript 脚本自动化与远程控制能力。",
            "Veil is a multi-profile anti-detect browser studio. Each profile runs with isolated device fingerprints, proxy settings, and persistent sessions, paired with multi-engine kernel management, JavaScript automation, and remote control.",
          )}
        </p>
      </div>
      {release.phase === "ready" && (
        <p>
          {t(
            "请保存修改并关闭设置和浏览器窗口，任务结束后将自动安装并重启。",
            "Save your changes and close settings and profiles. Veil will restart when tasks finish.",
          )}
        </p>
      )}
      {release.phase === "failed" && status?.automatic && (
        <p role="alert">{t("自动更新失败，30 分钟后重试。", "Auto-update failed. Retrying in 30 minutes.")}</p>
      )}
      <div>
        <label class="autoRow">
          {t("自动检查并安装更新", "Check for and install updates automatically")}
          <input
            type="checkbox"
            role="switch"
            class="autoSwitch"
            checked={status?.auto ?? false}
            disabled={!status?.configured || pending || release.phase === "installing"}
            onChange={(e) =>
              send(
                (e.currentTarget as HTMLInputElement).checked
                  ? "enable"
                  : "disable",
              )
            }
          />
        </label>
        <small>
          {status?.configured
            ? t("启动后及每 6 小时检查一次，空闲时自动安装并重启。", "Checks on startup and every 6 hours. Installs and restarts when idle.")
            : t("当前构建未配置更新签名公钥，请手动更新。", "No update verification key configured. Update manually.")}
        </small>
      </div>
    </div>
  );
}
