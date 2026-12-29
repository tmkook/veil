/** @jsxImportSource hono/jsx/dom */
import { postJson } from "../api";
import { textInput } from "../components/text-input";
import type { Translate } from "../types";
import { usePoll } from "../hooks/use-poll";
import { useEffect, useState } from "hono/jsx/dom";
export function RemoteSettings({ t }: { t: Translate }) {
  const [remote, setRemote] = useState({
    capabilities: [] as readonly string[],
    state: "offline",
    configured: false,
    auto: false,
    pingMs: null as number | null,
    handledRequests: 0,
    lastError: "",
  });
  const [address, setAddress] = useState("");
  useEffect(() => localStorage.removeItem("remoteAddress"), []);
  const [remoteError, setRemoteError] = useState(false);
  const [pendingRemote, setPendingRemote] = useState(false);
  const connected = ["online", "connecting", "retrying"].includes(remote.state);
  const stateLabel: Record<string, string> = {
    online: t("已连接", "Connected"),
    connecting: t("连接中", "Connecting"),
    retrying: t("等待重连", "Reconnecting"),
    offline: t("未连接", "Offline"),
    failed: t("连接失败", "Connection failed"),
    unavailable: t("服务不可用", "Service unavailable"),
  };

  usePoll<typeof remote>(
    pendingRemote ? null : "/remote",
    (next) => setRemote(next),
    () => setRemote((old) => ({ ...old, state: "unavailable", pingMs: null })),
  );
  async function remoteAction(action: "connect" | "disconnect" | "auto") {
    const auto = action === "auto" ? !remote.auto : remote.auto;
    if (action === "connect" || (action === "auto" && auto && !connected)) {
      if (
        !confirm(
          t(
            "允许此服务器查看、创建、修改、打开、关闭和删除窗口，并运行已授权脚本？删除窗口会清除该窗口的本地登录数据。",
            "Allow this server to view, create, edit, open, close and delete profiles and run approved scripts? Deleting a profile also removes its local session data.",
          ),
        )
      )
        return;
    }
    setPendingRemote(true);
    try {
      const response = await postJson("/remote", { action, address, auto });
      if (!response.ok) throw Error();
      const next = (await response.json()) as typeof remote;
      setRemote(next);
      setAddress("");
      setRemoteError(false);
    } catch {
      setRemoteError(true);
    } finally {
      setPendingRemote(false);
    }
  }

  return (
    <div class="remotePanel">
      <div class="connectionStatus">
        <span>
          <i class={remote.state} />
          {stateLabel[remote.state]}
        </span>
        <span>
          {t("请求 ", "Reqs ")}
          <strong>{remote.handledRequests ?? 0}</strong>
        </span>
        <span>
          Ping{" "}
          <strong>
            {remote.pingMs === null ? "—" : remote.pingMs + " ms"}
          </strong>
        </span>
      </div>
      <div class="fieldGroup">
        <label for="remote-url-input">{t("服务器地址", "Server URL")}</label>
        <div class="inlineField">
          <input
            id="remote-url-input"
            {...textInput}
            class="input"
            type="text"
            autoComplete="off"
            name="remote-url"
            placeholder={
              remote.configured
                ? t("已保存，留空复用", "Saved, leave blank to reuse")
                : "wss://example.com/ws?key=xxx"
            }
            disabled={connected || pendingRemote}
            value={address}
            onInput={(e) => {
              const val = (e.currentTarget as HTMLInputElement).value;
              setAddress(val);
              setRemoteError(false);
            }}
          />
          <button
            type="button"
            class="btn primary"
            disabled={
              pendingRemote ||
              (!connected && !address.trim() && !remote.configured)
            }
            onClick={() => remoteAction(connected ? "disconnect" : "connect")}
          >
            {connected ? t("断开连接", "Disconnect") : t("连接", "Connect")}
          </button>
        </div>
      </div>
      <label class="autoRow">
        <span>{t("自动连接", "Auto-connect")}</span>
        <input
          type="checkbox"
          role="switch"
          class="autoSwitch"
          checked={remote.auto}
          disabled={
            pendingRemote ||
            (!address.trim() && !remote.configured && !remote.auto)
          }
          onClick={(e) => {
            e.preventDefault();
            remoteAction("auto");
          }}
        />
      </label>
      <p>
        {t(
          "服务器地址会持久化保存在本地；开启自动连接后，应用启动时将自动重连。",
          "Server URL is saved locally; enable auto-connect to reconnect automatically on startup.",
        )}
      </p>
      {remoteError && (
        <p role="alert">
          {t(
            "请检查地址及查询参数，确认配置目录可写。",
            "Check the URL, query parameters and local storage permissions.",
          )}
        </p>
      )}
    </div>
  );
}
