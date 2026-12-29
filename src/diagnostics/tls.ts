import { connect as tlsConnect, type TLSSocket } from "node:tls";
import type { PreflightItem } from "./preflight";
export const WINDOWS_ROOT_CERT_FIX_COMMAND =
  'certutil -generateSSTFromWU "%TEMP%\\veil_roots.sst" && certutil -addstore -f Root "%TEMP%\\veil_roots.sst" && del /q "%TEMP%\\veil_roots.sst"';

const TLS_HOST = "github.com";
const TLS_TIMEOUT_MS = 5000;

export type TlsProbeFn = (host: string, timeoutMs: number) => Promise<void>;

export function defaultTlsProbe(
  host: string,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let socket: TLSSocket | undefined;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(
      () => finish(Object.assign(Error("TLS timeout"), { code: "ETIMEDOUT" })),
      timeoutMs,
    );
    try {
      socket = tlsConnect(
        { host, port: 443, servername: host, rejectUnauthorized: true },
        () => finish(),
      );
      socket.once("error", (err) => finish(err));
    } catch (err) {
      finish(err instanceof Error ? err : Error(String(err)));
    }
  });
}

function isCertificateError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code ?? "").toUpperCase();
  const msg = String(
    err instanceof Error ? err.message : (err ?? ""),
  ).toUpperCase();
  const combined = `${code} ${msg}`;
  return /CERT|UNABLE_TO_VERIFY|SELF_SIGNED|EXPIRED|VERIFY_FAILED|DEPTH_ZERO|HOSTNAME/.test(
    combined,
  );
}

export async function checkHttpsTls(
  platform: string,
  probe: TlsProbeFn = defaultTlsProbe,
  host = TLS_HOST,
  timeoutMs = TLS_TIMEOUT_MS,
): Promise<PreflightItem> {
  try {
    await probe(host, timeoutMs);
    return {
      id: "https_tls",
      title: "HTTPS 与系统根证书",
      titleEn: "HTTPS & root certificates",
      status: "passed",
      summary: `${host} TLS 握手与证书校验通过`,
      summaryEn: `${host} TLS handshake and certificate verified`,
    };
  } catch (err) {
    const code = String((err as { code?: unknown })?.code ?? "").toUpperCase();
    const isWin = platform === "win32";
    if (isCertificateError(err)) {
      if (isWin) {
        return {
          id: "https_tls",
          title: "HTTPS 与系统根证书",
          titleEn: "HTTPS & root certificates",
          status: "failed",
          summary: `${host} 证书校验失败（系统根证书缺失或过期）`,
          summaryEn: `${host} certificate verification failed (missing/expired root certs)`,
          detail:
            "全新或长期未更新的 Windows 缺少最新系统根证书，会导致内核下载和远程 WSS 校验失败。点击「一键更新系统根证书」自动修复，或复制命令在管理员终端执行。",
          detailEn:
            "Fresh or outdated Windows installations may miss root certificates, breaking engine downloads and WSS. Click Fix Root Certificates or run the command in an elevated terminal.",
          steps: [
            "优先点击下方「一键更新系统根证书」，在弹出的权限窗口中点「是」等待自动完成。",
            "若自动修复失败，点击「复制修复命令」，以管理员身份打开 PowerShell 或命令提示符粘贴执行。",
            "完成后核对系统时间是否准确，并点击「重新检测」。",
          ],
          stepsEn: [
            "Click Fix Root Certificates below and approve the UAC prompt.",
            "If automatic repair fails, copy the command and run it in an Administrator terminal.",
            "Verify your system clock and click Re-check.",
          ],
          actionType: "fix_windows_root_certs",
          actionLabel: "一键更新系统根证书",
          actionLabelEn: "Fix root certificates",
          copyText: WINDOWS_ROOT_CERT_FIX_COMMAND,
          copyLabel: "复制修复命令",
          copyLabelEn: "Copy fix command",
        };
      }
      return {
        id: "https_tls",
        title: "HTTPS 与系统根证书",
        titleEn: "HTTPS & root certificates",
        status: "warning",
        summary: `${host} 证书校验失败`,
        summaryEn: `${host} certificate verification failed`,
        detail:
          "请检查系统时间是否准确，以及代理工具、抓包软件或安全软件是否拦截/替换了 HTTPS 证书。",
        detailEn:
          "Check your system clock and whether a proxy, MITM tool, or security suite is intercepting HTTPS.",
        steps: [
          "确认系统日期与时间准确无误。",
          "暂时关闭开启了 HTTPS 解密的代理或安全软件后重试。",
          "完成后点击「重新检测」。",
        ],
        stepsEn: [
          "Verify your system date and time are accurate.",
          "Temporarily disable proxies or security tools performing HTTPS inspection.",
          "Click Re-check.",
        ],
      };
    }

    const isTimeout = code === "ETIMEDOUT";
    const isDns = code === "ENOTFOUND" || code === "EAI_AGAIN";
    return {
      id: "https_tls",
      title: "HTTPS 与系统根证书",
      titleEn: "HTTPS & root certificates",
      status: "warning",
      summary: isTimeout
        ? `${host} 连接超时（可能影响内核下载）`
        : isDns
          ? `${host} 域名解析失败`
          : `${host} 网络连接失败`,
      summaryEn: isTimeout
        ? `${host} timed out (may affect engine downloads)`
        : isDns
          ? `${host} DNS lookup failed`
          : `${host} network connection failed`,
      detail:
        "离线不影响已安装内核的本地窗口运行，但下载内核与检查更新需要访问 GitHub（443 端口）。",
      detailEn:
        "Local profiles with installed engines still work offline, but downloading engines and checking updates require HTTPS access to GitHub (port 443).",
      steps: isDns
        ? [
            "检查网络连接及系统 DNS 配置（可尝试切换公共 DNS 后重试）。",
            "如使用代理或 VPN，确认代理服务运行正常后点击「重新检测」。",
          ]
        : [
            "检查网络连接、代理或防火墙是否放行 443 端口访问 GitHub。",
            "切换网络或开启可用代理后点击「重新检测」。",
          ],
      stepsEn: isDns
        ? [
            "Check network connectivity and DNS settings.",
            "Verify your proxy/VPN if enabled, then click Re-check.",
          ]
        : [
            "Check whether your network, proxy, or firewall allows port 443 to GitHub.",
            "Switch networks or enable a working proxy, then click Re-check.",
          ],
    };
  }
}
