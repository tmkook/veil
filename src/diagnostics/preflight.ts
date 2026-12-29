import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { release, tmpdir } from "node:os";
import { checkHttpsTls, type TlsProbeFn } from "./tls";
export type EngineList = {
  platform: string;
  preferred: string;
  entries: Array<{ id: string; name: string; ready: boolean }>;
};

export type PreflightStatus = "passed" | "warning" | "failed";

export type PreflightActionType =
  | "none"
  | "windows_update"
  | "fix_windows_root_certs"
  | "open_time_settings"
  | "open_engines";

export type PreflightItem = {
  id: string;
  title: string;
  titleEn: string;
  status: PreflightStatus;
  summary: string;
  summaryEn: string;
  detail?: string;
  detailEn?: string;
  steps?: string[];
  stepsEn?: string[];
  actionType?: PreflightActionType;
  actionLabel?: string;
  actionLabelEn?: string;
  copyText?: string;
  copyLabel?: string;
  copyLabelEn?: string;
};

export type PreflightReport = {
  checkedAt: string;
  platform: string;
  allPassed: boolean;
  canContinue: boolean;
  passedCount: number;
  warningCount: number;
  failedCount: number;
  items: PreflightItem[];
};

export const MIN_WINDOWS_BUILD = 17763;
export const MIN_MACOS_MAJOR = 13;
export function parseWindowsBuild(raw: string): number | null {
  const m =
    /\bbuild\s+(\d+)\b/i.exec(raw) ?? /\b(?:10|11)\.0\.(\d+)\b/.exec(raw);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function parseMacOsMajor(raw: string): number | null {
  const m = /^(?:macOS\s+)?(\d+)(?:\.\d+)*/i.exec(raw.trim());
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function checkOsVersion(
  platform: string,
  versionRaw: string,
): PreflightItem {
  if (platform === "win32") {
    const build = parseWindowsBuild(versionRaw);
    const ok = build !== null && build >= MIN_WINDOWS_BUILD;
    return {
      id: "os_version",
      title: "操作系统版本",
      titleEn: "Operating system",
      status: ok ? "passed" : "failed",
      summary:
        build === null
          ? "无法读取 Windows 版本号"
          : `Windows Build ${build}${ok ? "" : " · 版本过低"}`,
      summaryEn:
        build === null
          ? "Unable to read Windows build"
          : `Windows Build ${build}${ok ? "" : " · Outdated"}`,
      detail: ok
        ? undefined
        : `需要 Windows 10 1809（Build ${MIN_WINDOWS_BUILD}）或更高版本，可按 Win + R 运行 winver 核对版本。`,
      detailEn: ok
        ? undefined
        : `Windows 10 1809 (Build ${MIN_WINDOWS_BUILD}) or later is required.`,
      steps: ok
        ? undefined
        : [
            `按 Win + R 输入 winver 回车，确认内部版本号 ≥ Build ${MIN_WINDOWS_BUILD}。`,
            "点击下方「打开 Windows 更新」安装最新系统更新并重启电脑。",
            "重启后重新打开 Veil 并点击「重新检测」。",
          ],
      stepsEn: ok
        ? undefined
        : [
            `Press Win + R, run winver, and verify Build ≥ ${MIN_WINDOWS_BUILD}.`,
            "Click Open Windows Update below to install system updates and reboot.",
            "Reopen Veil and click Re-check.",
          ],
      actionType: ok ? "none" : "windows_update",
      actionLabel: ok ? undefined : "打开 Windows 更新",
      actionLabelEn: ok ? undefined : "Open Windows Update",
    };
  }

  if (platform === "darwin") {
    const major = parseMacOsMajor(versionRaw);
    const ok = major !== null && major >= MIN_MACOS_MAJOR;
    return {
      id: "os_version",
      title: "操作系统版本",
      titleEn: "Operating system",
      status: ok ? "passed" : "failed",
      summary:
        major === null
          ? "无法读取 macOS 版本号"
          : `macOS ${major}${ok ? "" : " · 版本过低"}`,
      summaryEn:
        major === null
          ? "Unable to read macOS version"
          : `macOS ${major}${ok ? "" : " · Outdated"}`,
      detail: ok
        ? undefined
        : `需要 macOS ${MIN_MACOS_MAJOR} 或更高版本以运行现代内核与系统集成能力。`,
      detailEn: ok
        ? undefined
        : `macOS ${MIN_MACOS_MAJOR} or later is required.`,
      steps: ok
        ? undefined
        : [
            `打开「系统设置 → 通用 → 软件更新」，确认可升级至 macOS ${MIN_MACOS_MAJOR} 及以上。`,
            "安装系统更新并重启电脑后重新检测。",
          ],
      stepsEn: ok
        ? undefined
        : [
            `Open System Settings → General → Software Update and upgrade to macOS ${MIN_MACOS_MAJOR}+.`,
            "Restart and re-run the check.",
          ],
    };
  }

  return {
    id: "os_version",
    title: "操作系统版本",
    titleEn: "Operating system",
    status: "passed",
    summary: `${platform} (${versionRaw || "unknown"})`,
    summaryEn: `${platform} (${versionRaw || "unknown"})`,
  };
}

export function checkSystemClock(now: Date, platform: string): PreflightItem {
  const year = now.getFullYear();
  const ok = year >= 2025 && year < 2100;
  const isWin = platform === "win32";
  const isMac = platform === "darwin";
  const pathZh = isWin ? "设置 → 时间和语言" : "系统设置 → 通用";
  const pathEn = isWin
    ? "Settings → Time & language"
    : "System Settings → General";

  return {
    id: "system_clock",
    title: "系统日期与时间",
    titleEn: "System date & time",
    status: ok ? "passed" : "failed",
    summary: ok ? "本地系统时间正常" : `系统年份异常（${year}）`,
    summaryEn: ok ? "System clock is within range" : `Invalid year (${year})`,
    detail: ok
      ? undefined
      : `系统时间异常会导致所有 HTTPS 证书校验失败（内核下载、远程控制与网页访问均受影响）。请在「${pathZh} → 日期与时间」开启自动同步。`,
    detailEn: ok
      ? undefined
      : `An inaccurate system clock breaks HTTPS/TLS certificates for engine downloads, remote control, and browsing. Enable automatic time sync in ${pathEn} → Date & time.`,
    steps: ok
      ? undefined
      : [
          isWin || isMac
            ? `点击下方「打开时间设置」，或手动进入「${pathZh} → 日期与时间」。`
            : `打开「${pathZh} → 日期与时间」。`,
          "开启「自动设置时间」与「自动设置时区」并立即同步。",
          "确认当前日期时间准确后点击「重新检测」。",
        ],
    stepsEn: ok
      ? undefined
      : [
          isWin || isMac
            ? `Click Open Time Settings below, or open ${pathEn} → Date & time.`
            : `Open ${pathEn} → Date & time.`,
          "Enable Set time automatically and Set time zone automatically.",
          "Click Re-check once synced.",
        ],
    actionType: !ok && (isWin || isMac) ? "open_time_settings" : "none",
    actionLabel: !ok && (isWin || isMac) ? "打开时间设置" : undefined,
    actionLabelEn: !ok && (isWin || isMac) ? "Open time settings" : undefined,
  };
}

export function probeDirectory(dir: string) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `.preflight_${randomUUID()}`);
  const moved = file + ".ready";
  try {
    writeFileSync(file, "ok", { flag: "wx" });
    renameSync(file, moved);
    if (readFileSync(moved, "utf8") !== "ok") throw Error("probe-mismatch");
  } finally {
    try {
      unlinkSync(file);
    } catch {}
    try {
      unlinkSync(moved);
    } catch {}
  }
}

