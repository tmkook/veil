import { test, expect } from "bun:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { deviceId, deriveDeviceId, localDevice } from "@/remote/device";
import { Runtime } from "@/core/runtime";
import { Profiles } from "@/core/profiles";
import { RemoteConnection } from "@/remote/connection";

test("设备 ID 在空目录中可复现，忽略 UUID 格式、拒绝占位符，系统探测失败时使用缓存", () => {
  const one = mkdtempSync(join(tmpdir(), "veil-device-"));
  const two = mkdtempSync(join(tmpdir(), "veil-device-"));
  try {
    const uuid = "59D16C43-036C-4BFD-A3A3-D9C9762D2162";
    const id = deriveDeviceId(uuid);
    expect(id).toMatch(/^[a-f0-9-]{14}8[a-f0-9-]{21}$/);
    expect(id).not.toBe(uuid.toLowerCase());
    expect(deriveDeviceId(uuid.replaceAll("-", "").toLowerCase())).toBe(id);
    for (const invalid of ["", "incorrect", "0".repeat(32), "F".repeat(32)])
      expect(deriveDeviceId(invalid)).toBe("");
    expect(deviceId(one, id)).toBe(deviceId(two, id));
    expect(deviceId(one, "")).toBe(id);
    expect(readFileSync(join(one, "device-id"), "utf8")).toBe(id);
    const other = deriveDeviceId(uuid.replace("59", "58"));
    expect(other).not.toBe(id);
    expect(deviceId(one, other)).toBe(other);
  } finally {
    for (const dir of [one, two]) rmSync(dir, { recursive: true, force: true });
  }
});

test("无系统标识时固定本地 UUID，损坏时不静默换号", () => {
  const dir = mkdtempSync(join(tmpdir(), "veil-random-"));
  try {
    const id = deviceId(dir, "");
    expect(id[14]).toBe("4");
    expect(deviceId(dir, "")).toBe(id);
    writeFileSync(join(dir, "device-id"), "bad");
    expect(() => deviceId(dir, "")).toThrow("invalid_device_id");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("设备改名、恢复自动名称和重启不改变 ID", async () => {
  const dir = mkdtempSync(join(tmpdir(), "veil-name-"));
  const runtime = new Runtime(new Profiles(dir));
  let remote = new RemoteConnection(runtime);
  try {
    const before = remote.status();
    expect(before.deviceName).toBe(localDevice().defaultName);
    expect(before.deviceId).toBeTruthy();
    remote.setDeviceName(" 门店 1 ");
    expect(() => remote.setDeviceName("x".repeat(129))).toThrow();
    expect(() => remote.setDeviceName("a\nb")).toThrow();
    remote.dispose();
    remote = new RemoteConnection(runtime);
    remote.start();
    expect(remote.status()).toMatchObject({
      deviceName: "门店 1",
      deviceId: before.deviceId,
    });
    remote.setDeviceName("");
    expect(remote.status()).toMatchObject({
      deviceName: before.deviceName,
      deviceId: before.deviceId,
    });
  } finally {
    remote.dispose();
    await runtime.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
});
