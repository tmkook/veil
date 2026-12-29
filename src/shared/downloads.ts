export const downloadAccelerators = [
  "https://ghproxy.net/",
  "https://gh-proxy.com/",
  "https://ghfast.top/",
  "https://moeyy.cn/gh-proxy/",
] as const;

export type DownloadAccelerator = "" | (typeof downloadAccelerators)[number];

export function isDownloadAccelerator(
  value: unknown,
): value is DownloadAccelerator {
  return (
    value === "" || downloadAccelerators.some((prefix) => prefix === value)
  );
}

// Never forward credentials, tokens, metadata requests or arbitrary hosts.
export function githubDownloadUrl(
  original: string,
  prefix: DownloadAccelerator,
) {
  if (!prefix || !isDownloadAccelerator(prefix)) return original;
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
  return asset || raw ? prefix + url.href : original;
}
