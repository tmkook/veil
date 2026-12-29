import {
  githubDownloadUrl,
  type DownloadAccelerator,
} from "@/shared/downloads";
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { version } from "../../package.json";

export const feed =
  "https://raw.githubusercontent.com/tmkook/veil/gh-pages/windows.json";
export const setup = "Veil-Setup.exe";
const maxSize = 256 * 1024 * 1024;
export type Release = {
  tag: string;
  size: number;
  sha256: string;
  signature: string;
};

export function message({ tag, size, sha256 }: Omit<Release, "signature">) {
  return Buffer.from(
    ["Veil.Windows.x64", tag, setup, size, sha256].join("\n") + "\n",
  );
}
export function verifyRelease(
  value: unknown,
  publicKey: string,
  current = version,
): Release {
  const r = value as Release;
  if (
    !r ||
    typeof r.tag !== "string" ||
    !/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(r.tag) ||
    !Number.isSafeInteger(r.size) ||
    r.size < 1 ||
    r.size > maxSize ||
    typeof r.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(r.sha256) ||
    typeof r.signature !== "string" ||
    !/^[A-Za-z0-9+/]{86}==$/.test(r.signature) ||
    Bun.semver.order(r.tag.slice(1), current) !== 1
  )
    throw Error("Invalid update manifest");
  const key = createPublicKey({
    format: "jwk",
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: Buffer.from(publicKey, "base64").toString("base64url"),
    },
  });
  if (!verify(null, message(r), key, Buffer.from(r.signature, "base64")))
    throw Error("Invalid update signature");
  return r;
}
export function checkInstaller(bytes: Uint8Array, release: Release) {
  if (
    bytes.byteLength !== release.size ||
    createHash("sha256").update(bytes).digest("hex") !== release.sha256
  )
    throw Error("Installer integrity check failed");
}
export type Request = (url: string, options: RequestInit) => Promise<Response>;
async function download(
  response: Response,
  limit: number,
  progress?: (n: number) => void,
) {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > limit
  )
    throw Error("Update unavailable");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) throw Error("Unexpected update size");
      parts.push(value);
      progress?.(Math.floor((length * 100) / limit));
    }
    return Buffer.concat(parts);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function readKey(dir: string) {
  return readFileSync(join(dir, "update.pub"), "utf8").trim();
}

export class WindowsUpdate {
  state: "idle" | "downloading" | "ready" | "installing" | "failed" = "idle";
  progress = 0;
  constructor(
    readonly dir: string,
    private key: string,
    private request: Request = fetch,
  ) {}
  async prepare(tag: string, accelerator: DownloadAccelerator = "") {
    if (this.state !== "idle" && this.state !== "failed") return;
    this.state = "downloading";
    this.progress = 0;
    try {
      const data = await download(
        await this.request(feed, {
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        }),
        8192,
      );
      const release = verifyRelease(JSON.parse(data.toString()), this.key);
      if (release.tag !== tag) throw Error("Update changed");
      const url =
        "https://github.com/tmkook/veil/releases/download/" +
        release.tag +
        "/" +
        setup;
      const bytes = await download(
        await this.request(githubDownloadUrl(url, accelerator), {
          signal: AbortSignal.timeout(300000),
        }),
        release.size,
        (n) => (this.progress = n),
      );
      checkInstaller(bytes, release);
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(join(this.dir, setup), bytes);
      writeFileSync(join(this.dir, "release.json"), JSON.stringify(release));
      this.state = "ready";
    } catch {
      this.state = "failed";
    }
  }
  check() {
    const release = verifyRelease(
      JSON.parse(readFileSync(join(this.dir, "release.json"), "utf8")),
      this.key,
    );
    checkInstaller(readFileSync(join(this.dir, setup)), release);
    return release;
  }
}

export function installedUpdater(root: string) {
  if (
    process.platform !== "win32" ||
    process.env.VEIL_LAUNCHER !== "1" ||
    !existsSync("update.pub")
  )
    return;
  const dir = join(root, "updates");
  const updater = new WindowsUpdate(dir, readKey("."));
  if (existsSync(join(dir, "failed"))) {
    updater.state = "failed";
    rmSync(join(dir, "failed"), { force: true });
  }
  return updater;
}
