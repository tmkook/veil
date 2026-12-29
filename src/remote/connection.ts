import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { ownerKey, type Runtime, type TaskRecord } from "@/core/runtime";
import {
  errorCode,
  taskView,
  protocolError,
  REMOTE_CAPABILITIES,
} from "./protocol";
import { dispatch } from "./dispatcher";
import { customDeviceName, localDevice, deviceId } from "./device";
type State = "offline" | "connecting" | "online" | "retrying" | "failed";
function endpoint(raw: string) {
  const url = new URL(raw);
  const loopback =
    url.protocol === "ws:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "wss:" && !loopback) ||
    url.username ||
    url.password ||
    url.hash ||
    !Array.from(url.searchParams).some(
      ([key, value]) => key.trim() && value.trim(),
    )
  )
    throw Error("remote-url");
  return url.href;
}

const MAX_DEDUP = 256;
type Reply =
  | { ok: true; result: unknown }
  | { ok: false; error: ReturnType<typeof protocolError> };
function error(code: string): Reply {
  return { ok: false, error: protocolError(code) };
}
function canonical(value: unknown, depth = 0): unknown {
  if (depth > 64) throw Error("invalid_request");
  if (Array.isArray(value))
    return value.map((item) => canonical(item, depth + 1));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(Reflect.get(value, key), depth + 1)]),
  );
}

export class RemoteConnection {
  private owner = Symbol("controller");
  private readonly awaitingAck = new Map<string, TaskRecord[]>();
  private socket?: Bun.WebSocket;
  private address = "";
  private readonly defaultName = localDevice().defaultName;
  private name = "";
  private id = "";
  private auto = false;
  private pingMs: number | null = null;
  private state: State = "offline";
  private timer?: ReturnType<typeof setTimeout>;
  private attempts = 0;
  private connectedAt: string | null = null;
  private handledRequests = 0;
  private lastError = "";
  private readonly file: string;
  private readonly dedup = new Map<
    string,
    { digest: string; promise: Promise<Reply>; pending: boolean }
  >();
  private unsubscribeTasks?: () => void;

  constructor(private runtime: Runtime) {
    this.file = join(runtime.store.root, "remote.json");
    try {
      this.id = deviceId(runtime.store.root, localDevice().platformId);
    } catch {
      this.state = "failed";
      this.lastError = "invalid_device_id";
    }
    this.unsubscribeTasks = runtime.onTaskUpdate((task) => {
      if (task[ownerKey] !== this.owner || this.state !== "online") return;
      const buffer = task.requestId && this.awaitingAck.get(task.requestId);
      if (buffer) buffer.push(task);
      else this.pushTask(task);
    });
  }

  private pushTask(task: TaskRecord) {
    if (this.socket?.readyState === 1 && task[ownerKey] === this.owner)
      this.socket.send(
        JSON.stringify({ event: "task.updated", task: taskView(task) }),
      );
  }

  private changeAddress(address: string) {
    if (address !== this.address) {
      this.owner = Symbol("controller");
      this.dedup.clear();
      this.address = address;
    }
  }

  private sendDevice() {
    if (this.socket?.readyState === 1 && this.state === "online") {
      this.socket.send(
        JSON.stringify({
          event: "device.info",
          deviceId: this.id,
          deviceName: this.name || this.defaultName,
        }),
      );
    }
  }

  setDeviceName(value: string) {
    const name = customDeviceName(value);
    if (name === this.name) return;
    this.persist(this.address, this.auto, name);
    this.sendDevice();
  }

  status() {
    return {
      capabilities: REMOTE_CAPABILITIES,
      state: this.state,
      address: this.address,
      deviceName: this.name || this.defaultName,
      defaultDeviceName: this.defaultName,
      customDeviceName: this.name,
      deviceId: this.id,
      deviceIdSource: localDevice().platformId
        ? "system"
        : this.id[14] === "8"
          ? "cached"
          : "local",
      auto: this.auto,
      pingMs: this.pingMs,
      connectedAt: this.connectedAt,
      handledRequests: this.handledRequests,
      lastError: this.lastError,
    };
  }

