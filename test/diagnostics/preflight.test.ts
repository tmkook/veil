import {
  checkHttpsTls,
  WINDOWS_ROOT_CERT_FIX_COMMAND,
} from "@/diagnostics/tls";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkBrowserEngine,
  checkOsVersion,
  checkStorageWritable,
  checkSystemClock,
  parseMacOsMajor,
  parseWindowsBuild,
  runPreflight,
  type EngineList,
} from "@/diagnostics/preflight";

const readyEngines: EngineList = {
  platform: "darwin-arm64",
  preferred: "cloakbrowser",
  entries: [{ id: "cloakbrowser", name: "CloakBrowser", ready: true }],
};

const emptyEngines: EngineList = {
  platform: "win32-x64",
  preferred: "cloakbrowser",
  entries: [{ id: "cloakbrowser", name: "CloakBrowser", ready: false }],
};

test("操作系统版本号解析与最低版本校验", () => {
  expect(parseWindowsBuild("10.0.22631")).toBe(22631);
  expect(parseWindowsBuild("Build 17763")).toBe(17763);
  expect(parseMacOsMajor("15.3.1")).toBe(15);

  expect(checkOsVersion("win32", "10.0.22631").status).toBe("passed");
  const oldWin = checkOsVersion("win32", "10.0.15063");
  expect(oldWin.status).toBe("failed");
  expect(oldWin.actionType).toBe("windows_update");

  expect(checkOsVersion("darwin", "15.2").status).toBe("passed");
  expect(checkOsVersion("darwin", "12.6").status).toBe("failed");
});

test("系统日期与时间异常拦截", () => {
  expect(
    checkSystemClock(new Date("2026-12-28T00:00:00Z"), "darwin").status,
  ).toBe("passed");
  const badWin = checkSystemClock(new Date("2020-01-01T00:00:00Z"), "win32");
  expect(badWin.status).toBe("failed");
  expect(badWin.actionType).toBe("open_time_settings");

  const badMac = checkSystemClock(new Date("2020-01-01T00:00:00Z"), "darwin");
  expect(badMac.status).toBe("failed");
  expect(badMac.actionType).toBe("open_time_settings");
});

test("本地数据目录与临时目录原子读写探针", () => {
  const dir = mkdtempSync(join(tmpdir(), "veil-preflight-"));
  try {
    expect(checkStorageWritable(dir).status).toBe("passed");
    expect(checkStorageWritable("/dev/null/impossible-path").status).toBe(
      "failed",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HTTPS 与系统根证书检测（区分 Windows 根证书缺失与网络超时）", async () => {
  const ok = await checkHttpsTls("win32", async () => {});
  expect(ok.status).toBe("passed");

  const winCert = await checkHttpsTls("win32", async () => {
    throw Object.assign(Error("unable to verify the first certificate"), {
      code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    });
  });
  expect(winCert.status).toBe("failed");
  expect(winCert.actionType).toBe("fix_windows_root_certs");
  expect(winCert.copyText).toBe(WINDOWS_ROOT_CERT_FIX_COMMAND);

  const macCert = await checkHttpsTls("darwin", async () => {
    throw Object.assign(Error("certificate has expired"), {
      code: "CERT_HAS_EXPIRED",
    });
  });
  expect(macCert.status).toBe("warning");

  const timeout = await checkHttpsTls("win32", async () => {
    throw Object.assign(Error("TLS timeout"), { code: "ETIMEDOUT" });
  });
  expect(timeout.status).toBe("warning");
});

test("浏览器内核检测与整体报告汇总", async () => {
  expect(checkBrowserEngine(readyEngines).status).toBe("passed");
  const missing = checkBrowserEngine(emptyEngines);
  expect(missing.status).toBe("warning");
  expect(missing.actionType).toBe("open_engines");
  expect(missing.actionLabel).toBe("前往下载");
  expect(missing.summary).toBe("未检测到可用内核，请先下载浏览器内核。");
  expect(missing.detail).toBeUndefined();
  expect(missing.steps).toBeUndefined();

  const dir = mkdtempSync(join(tmpdir(), "veil-preflight-run-"));
  try {
    const options = {
      platform: "darwin",
      osVersion: "15.2",
      now: new Date("2026-12-28T00:00:00Z"),
      tlsProbe: async () => {},
    };
    const report = await runPreflight(dir, readyEngines, options);
    expect(report.allPassed).toBe(true);
    expect(report.canContinue).toBe(true);
    expect(report.passedCount).toBe(4);
    expect(report.items.some((item) => item.id === "storage_writable")).toBe(
      false,
    );
    const blocked = await runPreflight(dir, readyEngines, {
      ...options,
      tempDir: "/dev/null/impossible-path",
    });
    expect(blocked.canContinue).toBe(false);
    expect(
      blocked.items.find((item) => item.id === "storage_writable")?.status,
    ).toBe("failed");
    expect(report.failedCount).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
