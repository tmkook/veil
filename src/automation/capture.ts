import type { Page, Response as PlaywrightResponse } from "playwright-core";
type CaptureOptions = {
  url?: string;
  method?: string;
  resourceTypes?: string[] | "all";
  includeBody?: boolean;
  maxEntries?: number;
  maxBodyBytes?: number;
};

type CapturedPacket = {
  url: string;
  method: string;
  status: number;
  resourceType: string;
  requestHeaders: Record<string, string>;
  postData: string | null;
  responseHeaders: Record<string, string>;
  body: string | null;
  json?: unknown;
  timestamp: number;
};

type CaptureSession = {
  entries: CapturedPacket[];
  pending: Set<Promise<void>>;
  listener?: (res: PlaywrightResponse) => void;
};

function isTextContent(contentType: string) {
  if (!contentType) return true;
  const ct = contentType.toLowerCase();
  return (
    ct.startsWith("text/") ||
    ct.includes("json") ||
    ct.includes("xml") ||
    ct.includes("javascript") ||
    ct.includes("x-www-form-urlencoded") ||
    ct.includes("graphql")
  );
}

function clamp(value: unknown, fallback: number, min: number, max: number) {
  const n =
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

async function serializeResponse(
  res: PlaywrightResponse,
  includeBody: boolean,
  maxBodyBytes: number,
): Promise<CapturedPacket> {
  const req = res.request();
  const [requestHeaders, responseHeaders] = await Promise.all([
    req.allHeaders().catch(() => req.headers()),
    res.allHeaders().catch(() => res.headers()),
  ]);
  const contentType = responseHeaders["content-type"] || "";
  let body: string | null = null;
  let json: unknown = undefined;
  if (includeBody && isTextContent(contentType)) {
    try {
      const raw = await res.text();
      if (Buffer.byteLength(raw) <= maxBodyBytes) {
        body = raw;
        const trimmed = raw.trim();
        if (
          trimmed &&
          (contentType.toLowerCase().includes("json") ||
            trimmed.startsWith("{") ||
            trimmed.startsWith("["))
        ) {
          try {
            json = JSON.parse(trimmed);
          } catch {}
        }
      } else {
        body = Buffer.from(raw, "utf8")
          .subarray(0, maxBodyBytes)
          .toString("utf8");
      }
    } catch {
      body = null;
    }
  }
  const packet: CapturedPacket = {
    url: res.url(),
    method: req.method(),
    status: res.status(),
    resourceType: req.resourceType(),
    requestHeaders,
    postData: req.postData() ?? null,
    responseHeaders,
    body,
    timestamp: Date.now(),
  };
  if (json !== undefined) packet.json = json;
  return packet;
}

function detachCapture(page: Page, session: CaptureSession) {
  if (session.listener) {
    page.off("response", session.listener);
    session.listener = undefined;
  }
}

export function withCapture(page: Page) {
  let active: CaptureSession | undefined;
  return Object.assign(page, {
    async startCapture(opts: CaptureOptions = {}) {
      if (active) detachCapture(page, active);
      const urlFilter =
        typeof opts.url === "string" && opts.url !== "*" ? opts.url : "";
      const methodFilter =
        typeof opts.method === "string" ? opts.method.trim().toUpperCase() : "";
      const typeSet =
        opts.resourceTypes === "all" ||
        (Array.isArray(opts.resourceTypes) && opts.resourceTypes.length === 0)
          ? null
          : new Set(
              Array.isArray(opts.resourceTypes)
                ? opts.resourceTypes.map((x) => String(x).toLowerCase())
                : ["xhr", "fetch"],
            );
      const includeBody = opts.includeBody !== false;
      const maxEntries = clamp(opts.maxEntries, 100, 1, 300);
      const maxBodyBytes = clamp(opts.maxBodyBytes, 65536, 1024, 262144);
      const session: CaptureSession = { entries: [], pending: new Set() };
      const listener = (res: PlaywrightResponse) => {
        if (session.entries.length + session.pending.size >= maxEntries) return;
        const req = res.request();
        if (urlFilter && !res.url().includes(urlFilter)) return;
        if (methodFilter && req.method().toUpperCase() !== methodFilter) return;
        if (typeSet && !typeSet.has(req.resourceType().toLowerCase())) return;
        const job = serializeResponse(res, includeBody, maxBodyBytes)
          .then((packet) => {
            if (session.entries.length < maxEntries)
              session.entries.push(packet);
          })
          .catch(() => {})
          .finally(() => session.pending.delete(job));
        session.pending.add(job);
      };
      session.listener = listener;
      active = session;
      page.on("response", listener);
      return { capturing: true };
    },
    async getCaptured(
      filter: {
        url?: string;
        method?: string;
        status?: number;
        clear?: boolean;
      } = {},
    ) {
      const session = active;
      if (!session) return [];
      await Promise.allSettled([...session.pending]);
      const urlFilter = typeof filter.url === "string" ? filter.url : "";
      const methodFilter =
        typeof filter.method === "string"
          ? filter.method.trim().toUpperCase()
          : "";
      const statusFilter =
        typeof filter.status === "number" ? filter.status : null;
      const result = session.entries.filter(
        (item) =>
          (!urlFilter || item.url.includes(urlFilter)) &&
          (!methodFilter || item.method.toUpperCase() === methodFilter) &&
          (statusFilter === null || item.status === statusFilter),
      );
      if (filter.clear) session.entries.length = 0;
      return result;
    },
    async stopCapture() {
      const session = active;
      if (!session) return [];
      detachCapture(page, session);
      await Promise.allSettled([...session.pending]);
      return [...session.entries];
    },
    async clearCaptured() {
      const session = active;
      if (!session) return;
      await Promise.allSettled([...session.pending]);
      session.entries.length = 0;
      return;
    },
    async waitForCapturedResponse(
      pattern: string,
      opts: {
        method?: string;
        status?: number;
        timeout?: number;
        includeBody?: boolean;
        maxBodyBytes?: number;
      } = {},
    ) {
      if (!pattern) throw Error("script-fields");
      const methodFilter =
        typeof opts.method === "string" ? opts.method.trim().toUpperCase() : "";
      const statusFilter = typeof opts.status === "number" ? opts.status : null;
      const timeout = clamp(opts.timeout, 15000, 100, 60000);
      const includeBody = opts.includeBody !== false;
      const maxBodyBytes = clamp(opts.maxBodyBytes, 65536, 1024, 262144);
      const res = await page.waitForResponse(
        (r) =>
          r.url().includes(pattern) &&
          (!methodFilter ||
            r.request().method().toUpperCase() === methodFilter) &&
          (statusFilter === null || r.status() === statusFilter),
        { timeout },
      );
      return serializeResponse(res, includeBody, maxBodyBytes);
    },
  });
}
