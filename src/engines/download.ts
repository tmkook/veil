import { createHash } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import type { VendorBuild } from "./catalog";
export function assertSafeDownloadUrl(raw: string) {
  const url = new URL(raw);
  const loopback =
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !loopback) || url.username || url.password)
    throw Error("engine-url");
  return url.href;
}

export async function downloadPackage(
  root: string,
  build: VendorBuild,
  progress: (n: number) => void,
) {
  const url = assertSafeDownloadUrl(build.url);
  const ext =
    build.format === "tar.gz"
      ? ".tar.gz"
      : build.format === "tar.xz"
        ? ".tar.xz"
        : "." + build.format;
  const fileName = `${build.id}-${build.version}-${build.platform}${ext}`;
  const dest = join(root, fileName);

  if (
    !existsSync(dest) ||
    (build.size > 0 && statSync(dest).size !== build.size)
  ) {
    const tmp = dest + ".part-" + crypto.randomUUID();
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(600_000),
      headers: { "User-Agent": "fingerprint-browser/0.2" },
    });
    if (!res.ok || !res.body) throw Error("engine-download");
    const total = build.size || Number(res.headers.get("content-length") || 0);
    const stream = createWriteStream(tmp);
    let done = 0;
    try {
      const reader = res.body.getReader();
      while (true) {
        const { value, done: eof } = await reader.read();
        if (eof) break;
        stream.write(value);
        done += value.byteLength;
        if (total > 0) {
          progress(Math.min(92, Math.floor((done / total) * 92)));
        }
      }
      await new Promise<void>((resolve, reject) => {
        stream.end();
        stream.on("close", () => resolve());
        stream.on("error", reject);
      });
      if (build.size > 0 && statSync(tmp).size !== build.size) {
        throw Error("engine-size");
      }
      renameSync(tmp, dest);
    } catch (e) {
      try {
        stream.destroy();
      } catch {}
      rmSync(tmp, { force: true });
      throw e;
    }
  }

  if (build.digest) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(dest)) hash.update(chunk);
    if (hash.digest("hex").toLowerCase() !== build.digest.toLowerCase()) {
      rmSync(dest, { force: true });
      throw Error("engine-digest");
    }
  }
  progress(94);
  return dest;
}
