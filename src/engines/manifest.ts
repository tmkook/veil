const basename = (url: string) => url.split("/").pop()!;
declare function readManifest(url:string,accept:string):string|null;
async function fetch(url:string, options:{headers?:Record<string,string>,redirect?:string}){
  const data=readManifest(url,options.headers?.Accept || "*/*");
  return {ok:data!=null, text:async()=>data!,json:async()=>JSON.parse(data!)};
}
function assertSafeDownloadUrl(raw: string) {
  const url = new URL(raw);
  const loopback =
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !loopback) || url.username || url.password)
    throw Error("engine-url");
  return url.href;
}

import {
  MOLTSKIN_REPO,
  type PlatformKey,
  type PackageFormat,
  detectFormat,
  platformKey,
  preferredFormatFor,
  compareVersions,
} from "./catalog";
export type RemoteEngineSpec = {
  version: string;
  format?: PackageFormat;
  url?: string;
  digest?: string;
  size?: number;
};

type ManifestEngineEntry =
  RemoteEngineSpec | Partial<Record<PlatformKey, RemoteEngineSpec>>;

export type RemoteManifest = {
  updatedAt?: string;
  engines?: Record<string, ManifestEngineEntry>;
};

function normalizeRemoteSpec(
  raw: RemoteEngineSpec | undefined,
  platform: string,
): RemoteEngineSpec | null {
  if (!raw || typeof raw.version !== "string") return null;
  const version = raw.version.trim();
  if (!/^\d+(?:\.\d+){2,5}$/.test(version)) return null;
  if (!raw.url) return { version };
  const url = assertSafeDownloadUrl(raw.url.trim());
  const format = raw.format || detectFormat(url, preferredFormatFor(platform));
  const digest = raw.digest?.trim().toLowerCase() || "";
  if (digest && !/^[a-f0-9]{64}$/.test(digest)) throw Error("engine-digest");
  const size =
    typeof raw.size === "number" && Number.isFinite(raw.size) && raw.size >= 0
      ? Math.floor(raw.size)
      : 0;
  return { version, url, format, digest, size };
}

function pickPlatformAsset(
  assets: Array<{ name: string; url: string; digest?: string; size?: number }>,
  engineId: string,
  target: PlatformKey,
): Omit<RemoteEngineSpec, "version"> | null {
  // Prioritize native installer/disk-image formats per OS:
  // Windows -> .exe first (then .zip)
  // macOS   -> .dmg first (then .tar.gz)
  // Linux   -> .tar.xz / .tar.gz
  const matchers: Record<PlatformKey, RegExp[]> =
    engineId === "fingerprint-chromium"
      ? {
          "win32-x64": [/installer.*x64\.exe$/i, /windows.*x64\.zip$/i],
          "darwin-arm64": [
            /macos.*\.dmg$/i,
            /darwin.*arm64.*\.(?:dmg|tar\.gz)$/i,
          ],
          "darwin-x64": [/macos.*\.dmg$/i, /darwin.*x64.*\.(?:dmg|tar\.gz)$/i],
          "linux-x64": [
            /x86_64.*linux\.tar\.xz$/i,
            /linux.*x64\.tar\.(?:xz|gz)$/i,
          ],
          "linux-arm64": [/arm64.*linux\.tar\.(?:xz|gz)$/i],
        }
      : {
          "win32-x64": [/windows[-_]x64\.exe$/i, /windows[-_]x64\.zip$/i],
          "darwin-arm64": [
            /darwin[-_]arm64\.dmg$/i,
            /darwin[-_]arm64\.tar\.gz$/i,
          ],
          "darwin-x64": [/darwin[-_]x64\.dmg$/i, /darwin[-_]x64\.tar\.gz$/i],
          "linux-x64": [/linux[-_]x64\.tar\.(?:xz|gz)$/i],
          "linux-arm64": [/linux[-_]arm64\.tar\.(?:xz|gz)$/i],
        };

  for (const re of matchers[target] || []) {
    const hit = assets.find((a) => re.test(a.name));
    if (hit) {
      const platform = target.startsWith("win32")
        ? "win32"
        : target.startsWith("darwin")
          ? "darwin"
          : "linux";
      return {
        url: assertSafeDownloadUrl(hit.url),
        format: detectFormat(hit.url, preferredFormatFor(platform)),
        digest: hit.digest?.replace(/^sha256:/i, "").toLowerCase() || "",
        size: hit.size || 0,
      };
    }
  }
  return null;
}

