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
    address: null as string | null,
    auto: false,
    deviceId: "",
    deviceIdSource: "",
    deviceName: "",
    defaultDeviceName: "",
    customDeviceName: "",
    pingMs: null as number | null,
    handledRequests: 0,
    lastError: "",
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [addressDraft, setAddressDraft] = useState<string | null>(null);
  const address = addressDraft ?? remote.address ?? "";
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
    pendingRemote
      ? null
      : remote.address === null
        ? "/remote/settings"
        : "/remote",
    (next) => setRemote((old) => ({ ...old, ...next })),
    () => setRemote((old) => ({ ...old, state: "unavailable", pingMs: null })),
  );
  const editedName = draft?.trim();
  const deviceName = editedName === remote.defaultDeviceName ? "" : editedName;
  async function remoteAction(
    action: "connect" | "disconnect" | "auto" | "rename",
  ) {
    const auto = action === "auto" ? !remote.auto : remote.auto;
    if (action === "connect" || (action === "auto" && auto && !connected)) {
      if (
        !confirm(
          t(
            "连接后将发送设备名称和设备 ID。允许此服务器查看、创建、修改、打开、关闭和删除窗口，为新窗口设置启动网址和代理，并运行已授权脚本？删除窗口会清除该窗口的本地登录数据。",
            "Connecting shares the device name and ID. Allow this server to view, create, edit, open, close and delete profiles, configure start URLs and proxies for new profiles and run approved scripts? Deleting a profile also removes its local session data.",
          ),
        )
      )
        return;
    }
    setPendingRemote(true);
    try {
      const response = await postJson("/remote", {
        action,
        address: action === "rename" ? undefined : (addressDraft ?? ""),
        auto,
        deviceName,
      });
      if (!response.ok) throw Error();
      const next = (await response.json()) as typeof remote;
      setRemote((old) => ({ ...old, ...next }));
      if (action === "connect" || (action === "auto" && auto))
        setAddressDraft(null);
      if (action !== "disconnect") setDraft(null);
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
        <label for="remote-device-name">{t("设备名称", "Device name")}</label>
        <div class="inlineField">
          <input
            id="remote-device-name"
            name="remote-device-name"
            {...textInput}
            class="input"
            type="text"
            autoComplete="off"
            maxLength={128}
            disabled={pendingRemote || !remote.deviceId}
            value={draft ?? remote.deviceName}
            placeholder={remote.defaultDeviceName}
            onInput={(e) => {
              setDraft((e.currentTarget as HTMLInputElement).value);
              setRemoteError(false);
            }}
          />
          <button
            type="button"
            class="btn"
            data-variant="outline"
            disabled={
              pendingRemote ||
              draft === null ||
              deviceName === remote.customDeviceName
            }
            onClick={() => remoteAction("rename")}
          >
            {t("保存", "Save")}
          </button>
        </div>
        <small class="remoteDeviceId">
          {t("设备 ID", "Device ID")} · {remote.deviceId || "—"}
          {remote.deviceId &&
            remote.deviceIdSource === "local" &&
            t(
              "（本地生成，清除数据后会变化）",
              " (local, resets if data is cleared)",
            )}
          {remote.deviceId &&
            remote.deviceIdSource === "cached" &&
            t("（已缓存）", " (cached)")}
        </small>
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
            placeholder="wss://example.com/ws?key=xxx"
            readOnly={connected || pendingRemote}
            value={address}
            onInput={(e) => {
              const val = (e.currentTarget as HTMLInputElement).value;
              setAddressDraft(val);
              setRemoteError(false);
            }}
          />
          <button
            type="button"
            class="btn primary"
            disabled={
              pendingRemote ||
              (!connected && (!remote.deviceId || !address.trim()))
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
            !remote.deviceId ||
            (!address.trim() && !remote.auto)
          }
          onClick={(e) => {
            e.preventDefault();
            remoteAction("auto");
          }}
        />
      </label>
      <p>
        {t(
          "清空名称并保存可恢复自动命名。连接时会发送设备名称和 ID。开启自动连接后，应用启动时将自动重连。",
          "Clear and save to restore the default name. Connections share the device name and ID. Auto-connect reconnects on startup.",
        )}
      </p>
      {remote.lastError === "tls_error" && (
        <p role="alert">
          {t(
            "远程服务器 TLS 连接失败，请检查服务器证书、系统时间及代理设置。",
            "TLS connection failed. Check the server certificate, system clock and proxy settings.",
          )}
        </p>
      )}
      {remote.lastError === "invalid_device_id" && (
        <p role="alert">
          {t(
            "无法读取或保存设备 ID，请检查数据目录中的 device-id 文件。",
            "Cannot load or save the device ID. Check device-id in the data directory.",
          )}
        </p>
      )}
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
