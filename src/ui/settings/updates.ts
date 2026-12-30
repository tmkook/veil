import { useLayoutEffect, useRef, useState } from "hono/jsx/dom";
import { request } from "@/shared/ipc";
import type { Translate } from "../types";

type Status = {
  state: "idle" | "checking" | "downloading" | "ready" | "installing" | "failed";
  generation: number;
  automatic: boolean;
  configured: boolean;
  auto: boolean;
  progress: number;
};

async function updateRequest(path: string, body?: object) {
  const response = await request("/updates/" + path, body ? {
    method: "POST", body: JSON.stringify(body),
  } : {});
  if (!response.ok) throw Error("update-request");
  return response.json();
}

export function useReleaseCheck(
  version: string,
  t: Translate,
  setNotice: (text: string) => void,
) {
  const [status, setStatus] = useState<Status>();
  const [tag, setTag] = useState("");
  const [checking, setChecking] = useState(false);
  const [pending, setPending] = useState(false);
  const [installable, setInstallable] = useState(false);
  const phase = status?.state ?? "idle";
  const busy = phase !== "idle" && phase !== "failed";
  const ui = useRef({ t, setNotice });
  ui.current = { t, setNotice };

  useLayoutEffect(() => {
    let closed = false;
    let running = false;
    let again = false;
    let lastInput = Date.now();
    let failedGeneration = -1;
    let timer: ReturnType<typeof setTimeout>;
    function touch() { lastInput = Date.now(); }

    async function refresh() {
      if (closed) return;
      if (running) { again = true; return; }
      running = true;
      clearTimeout(timer);
      let delay = 0;
      try {
        let next: Status = await updateRequest("status");
        if (closed) return;
        // A tray notification may arrive while an editor is open or a user is typing.
        const blocked = document.querySelector("[data-update-blocked]") ||
          (next.automatic && (document.querySelector("dialog[open]") || Date.now() - lastInput < 30000));
        if (next.state === "ready" && !blocked) {
          next = await updateRequest("install", { generation: next.generation });
          if (closed) return;
        }
        setStatus(next);
        if (next.state === "failed" && !next.automatic && failedGeneration !== next.generation) {
          failedGeneration = next.generation;
          ui.current.setNotice(ui.current.t("更新失败，请稍后重试。", "Update failed. Please retry later."));
        }
        if (next.state === "downloading" || next.state === "checking") delay = 1000;
        if (next.state === "ready") delay = next.automatic ? 5000 : 1000;
      } catch {
        delay = 5000;
      } finally {
        running = false;
        if (!closed && (again || delay)) timer = setTimeout(refresh, again ? 0 : delay);
        again = false;
      }
    }
    window.addEventListener("veil:update", refresh);
    window.addEventListener("pointerdown", touch, true);
    window.addEventListener("keydown", touch, true);
    document.addEventListener("visibilitychange", refresh);
    void refresh();
    return () => {
      closed = true;
      clearTimeout(timer);
      window.removeEventListener("veil:update", refresh);
      window.removeEventListener("pointerdown", touch, true);
      window.removeEventListener("keydown", touch, true);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  async function send(command: "enable" | "disable" | "install") {
    if (pending) return;
    setPending(true);
    try {
      if (command === "install") await updateRequest("prepare", { tag });
      else await updateRequest("settings", { command });
      window.dispatchEvent(new Event("veil:update"));
    } catch {
      setNotice(t("无法更新设置或启动升级，请重试。", "Unable to save settings or start the update."));
    } finally {
      setPending(false);
    }
  }
  async function check() {
    if (checking || busy) return;
    setChecking(true);
    setNotice("");
    try {
      const release = await updateRequest("latest");
      setTag(release.available ? release.tag : "");
      setInstallable(release.installable === true);
      setNotice(release.available
        ? t("发现新版本 ", "New version ") + release.tag
        : t("当前已是最新版本 ", "Veil is up to date · ") + "v" + version);
    } catch {
      setNotice(t("检查更新失败，请稍后重试。", "Update check failed. Please try again later."));
    } finally {
      setChecking(false);
    }
  }
  const labels = {
    idle: "", failed: "", checking: t("检查中…", "Checking…"),
    downloading: t("下载中 ", "Downloading ") + (status?.progress ?? 0) + "%",
    ready: t("等待空闲", "Waiting for idle"),
    installing: t("安装中…", "Installing…"),
  };
  return { tag, checking, check, installable, phase, label: labels[phase], busy, status, pending, send };
}