async function fetchGithubRepoRelease(
  repo: string,
  engineId: string,
  target: PlatformKey,
): Promise<RemoteEngineSpec | null> {
  // 1. Try GitHub REST API first
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/releases?per_page=15`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "fingerprint-browser/0.2",
        },
      },
    );
    if (res.ok) {
      const releases = (await res.json()) as Array<{
        tag_name?: string;
        prerelease?: boolean;
        assets?: Array<{
          name: string;
          browser_download_url: string;
          digest?: string;
          size?: number;
        }>;
      }>;
      for (const rel of releases) {
        const tag = rel.tag_name || "";
        if (!tag || tag.endsWith("-pro")) continue;
        const ver = tag.replace(/^chromium-v|^v/i, "");
        if (!/^\d+(?:\.\d+){2,5}$/.test(ver)) continue;
        const picked = pickPlatformAsset(
          (rel.assets || []).map((a) => ({
            name: a.name,
            url: a.browser_download_url,
            digest: a.digest,
            size: a.size,
          })),
          engineId,
          target,
        );
        if (picked) return { version: ver, ...picked };
      }
    }
  } catch {}

  // 2. Rate-limit resilient fallback: GitHub Atom feed + expanded_assets fragment
  try {
    const atomRes = await fetch(`https://github.com/${repo}/releases.atom`, {
      headers: { "User-Agent": "fingerprint-browser/0.2" },
    });
    if (!atomRes.ok) return null;
    const atom = await atomRes.text();
    const tags = [...atom.matchAll(/\/releases\/tag\/([^"<]+)/g)].map((m) =>
      decodeURIComponent(m[1]),
    );
    for (const tag of tags.slice(0, 12)) {
      if (tag.endsWith("-pro")) continue;
      const ver = tag.replace(/^chromium-v|^v/i, "");
      if (!/^\d+(?:\.\d+){2,5}$/.test(ver)) continue;
      const frag = await fetch(
        `https://github.com/${repo}/releases/expanded_assets/${encodeURIComponent(tag)}`,
        {
          headers: { "User-Agent": "fingerprint-browser/0.2" },
        },
      );
      if (!frag.ok) continue;
      const html = await frag.text();
      const assets: Array<{ name: string; url: string; digest?: string }> = [];
      for (const chunk of html.split("<li")) {
        const href = chunk.match(
          /href="([^"]*\/releases\/download\/[^"]+)"/,
        )?.[1];
        if (!href) continue;
        const fullUrl = href.startsWith("http")
          ? href
          : "https://github.com" + href;
        const digest = chunk.match(/sha256:([a-f0-9]{64})/i)?.[1];
        assets.push({
          name: basename(fullUrl.split("?")[0]),
          url: fullUrl,
          digest,
        });
      }
      const picked = pickPlatformAsset(assets, engineId, target);
      if (picked) return { version: ver, ...picked };
    }
  } catch {}
  return null;
}

export async function fetchRemoteCatalog(options: {
  manifestUrl?: string;
  platform: string;
  arch: string;
}): Promise<Record<string, RemoteEngineSpec>> {
  const platform = options.platform;
  const arch = options.arch;
  const target = platformKey(platform, arch);
  if (!target) return {};

  if (options.manifestUrl?.trim()) {
    const url = assertSafeDownloadUrl(options.manifestUrl.trim());
    const res = await fetch(url, {
      redirect: "error",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw Error("engine-manifest");
    const body = (await res.json()) as RemoteManifest;
    if (!body || typeof body !== "object" || !body.engines)
      throw Error("engine-manifest");
    const out: Record<string, RemoteEngineSpec> = {};
    for (const [id, entry] of Object.entries(body.engines)) {
      if (!entry || typeof entry !== "object") continue;
      const raw =
        "version" in entry && typeof entry.version === "string"
          ? (entry as RemoteEngineSpec)
          : (entry as Partial<Record<PlatformKey, RemoteEngineSpec>>)[target];
      const spec = normalizeRemoteSpec(raw, platform);
      if (spec) out[id] = spec;
    }
    return out;
  }

  const [moltskinSpec, fpSpec, cloakSpec] = await Promise.all([
    fetchMoltskinGithubRelease(MOLTSKIN_REPO, target),
    fetchGithubRepoRelease(
      "adryfish/fingerprint-chromium",
      "fingerprint-chromium",
      target,
    ),
    fetchGithubRepoRelease("CloakHQ/CloakBrowser", "cloakbrowser", target),
  ]);

  const out: Record<string, RemoteEngineSpec> = {};
  if (moltskinSpec) out["moltskin-browser"] = moltskinSpec;
  if (fpSpec) out["fingerprint-chromium"] = fpSpec;
  if (cloakSpec) out["cloakbrowser"] = cloakSpec;
  return out;
}

const MOLTSKIN_CATALOG_PLATFORM: Partial<Record<PlatformKey, string>> = {
  "darwin-arm64": "macos_arm64",
  "win32-x64": "windows_x64",
  "linux-x64": "linux_x86_64",
};

const MOLTSKIN_ASSET_PLATFORM: Partial<Record<PlatformKey, string>> = {
  "darwin-arm64": "macos-arm64",
  "win32-x64": "windows-x64",
  "linux-x64": "linux-x64",
};

function moltskinVersionString(base: string, patchRev?: string) {
  const rev = patchRev?.match(/(\d+)/)?.[1];
  return rev ? `${base}.${rev}` : base;
}

function pickBestMoltskinAsset(
  assets: Array<{ name: string; url: string; digest?: string; size?: number }>,
  assetKey: string,
  platform: string,
): RemoteEngineSpec | null {
  const re = new RegExp(
    `^moltskin-kernel-(\\d+(?:\\.\\d+){2,4})-${assetKey}(?:-v(\\d+))?\\.(?:tar\\.gz|zip)$`,
    "i",
  );
  let best: RemoteEngineSpec | null = null;
  for (const a of assets) {
    const m = a.name.match(re);
    if (!m) continue;
    const version = moltskinVersionString(m[1], m[2]);
    if (!best || compareVersions(version, best.version) > 0) {
      best = {
        version,
        url: assertSafeDownloadUrl(a.url),
        format: detectFormat(a.url, preferredFormatFor(platform)),
        digest: a.digest?.replace(/^sha256:/i, "").toLowerCase() || "",
        size: a.size || 0,
      };
    }
  }
  return best;
}

async function fetchMoltskinGithubRelease(
  repo: string,
  target: PlatformKey,
): Promise<RemoteEngineSpec | null> {
  const catalogKey = MOLTSKIN_CATALOG_PLATFORM[target];
  const assetKey = MOLTSKIN_ASSET_PLATFORM[target];
  if (!catalogKey || !assetKey) return null;
  const platform = target.startsWith("win32")
    ? "win32"
    : target.startsWith("darwin")
      ? "darwin"
      : "linux";

  // 1. Primary: GitHub Releases tag chromium-kernels via REST API
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/releases/tags/chromium-kernels`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "fingerprint-browser/0.2",
        },
      },
    );
    if (res.ok) {
      const rel = (await res.json()) as {
        assets?: Array<{
          name: string;
          browser_download_url: string;
          digest?: string;
          size?: number;
        }>;
      };
      const best = pickBestMoltskinAsset(
        (rel.assets || []).map((a) => ({
          name: a.name,
          url: a.browser_download_url,
          digest: a.digest,
          size: a.size,
        })),
        assetKey,
        platform,
      );
      if (best) return best;
    }
  } catch {}

  // 2. Fallback: GitHub expanded_assets fragment (rate-limit resilient)
  try {
    const frag = await fetch(
      `https://github.com/${repo}/releases/expanded_assets/chromium-kernels`,
      {
        headers: { "User-Agent": "fingerprint-browser/0.2" },
      },
    );
    if (frag.ok) {
      const html = await frag.text();
      const assets: Array<{ name: string; url: string; digest?: string }> = [];
      for (const chunk of html.split("<li")) {
        const href = chunk.match(
          /href="([^"]*\/releases\/download\/[^"]+)"/,
        )?.[1];
        if (!href) continue;
        const fullUrl = href.startsWith("http")
          ? href
          : "https://github.com" + href;
        const digest = chunk.match(/sha256:([a-f0-9]{64})/i)?.[1];
        assets.push({
          name: basename(fullUrl.split("?")[0]),
          url: fullUrl,
          digest,
        });
      }
      const best = pickBestMoltskinAsset(assets, assetKey, platform);
      if (best) return best;
    }
  } catch {}

  // 3. Fallback: kernels_catalog.json via GitHub Contents API
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/contents/chromium/kernels_catalog.json`,
      {
        headers: {
          Accept: "application/vnd.github.raw+json",
          "User-Agent": "fingerprint-browser/0.2",
        },
      },
    );
    if (res.ok) {
      const catalog = (await res.json()) as {
        kernels?: Array<{
          version?: string;
          channel?: string;
          patch_rev?: string;
          recommended?: boolean;
          downloads?: Record<string, { url?: string; sha256?: string }>;
        }>;
      };
      const kernels = (catalog.kernels || []).filter(
        (k) => k.version && k.downloads?.[catalogKey]?.url,
      );
      const picked =
        kernels.find((k) => k.recommended) ||
        kernels.find((k) => k.channel === "stable") ||
        kernels[0];
      const dl = picked?.downloads?.[catalogKey];
      if (picked?.version && dl?.url) {
        const version = moltskinVersionString(picked.version, picked.patch_rev);
        const spec = normalizeRemoteSpec(
          { version, url: dl.url, digest: dl.sha256 || "" },
          platform,
        );
        if (spec) return spec;
      }
    }
  } catch {}
  return null;
}
