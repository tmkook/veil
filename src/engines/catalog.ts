export type PlatformKey =
  "darwin-arm64" | "darwin-x64" | "win32-x64" | "linux-x64" | "linux-arm64";

export type PackageFormat = "dmg" | "exe" | "zip" | "tar.gz" | "tar.xz";

export type VendorBuild = {
  id: string;
  name: string;
  version: string;
  file: string;
  format: PackageFormat;
  url: string;
  digest: string;
  size: number;
  platform: PlatformKey;
};

export function platformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): PlatformKey | null {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (platform === "darwin" && arch === "x64") return "darwin-x64";
  if (platform === "win32" && (arch === "x64" || arch === "arm64"))
    return "win32-x64";
  if (platform === "linux" && arch === "x64") return "linux-x64";
  if (platform === "linux" && arch === "arm64") return "linux-arm64";
  return null;
}

export function binaryFileFor(platform: NodeJS.Platform = process.platform) {
  if (platform === "darwin") return "Chromium.app/Contents/MacOS/Chromium";
  if (platform === "win32") return "chrome.exe";
  return "chrome";
}

export function preferredFormatFor(
  platform: NodeJS.Platform = process.platform,
): PackageFormat {
  if (platform === "win32") return "exe";
  if (platform === "darwin") return "dmg";
  return "tar.xz";
}

export function detectFormat(
  url: string,
  fallback: PackageFormat = "tar.gz",
): PackageFormat {
  const clean = url.split("?")[0].toLowerCase();
  if (clean.endsWith(".dmg")) return "dmg";
  if (clean.endsWith(".exe")) return "exe";
  if (clean.endsWith(".tar.xz") || clean.endsWith(".txz")) return "tar.xz";
  if (clean.endsWith(".tar.gz") || clean.endsWith(".tgz")) return "tar.gz";
  if (clean.endsWith(".zip")) return "zip";
  return fallback;
}

