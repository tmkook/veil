export function proxyServer(raw = "") {
  if (!raw?.trim()) return undefined;
  const s = raw.trim();
  if (
    !/^(?:https?|socks5):\/\/(?:\[[^\]]+\]|[^:/@?#\s]+):[0-9]{1,5}\/?$/i.test(s)
  )
    throw Error("proxy-invalid");
  if (!URL.canParse(s)) throw Error("proxy-invalid");
  const u = new URL(s),
    port = Number(s.replace(/\/$/, "").split(":").pop());
  if (
    !port ||
    port > 65535 ||
    !u.hostname ||
    u.username ||
    u.password ||
    !["http:", "https:", "socks5:"].includes(u.protocol)
  )
    throw Error("proxy-invalid");
  return u.protocol + "//" + u.hostname + ":" + port;
}
export function parseStartUrls(text = ""): string[] {
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const line = raw.trim();
    if (!line) return [];
    try {
      const url = new URL(line);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw Error();
      return url.href;
    } catch {
      throw Error("entry-" + (index + 1));
    }
  });
}
