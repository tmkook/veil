export const downloadAccelerators = [
  "https://ghproxy.net/",
  "https://gh-proxy.com/",
  "https://ghfast.top/",
  "https://moeyy.cn/gh-proxy/",
] as const;

export type DownloadAccelerator = string;

const directHosts = new Set([
  "github.com",
  "raw.githubusercontent.com",
  "api.github.com",
]);

export function parseAccelerator(raw: unknown): DownloadAccelerator {
  if (typeof raw !== "string") throw Error("invalid-accelerator");
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length > 256 || /\s/.test(trimmed))
    throw Error("invalid-accelerator");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw Error("invalid-accelerator");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    directHosts.has(url.hostname.toLowerCase())
  )
    throw Error("invalid-accelerator");
  return url.href.endsWith("/") ? url.href : url.href + "/";
}

export function isDownloadAccelerator(
  value: unknown,
): value is DownloadAccelerator {
  if (typeof value !== "string") return false;
  if (value === "") return true;
  try {
    return parseAccelerator(value) === value;
  } catch {
    return false;
  }
}

// Never forward credentials, tokens, metadata requests or arbitrary hosts.
export function githubDownloadUrl(
  original: string,
  prefix: DownloadAccelerator,
) {
  if (!prefix) return original;
  let normalized: string;
  try {
    normalized = parseAccelerator(prefix);
  } catch {
    return original;
  }
  if (!normalized) return original;
  const url = new URL(original);
  if (url.username || url.password || url.search || url.hash) return original;
  const asset =
    url.origin === "https://github.com" &&
    /^\/[^/]+\/[^/]+\/(?:releases\/(?:latest\/)?download|archive|raw)\/.+/.test(
      url.pathname,
    );
  const raw =
    url.origin === "https://raw.githubusercontent.com" &&
    /^\/[^/]+\/[^/]+\/.+\/.+/.test(url.pathname);
  return asset || raw ? normalized + url.href : original;
}
