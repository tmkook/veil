import { useEffect, useLayoutEffect, useState } from "hono/jsx/dom";
import type { Translate } from "../types";

export function useReleaseCheck(
  version: string,
  t: Translate,
  setNotice: (text: string) => void,
) {
  const [tag, setTag] = useState("");
  const [checking, setChecking] = useState(false);
  const [windows, setWindows] = useState(false);
  const [phase, setPhase] = useState<
    "idle" | "downloading" | "ready" | "installing"
  >("idle");
  const [progress, setProgress] = useState(0);
  const busy = phase !== "idle";
  async function install() {
    if (busy) return;
    setProgress(0);
    setPhase("downloading");
    try {
      const res = await fetch("/updates/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag }),
      });
      if (!res.ok) throw Error();
    } catch {
      setPhase("idle");
      setNotice(
        t(
          "无法开始升级，请重试。",
          "Could not start the update. Please retry.",
        ),
      );
    }
  }
  useEffect(() => {
    if (!busy) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const start = Date.now();
    async function poll() {
      try {
        const commit =
          phase === "ready" && !document.querySelector("[data-update-blocked]");
        const res = await fetch(
          commit ? "/updates/install" : "/updates/status",
          {
            method: commit ? "POST" : "GET",
            signal: AbortSignal.timeout(5000),
          },
        );
        if (!res.ok) throw Error();
        const state = await res.json();
        if (cancelled) return;
        if (phase === "installing" && state.state === "idle") {
          location.reload();
          return;
        }
        if (state.state === "failed" || state.state === "idle") {
          setPhase("idle");
          setNotice(
            t(
              "升级失败，已保留旧版本。请稍后重试。",
              "Update failed. Please retry later.",
            ),
          );
          return;
        }
        setProgress(state.progress);
        setPhase(state.state);
      } catch {
        if (cancelled) return;
        if (phase !== "installing" || Date.now() - start > 180000) {
          setPhase("idle");
          setNotice(
            t(
              "更新服务连接中断，请重新打开 Veil。",
              "Connection lost. Reopen Veil.",
            ),
          );
          return;
        }
      }
      if (!cancelled) timer = setTimeout(poll, 800);
    }
    timer = setTimeout(poll, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [phase]);
  const label =
    phase === "downloading"
      ? t("下载中 ", "Downloading ") + progress + "%"
      : phase === "ready"
        ? t("等待空闲", "Waiting")
        : phase === "installing"
          ? t("安装中…", "Installing…")
          : "";
  async function check() {
    if (checking) return;
    setChecking(true);
    setNotice("");
    try {
      const response = await fetch("/updates/latest");
      if (!response.ok) throw Error();
      const release = await response.json();
      if (release.available) {
        setWindows(release.windows === true);
        setTag(release.tag);
        setNotice(t("发现新版本 ", "New version ") + release.tag);
      } else {
        setNotice(
          t("当前已是最新版本 ", "Veil is up to date · ") + "v" + version,
        );
      }
    } catch {
      setNotice(
        t(
          "检查更新失败，请稍后重试。",
          "Update check failed. Please try again later.",
        ),
      );
    } finally {
      setChecking(false);
    }
  }
  return { tag, checking, check, windows, install, phase, label, busy };
}

type UpdateStatus = {
  build: string;
  configured: boolean;
  failed: boolean;
  auto: boolean;
  last: number;
  checking: boolean;
  waiting: boolean;
};
type Command = "status" | `install:${string}` | "enable" | "disable";
type UpdateBridge = {
  postMessage: (command: Command) => Promise<UpdateStatus>;
};
const updater = (
  window as Window & {
    webkit?: { messageHandlers?: { appUpdates?: UpdateBridge } };
  }
).webkit?.messageHandlers?.appUpdates;

export function useUpdates() {
  const [status, setStatus] = useState<UpdateStatus>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  async function send(command: Command) {
    if (!updater) return;
    if (command !== "status") setPending(true);
    try {
      setStatus(await updater.postMessage(command));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  useLayoutEffect(() => {
    void send("status");
  }, []);
  useEffect(() => {
    if (!status?.checking && !status?.waiting) return;
    const timer = setTimeout(() => void send("status"), 1200);
    return () => clearTimeout(timer);
  }, [status]);
  return {
    status,
    failed,
    pending,
    send,
    initializing: Boolean(updater && !status && !failed),
  };
}
