/** @jsxImportSource hono/jsx/dom */
import { request as fetch } from "@/shared/ipc";
import { postJson } from "../api";
import { textInput } from "../components/text-input";
import { Download, Play, RefreshCw, X } from "lucide";
import type { Translate } from "../types";
import type { Snapshot } from "@/shared/contracts";
import { icon } from "../components/icon";
import { useState } from "hono/jsx/dom";

type EngineList = Snapshot["engines"];

export function EngineSettings({
  engines,
  t,
  syncEngines,
  setNotice,
}: {
  engines: EngineList;
  t: Translate;
  syncEngines: (next: EngineList, replace?: string) => void;
  setNotice: (message: string) => void;
}) {
  const [engineError, setEngineError] = useState("");
  const [manifestInput, setManifestInput] = useState(engines.manifestUrl || "");
  const [checkingUpdates, setCheckingUpdates] = useState(false);

  async function checkRemoteEngines(customUrl?: string) {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    setEngineError("");
    try {
      const res = await postJson(
        "/engines/check",
        customUrl !== undefined ? { manifestUrl: customUrl } : {},
      );
      if (!res.ok) throw Error();
      const next = (await res.json()) as Snapshot["engines"];
      syncEngines(next);
      setManifestInput(next.manifestUrl || "");
      setNotice(t("已同步远程内核版本清单", "Engine catalog updated"));
    } catch {
      setEngineError(
        t(
          "远程版本检查失败，请确认更新源为有效 HTTPS 地址或检查网络。",
          "Update check failed. Verify the HTTPS manifest URL and network.",
        ),
      );
    } finally {
      setCheckingUpdates(false);
    }
  }

  const [trialBusy, setTrialBusy] = useState("");
  async function manageEngine(action: string, key: string) {
    if (action === "trial") setTrialBusy(key);
    if (
      action === "uninstall" &&
      !confirm(
        t(
          "确认卸载这个版本？本地会话将保留。",
          "Uninstall this build? Session data will be kept.",
        ),
      )
    )
      return;
    setEngineError("");
    try {
      const response = await postJson("/engines", { action, id: key });
      if (!response.ok) {
        if (action === "cancel") {
          const fresh = await fetch("/engines");
          if (fresh.ok) syncEngines(await fresh.json());
          return;
        }
        throw Error();
      }
      const next = await response.json();
      syncEngines(next, action === "default" ? engines.preferred : undefined);
    } catch {
      setEngineError(
        action === "trial"
          ? t(
              "启动失败，请检查内核安装状态。",
              "Launch failed. Check the installation.",
            )
          : action === "update"
            ? t(
                "更新失败，请先关闭正在使用该内核的窗口。",
                "Update failed. Close active windows using this engine first.",
              )
            : t(
                "操作失败，请检查引用和安装状态。",
                "Operation failed. Check profile references and installation status.",
              ),
      );
    } finally {
      setTrialBusy("");
    }
  }

  const formatLabel = (fmt?: string) => (fmt ? fmt.toUpperCase() : "NATIVE");
  return (
    <div>
      <div class="platformBanner">
        <div class="platformMeta">
          <span>
            {t("当前宿主架构：", "Host target: ")}
            <strong>{engines.platform}</strong>
          </span>
          {engines.checkedAt && (
            <span class="platformTime">
              {t("最近同步：", "Last checked: ")}
              {new Date(engines.checkedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
        <button
          type="button"
          class="btn"
          data-variant="outline"
          disabled={
            checkingUpdates || Boolean(engines.job && !engines.job.error)
          }
          onClick={() => checkRemoteEngines()}
        >
          {icon(RefreshCw, 14)}
          {checkingUpdates
            ? t("检查中...", "Checking...")
            : t("检查内核更新", "Check updates")}
        </button>
      </div>
      {!engines.entries.length && (
        <p role="alert">
          {t(
            "当前系统暂无可用的指纹内核。",
            "No fingerprint engines are available on this platform.",
          )}
        </p>
      )}
      {engines.entries.map((e) => {
        const locked = engines.preferred === e.id || !!e.refs;
        const pending = engines.job && !engines.job.error;
        const activeJob =
          pending && engines.job?.id === e.id ? engines.job : null;
        return (
          <div key={e.id} class="engineCard">
            <div class="engineRow">
              <div>
                <div class="engineTitleLine">
                  <strong>
                    {e.id === "cloakbrowser"
                      ? t("CloakBrowser 免费版", "CloakBrowser Free")
                      : e.name}
                  </strong>
                  <small>{e.version}</small>
                  <span class="pkgTag">{formatLabel(e.format)}</span>
                  {e.updateAvailable && (
                    <span class="updateTag">
                      {t("可更新至 ", "Update ")}
                      {e.latestVersion}
                    </span>
                  )}
                </div>
                <p>
                  {e.installed
                    ? t("已安装", "Installed")
                    : t("未安装", "Not installed")}
                  {!!e.refs && " · " + e.refs + t(" 个窗口", " profiles")}
                  {e.ready &&
                    engines.preferred === e.id &&
                    t(" · 默认", " · Default")}
                </p>
              </div>
              <div>
                {e.updateAvailable &&
                  (activeJob?.action === "update" ? (
                    <>
                      <small>{activeJob.progress}%</small>
                      <button
                        type="button"
                        class="btn"
                        data-variant="outline"
                        onClick={() => manageEngine("cancel", e.id)}
                      >
                        {icon(X, 14)}
                        {t("取消", "Cancel")}
                      </button>
                    </>
                  ) : (
                    <button
                      class="btn primary"
                      disabled={!!pending || e.running}
                      onClick={() => manageEngine("update", e.id)}
                    >
                      {icon(RefreshCw, 13)}
                      {t("更新内核", "Update")}
                    </button>
                  ))}
                {e.ready && engines.preferred !== e.id && (
                  <button
                    class="btn"
                    data-variant="outline"
                    disabled={!!pending}
                    onClick={() => manageEngine("default", e.id)}
                  >
                    {t("设为默认", "Set default")}
                  </button>
                )}
                {e.installed ? (
                  <button
                    class="btn danger"
                    data-variant="ghost"
                    disabled={locked || !!pending || e.running}
                    onClick={() => manageEngine("uninstall", e.id)}
                  >
                    {t("卸载", "Remove")}
                  </button>
                ) : activeJob ? (
                  <>
                    <small>{activeJob.progress}%</small>
                    <button
                      type="button"
                      class="btn"
                      data-variant="outline"
                      onClick={() => manageEngine("cancel", e.id)}
                    >
                      {icon(X, 14)}
                      {t("取消", "Cancel")}
                    </button>
                  </>
                ) : (
                  <button
                    class="btn"
                    data-variant="outline"
                    disabled={!!pending}
                    onClick={() => manageEngine("install", e.id)}
                  >
                    {icon(Download)}
                    {t("下载", "Download")}
                  </button>
                )}
                {e.ready && (
                  <button
                    class="btn"
                    data-variant="outline"
                    disabled={!!trialBusy || !!pending}
                    onClick={() => manageEngine("trial", e.id)}
                  >
                    {icon(Play, 14)}
                    {trialBusy === e.id
                      ? t("启动中", "Starting")
                      : e.running
                        ? t("显示窗口", "Show window")
                        : t("运行", "Run")}
                  </button>
                )}
              </div>
            </div>
            {activeJob && (
              <div class="progressBar">
                <span style={`width:${Math.max(4, activeJob.progress)}%`} />
              </div>
            )}
          </div>
        );
      })}
      <details class="manifestBox">
        <summary>
          {t(
            "自定义内核更新源",
            "Custom remote manifest URL (optional, blank uses official upstream)",
          )}
        </summary>
        <div class="manifestRow">
          <input
            {...textInput}
            class="input"
            name="manifestUrl"
            placeholder="https://mirror.example.com/engines-manifest.json"
            value={manifestInput}
            onInput={(e) =>
              setManifestInput((e.currentTarget as HTMLInputElement).value)
            }
          />
          <button
            type="button"
            class="btn"
            data-variant="outline"
            disabled={checkingUpdates}
            onClick={() => checkRemoteEngines(manifestInput)}
          >
            {t("保存并同步", "Save & sync")}
          </button>
        </div>
      </details>
      {(engineError || engines.job?.error) && (
        <p role="alert">
          {engineError ||
            (engines.job?.message === "engine-tls"
              ? t("下载服务器 TLS 验证失败，请检查系统时间、系统证书更新和代理设置。",
                  "TLS verification failed. Check your clock, system certificate updates and proxy settings.")
              : engines.job?.message === "engine-7zip-required"
              ? t(
                  "请安装 7-Zip 并检查内核安装包后重试。",
                  "Install 7-Zip and check the downloaded installer.",
                )
              : t(
                  "下载或启动检查失败，请检查网络和系统兼容性后重试。",
                  "Download or launch check failed. Check network and OS compatibility.",
                ))}
        </p>
      )}
    </div>
  );
}