export function checkStorageWritable(
  root: string,
  tempDir = tmpdir(),
): PreflightItem {
  const targets = [
    { labelZh: "应用数据", labelEn: "App data", dir: root },
    {
      labelZh: "内核存储",
      labelEn: "Engine storage",
      dir: join(root, "engines"),
    },
    { labelZh: "临时文件", labelEn: "Temp folder", dir: tempDir },
  ];
  for (const target of targets) {
    try {
      probeDirectory(target.dir);
    } catch {
      return {
        id: "storage_writable",
        title: "本地数据与临时存储",
        titleEn: "Local & temp storage",
        status: "failed",
        summary: `${target.labelZh}目录读写失败`,
        summaryEn: `${target.labelEn} directory is not writable`,
        detail:
          "请释放磁盘空间，检查当前用户目录权限与安全软件拦截记录，关闭残留实例后重试。",
        detailEn:
          "Free up disk space, verify folder write permissions and security software logs, and close duplicate instances.",
        steps: [
          "检查系统盘剩余存储空间，建议至少保留 1 GB 可用空间用于下载内核与保存配置。",
          "确认当前用户对应用数据目录拥有读写权限，且无残留进程独占锁定。",
          "检查杀毒软件或系统防护拦截记录，将 Veil 加入信任列表后点击「重新检测」。",
        ],
        stepsEn: [
          "Check available disk space (at least 1 GB recommended for engines and profiles).",
          "Verify write permissions for the app data folder and close any hung instances.",
          "Allow Veil in security/antivirus software, then click Re-check.",
        ],
      };
    }
  }
  return {
    id: "storage_writable",
    title: "本地数据与临时存储",
    titleEn: "Local & temp storage",
    status: "passed",
    summary: "数据目录、内核目录与临时目录读写正常",
    summaryEn: "Data, engine, and temp directories are writable",
  };
}