  start() {
    if (!this.id || !existsSync(this.file)) return;
    try {
      const saved = JSON.parse(readFileSync(this.file, "utf8")) as {
        address?: string;
        deviceName?: string;
        auto?: boolean;
      };
      this.name = customDeviceName(saved.deviceName ?? "");
      this.changeAddress(saved.address ? endpoint(saved.address) : "");
      this.auto = Boolean(this.address && saved.auto === true);
      if (this.auto) this.open();
    } catch {
      this.state = "failed";
      this.lastError = "invalid_saved_url";
    }
  }

  private persist(address: string, auto: boolean, name = this.name) {
    if (!this.id) throw Error("invalid_device_id");
    if (address || name) {
      const tmp = this.file + "." + crypto.randomUUID();
      try {
        writeFileSync(
          tmp,
          JSON.stringify({ address, auto, deviceName: name }),
          {
            mode: 0o600,
            flag: "wx",
          },
        );
        renameSync(tmp, this.file);
      } finally {
        rmSync(tmp, { force: true });
      }
    } else rmSync(this.file, { force: true });
    this.auto = auto;
    this.name = name;
  }

  connect(raw: string, auto = false, name = this.name) {
    const address = endpoint(raw.trim() || this.address);
    this.persist(address, auto, customDeviceName(name));
    this.changeAddress(address);
    this.attempts = 0;
    this.lastError = "";
    this.open();
  }

  setAuto(enabled: boolean, raw: string, name = this.name) {
    if (enabled && (!this.address || raw.trim() || !this.socket)) {
      this.connect(raw, true, name);
      return;
    }
    const previous = this.name;
    this.persist(this.address, enabled, customDeviceName(name));
    if (previous !== this.name) this.sendDevice();
    if (!enabled && this.state === "retrying") this.stop();
  }

  disconnect() {
    this.persist(this.address, false);
    this.stop();
  }

  // Service shutdown preserves the explicit startup preference.
  stop() {
    clearTimeout(this.timer);
    this.awaitingAck.clear();
    const ws = this.socket;
    this.socket = undefined;
    this.state = "offline";
    this.pingMs = null;
    this.connectedAt = null;
    ws?.close();
  }

  dispose() {
    this.stop();
    this.unsubscribeTasks?.();
  }

  private retry(reason = "connection_closed") {
    this.lastError = reason;
    this.stop();
    if (!this.auto) {
      this.state = "failed";
      return;
    }
    this.state = "retrying";
    const delay = Math.min(30000, 1000 * 2 ** this.attempts++);
    this.timer = setTimeout(() => this.open(), delay);
  }

