import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { hostname, machine } from "node:os";
import { join } from "node:path";

function read(command: string, ...args: string[]) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      timeout: process.platform === "win32" ? 4000 : 1000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

// Domain-separated UUIDv8. Neither the platform identifier nor the computer name
// is persisted as part of the ID. Formatting differences must not rotate it.
export function deriveDeviceId(value: string) {
  const uuid = value.trim().toLowerCase().replaceAll("-", "");
  if (!/^[a-f0-9]{32}$/.test(uuid) || /^(0{32}|f{32})$/.test(uuid)) return "";
  const bytes = createHash("sha256")
    .update("local.veil.desktop/device/v1\0" + uuid)
    .digest();
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  return bytes
    .subarray(0, 16)
    .toString("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

function detect() {
  let name = hostname();
  let system: string = process.platform;
  let model = "";
  let uuid = "";
  if (process.platform === "darwin") {
    name = read("/usr/sbin/scutil", "--get", "ComputerName") || name;
    system = "macOS";
    model = read("/usr/sbin/sysctl", "-n", "hw.model");
    uuid =
      read("/usr/sbin/ioreg", "-rd1", "-c", "IOPlatformExpertDevice").match(
        /"IOPlatformUUID"\s*=\s*"([^"]+)"/,
      )?.[1] || "";
  } else if (process.platform === "win32") {
    system = "Windows";
    const powershell = join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const result = read(
      powershell,
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_ComputerSystemProduct -Property UUID,Name | Select-Object -First 1 UUID,Name | ConvertTo-Json -Compress",
    );
    if (result) {
      try {
        const info = JSON.parse(result);
        if (typeof info.UUID === "string") uuid = info.UUID;
        if (typeof info.Name === "string") model = info.Name.trim();
      } catch {}
    }
    if (
      /^(system product name|default string|to be filled by o\.e\.m\.)$/i.test(
        model,
      )
    )
      model = "";
  } else if (process.platform === "linux") {
    system = "Linux";
    try {
      model = readFileSync("/sys/class/dmi/id/product_name", "utf8").trim();
    } catch {}
    try {
      uuid = readFileSync("/etc/machine-id", "utf8");
    } catch {}
  }
  const defaultName = [name || "Veil", system, model || machine()]
    .map((s) => s.replace(/\s+/g, " ").trim().slice(0, 58))
    .join("-");
  return { defaultName, platformId: deriveDeviceId(uuid) };
}

let cached: ReturnType<typeof detect> | undefined;
export function localDevice() {
  return (cached ??= detect());
}

export function customDeviceName(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 128 ||
    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
  )
    throw Error("invalid_device_name");
  return value.trim();
}

// Retain the derived ID through temporary probe failures. A copied data
// directory on another machine must use the new machine's own ID.
export function deviceId(root: string, platformId: string) {
  const file = join(root, "device-id");
  const previous = existsSync(file) ? readFileSync(file, "utf8").trim() : null;
  if (platformId) {
    if (previous !== platformId) {
      const tmp = file + "." + crypto.randomUUID();
      try {
        writeFileSync(tmp, platformId, { flag: "wx", mode: 0o600 });
        renameSync(tmp, file);
      } finally {
        rmSync(tmp, { force: true });
      }
    }
    return platformId;
  }
  if (previous === null) {
    try {
      writeFileSync(file, crypto.randomUUID(), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const id = previous ?? readFileSync(file, "utf8").trim();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[48][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      id,
    )
  )
    throw Error("invalid_device_id");
  return id;
}