export function checkBrowserEngine(engines: EngineList): PreflightItem {
  const ready = engines.entries.filter((e) => e.ready);
  if (!engines.entries.length) {
    return {
      id: "browser_engine",
      title: "浏览器内核",
      titleEn: "Browser engine",
      status: "warning",
      summary: `当前平台暂无兼容内核 (${engines.platform})`,
      summaryEn: `No compatible engine for ${engines.platform}`,
      detail: "请确认运行在受支持的 macOS 或 Windows 架构上。",
      detailEn: "Verify you are running on a supported macOS or Windows build.",
    };
  }
  if (!ready.length) {
    return {
      id: "browser_engine",
      title: "浏览器内核",
      titleEn: "Browser engine",
      status: "warning",
      summary: "未检测到可用内核，请先下载浏览器内核。",
      summaryEn: "No browser engine found. Please download one first.",
      actionType: "open_engines",
      actionLabel: "前往下载",
      actionLabelEn: "Download",
    };
  }
  const preferred =
    ready.find((e) => e.id === engines.preferred)?.name ?? ready[0].name;
  return {
    id: "browser_engine",
    title: "浏览器内核",
    titleEn: "Browser engine",
    status: "passed",
    summary: `已就绪 ${ready.length} 个内核（默认 ${preferred}）`,
    summaryEn: `${ready.length} engine(s) ready (default: ${preferred})`,
  };
}

function readOsVersion(platform: string): string {
  if (platform === "darwin") {
    try {
      const out = Bun.spawnSync(["sw_vers", "-productVersion"], {
        stdout: "pipe",
        stderr: "ignore",
      });
      if (out.exitCode === 0) {
        const text = new TextDecoder().decode(out.stdout).trim();
        if (text) return text;
      }
    } catch {}
    const darwinMajor = Number(release().split(".")[0]);
    if (Number.isInteger(darwinMajor) && darwinMajor >= 20)
      return String(darwinMajor - 9);
    return release();
  }
  return release();
}

export function buildPreflightReport(
  platform: string,
  items: PreflightItem[],
): PreflightReport {
  const passedCount = items.filter((i) => i.status === "passed").length;
  const warningCount = items.filter((i) => i.status === "warning").length;
  const failedCount = items.filter((i) => i.status === "failed").length;
  return {
    checkedAt: new Date().toISOString(),
    platform,
    allPassed: items.length > 0 && passedCount === items.length,
    canContinue: items.length > 0 && failedCount === 0,
    passedCount,
    warningCount,
    failedCount,
    items,
  };
}

export async function runPreflight(
  root: string,
  engines: EngineList,
  opts?: {
    platform?: string;
    osVersion?: string;
    now?: Date;
    tempDir?: string;
    tlsProbe?: TlsProbeFn;
  },
): Promise<PreflightReport> {
  const platform = opts?.platform ?? process.platform;
  const osVersion = opts?.osVersion ?? readOsVersion(platform);
  const now = opts?.now ?? new Date();
  const tlsPromise = checkHttpsTls(platform, opts?.tlsProbe);
  const storage = checkStorageWritable(root, opts?.tempDir);
  const items: PreflightItem[] = [
    checkOsVersion(platform, osVersion),
    checkSystemClock(now, platform),
    ...(storage.status === "passed" ? [] : [storage]),
    await tlsPromise,
    checkBrowserEngine(engines),
  ];
  return buildPreflightReport(platform, items);
}