export function compareVersions(a: string, b: string) {
  const pa = a.split(".").map((n) => Number(n) || 0);
  const pb = b.split(".").map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

export const MOLTSKIN_REPO = "yushui2022/Moltskin-Browser";

const MOLTSKIN_BUILDS: Partial<
  Record<PlatformKey, Omit<VendorBuild, "id" | "name">>
> = {
  "darwin-arm64": {
    version: "159.0.8154.113.120",
    file: "Moltskin Browser.app/Contents/MacOS/Chromium",
    format: "tar.gz",
    url: "https://github.com/yushui2022/Moltskin-Browser/releases/download/chromium-kernels/moltskin-kernel-159.0.8154.113-macos-arm64-v120.tar.gz",
    digest: "c32a324c186e2a45b2d44003f85758a59a424e1dad3a0f2258c2a342a2fde420",
    size: 0,
    platform: "darwin-arm64",
  },
  "win32-x64": {
    version: "159.0.8154.113.120",
    file: "chrome.exe",
    format: "zip",
    url: "https://github.com/yushui2022/Moltskin-Browser/releases/download/chromium-kernels/moltskin-kernel-159.0.8154.113-windows-x64-v120.zip",
    digest: "18ca60b624756e1455c66652b6c91a06a709815c010d42b8b8d24e5cba412014",
    size: 0,
    platform: "win32-x64",
  },
  "linux-x64": {
    version: "159.0.8154.113.120",
    file: "chrome",
    format: "tar.gz",
    url: "https://github.com/yushui2022/Moltskin-Browser/releases/download/chromium-kernels/moltskin-kernel-159.0.8154.113-linux-x64-v120.tar.gz",
    digest: "6bf70bbc2387ac37ef25eae34334bde5d04e3f04b9f8fe8a5a156fa006abaf23",
    size: 0,
    platform: "linux-x64",
  },
};

const FINGERPRINT_BUILDS: Partial<
  Record<PlatformKey, Omit<VendorBuild, "id" | "name">>
> = {
  "darwin-arm64": {
    version: "148.0.7778.215",
    file: "Chromium.app/Contents/MacOS/Chromium",
    format: "dmg",
    url: "https://github.com/adryfish/fingerprint-chromium/releases/download/148.0.7778.215/ungoogled-chromium_148.0.7778.215-1.1_macos.dmg",
    digest: "b72f091e2e1a7583eed389c4b8e3534ed355e568af8c8bbf8fc30a25e23ca679",
    size: 140187500,
    platform: "darwin-arm64",
  },
  "darwin-x64": {
    version: "148.0.7778.215",
    file: "Chromium.app/Contents/MacOS/Chromium",
    format: "dmg",
    url: "https://github.com/adryfish/fingerprint-chromium/releases/download/148.0.7778.215/ungoogled-chromium_148.0.7778.215-1.1_macos.dmg",
    digest: "b72f091e2e1a7583eed389c4b8e3534ed355e568af8c8bbf8fc30a25e23ca679",
    size: 140187500,
    platform: "darwin-x64",
  },
  "win32-x64": {
    version: "158.0.8127.107",
    file: "chrome.exe",
    format: "exe",
    url: "https://github.com/adryfish/fingerprint-chromium/releases/download/158.0.8127.107/ungoogled-chromium_158.0.8127.107-1.1_installer_x64.exe",
    digest: "8217ea86f394da41c919dca31cce4ccf5f101d4c274e6f143a277473912c8516",
    size: 138101760,
    platform: "win32-x64",
  },
  "linux-x64": {
    version: "158.0.8127.107",
    file: "chrome",
    format: "tar.xz",
    url: "https://github.com/adryfish/fingerprint-chromium/releases/download/158.0.8127.107/ungoogled-chromium-158.0.8127.107-1-x86_64_linux.tar.xz",
    digest: "c2a1f0aae7e04b66a9e3603275399a15c56fc701658fd9a563e0e075c8050963",
    size: 167293320,
    platform: "linux-x64",
  },
};

const CLOAK_FREE_BUILDS: Partial<
  Record<PlatformKey, Omit<VendorBuild, "id" | "name">>
> = {
  "darwin-arm64": {
    version: "145.0.7632.109.2",
    file: "Chromium.app/Contents/MacOS/Chromium",
    format: "tar.gz",
    url: "https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v145.0.7632.109.2/cloakbrowser-darwin-arm64.tar.gz",
    digest: "505582aa1bd3971c577f70e0cbbe016431702bdb693529abfd943b5bd9120c1c",
    size: 147384149,
    platform: "darwin-arm64",
  },
  "darwin-x64": {
    version: "145.0.7632.109.2",
    file: "Chromium.app/Contents/MacOS/Chromium",
    format: "tar.gz",
    url: "https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v145.0.7632.109.2/cloakbrowser-darwin-x64.tar.gz",
    digest: "a0a061b1945db55b3bbe95986a82b67803311c0fedabb3946e7ab0172273daac",
    size: 158989564,
    platform: "darwin-x64",
  },
  "win32-x64": {
    version: "145.0.7632.109.2",
    file: "chrome.exe",
    format: "zip",
    url: "https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v145.0.7632.109.2/cloakbrowser-windows-x64.zip",
    digest: "ee6e984d077f5d71bf7aeef51e58cb596ee5ab2296ca09e2210a37f88e5485ef",
    size: 552267944,
    platform: "win32-x64",
  },
  "linux-x64": {
    version: "145.0.7632.109.2",
    file: "chrome",
    format: "tar.gz",
    url: "https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v145.0.7632.109.2/cloakbrowser-linux-x64.tar.gz",
    digest: "caf71fa5b85b3fc33253199b52ac58b96b959f00987863b4eef684ecc3cc6077",
    size: 209502642,
    platform: "linux-x64",
  },
};

export const moltskinBuild: VendorBuild = {
  id: "moltskin-browser",
  name: "Moltskin Browser",
  ...MOLTSKIN_BUILDS["darwin-arm64"]!,
};

export const fingerprintBuild: VendorBuild = {
  id: "fingerprint-chromium",
  name: "Fingerprint Chromium",
  ...FINGERPRINT_BUILDS["darwin-arm64"]!,
};

export const cloakBuild: VendorBuild = {
  id: "cloakbrowser",
  name: "CloakBrowser",
  ...CLOAK_FREE_BUILDS["darwin-arm64"]!,
};

export function defaultVendors(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): VendorBuild[] {
  const key = platformKey(platform, arch);
  if (!key) return [];
  const list: VendorBuild[] = [];
  const moltskin = MOLTSKIN_BUILDS[key];
  if (moltskin) {
    list.push({
      id: "moltskin-browser",
      name: "Moltskin Browser",
      ...moltskin,
    });
  }
  const cloak = CLOAK_FREE_BUILDS[key];
  if (cloak) {
    list.push({ id: "cloakbrowser", name: "CloakBrowser", ...cloak });
  }
  const fp = FINGERPRINT_BUILDS[key];
  if (fp) {
    list.push({
      id: "fingerprint-chromium",
      name: "Fingerprint Chromium",
      ...fp,
    });
  }
  return list;
}