  private async rememberRequest(
    id: string,
    cmd: Record<string, unknown>,
    factory: () => Promise<Reply>,
  ) {
    let digest: string;
    try {
      digest = new Bun.CryptoHasher("sha256")
        .update(JSON.stringify(canonical(cmd)))
        .digest("hex");
    } catch {
      return error("invalid_request");
    }
    const existing = this.dedup.get(id);
    if (existing) {
      if (existing.digest !== digest) return error("request_conflict");
      const reply = await existing.promise;
      if (cmd.op !== "task.submit" || !reply.ok) return reply;
      const task = this.runtime.getTask((reply.result as TaskRecord).taskId);
      return task && task[ownerKey] === this.owner
        ? ({ ok: true, result: taskView(task) } as Reply)
        : error("task_not_found");
    }
    if (this.dedup.size >= MAX_DEDUP) {
      const oldest = [...this.dedup].find(([, v]) => !v.pending);
      if (!oldest) return error("busy");
      this.dedup.delete(oldest[0]);
    }
    const entry = { digest, promise: factory(), pending: true };
    this.dedup.set(id, entry);
    void entry.promise.finally(() => {
      entry.pending = false;
    });
    return entry.promise;
  }
  private open() {
    this.stop();
    this.state = "connecting";
    let ws: Bun.WebSocket;
    try {
      ws = this.socket = new WebSocket(
        this.address,
      ) as unknown as Bun.WebSocket;
    } catch {
      this.retry("connect_error");
      return;
    }
    const fail = (reason = "connection_lost") => {
      if (ws === this.socket) this.retry(reason);
    };
    this.timer = setTimeout(() => fail("handshake_timeout"), 10000);
    ws.onclose = () => fail("closed");
    ws.onerror = () => fail("socket_error");
    ws.binaryType = "arraybuffer";
    let sent = 0;
    let nonce = "";
    const ping = () => {
      if (ws !== this.socket || ws.readyState !== 1) return;
      clearTimeout(this.timer);
      nonce = crypto.randomUUID();
      sent = performance.now();
      this.timer = setTimeout(() => fail("pong_timeout"), 10000);
      try {
        ws.ping(nonce);
      } catch {
        fail("ping_failed");
      }
    };
    ws.addEventListener("pong", (event) => {
      if (
        ws !== this.socket ||
        !nonce ||
        Buffer.from(event.data).toString() !== nonce
      )
        return;
      nonce = "";
      this.pingMs = Math.round((performance.now() - sent) * 10) / 10;
      this.attempts = 0;
      clearTimeout(this.timer);
      this.timer = setTimeout(ping, 5000);
    });
    ws.onopen = () => {
      if (this.socket !== ws) return;
      this.state = "online";
      this.connectedAt = new Date().toISOString();
      this.lastError = "";
      try {
        this.sendDevice();
      } catch {
        fail("device_info_failed");
        return;
      }
      ping();
    };
    ws.onmessage = async (event) => {
      if (this.socket !== ws || this.state !== "online") return;
      let cmd: Record<string, unknown>;
      try {
        if (
          (typeof event.data === "string"
            ? Buffer.byteLength(event.data)
            : event.data.byteLength) > 65536
        )
          throw Error();
        cmd = JSON.parse(
          typeof event.data === "string"
            ? event.data
            : Buffer.from(event.data).toString(),
        );
      } catch {
        fail("invalid_json");
        return;
      }
      if (!cmd || typeof cmd !== "object" || Array.isArray(cmd)) {
        ws.send(
          JSON.stringify({ requestId: null, ...error("invalid_request") }),
        );
        return;
      }
      if (cmd.op === "welcome" && cmd.ok === false) {
        fail("unauthorized");
        return;
      }
      if (cmd.op === "welcome") return;
      if (
        typeof cmd.requestId !== "string" ||
        cmd.requestId.length > 128 ||
        !cmd.requestId.trim()
      ) {
        ws.send(
          JSON.stringify({ requestId: null, ...error("invalid_request") }),
        );
        return;
      }
      const requestId = cmd.requestId;
      let buffered: TaskRecord[] | undefined;

      const responseBody = await this.rememberRequest(
        requestId,
        cmd,
        async () => {
          this.handledRequests++;
          // A fast task can finish before dispatch returns its acknowledgement.
          if (cmd.op === "task.submit") {
            buffered = [];
            this.awaitingAck.set(requestId, buffered);
          }
          try {
            const result = await dispatch(
              this.runtime,
              cmd as Parameters<typeof dispatch>[1],
              this.owner,
            );
            return { ok: true, result };
          } catch (err) {
            return error(errorCode(err));
          }
        },
      );

      if (ws === this.socket && ws.readyState === 1) {
        if (buffered) this.awaitingAck.delete(requestId);
        ws.send(JSON.stringify({ requestId, ...responseBody }));
        if (buffered) for (const task of buffered) this.pushTask(task);
      }
    };
  }
}
