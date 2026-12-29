import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  chmodSync,
} from "node:fs";
import { join } from "node:path";
import type { VendorBuild } from "./catalog";
import { downloadPackage } from "./download";
async function run(args: string[], env?: Record<string, string | undefined>) {
  const child = Bun.spawn(args, {
    stdout: "ignore",
    stderr: "inherit",
    ...(env ? { env } : {}),
  });
  if (await child.exited) throw Error("engine-install");
}

function flattenSingleSubdir(destDir: string) {
  const entries = readdirSync(destDir);
  if (entries.length !== 1) return;
  if (entries[0].endsWith(".app")) return;
  const sub = join(destDir, entries[0]);
  if (!statSync(sub).isDirectory()) return;
  for (const child of readdirSync(sub)) {
    renameSync(join(sub, child), join(destDir, child));
  }
  rmdirSync(sub);
}

export async function installDiskImage(
  root: string,
  tmp: string,
  dmgPath: string,
  progress: (n: number) => void,
) {
  const mount = join(root, ".mount-" + crypto.randomUUID());
  mkdirSync(mount, { recursive: true });
  await run([
    "hdiutil",
    "attach",
    "-readonly",
    "-nobrowse",
    "-noautoopen",
    "-mountpoint",
    mount,
    dmgPath,
  ]);
  try {
    const appName =
      readdirSync(mount).find((f) => f.endsWith(".app")) || "Chromium.app";
    await run(["ditto", join(mount, appName), join(tmp, "Chromium.app")]);
    try {
      await run(["xattr", "-cr", join(tmp, "Chromium.app")]);
    } catch {}
  } finally {
    await run(["hdiutil", "detach", mount]).catch(() =>
      run(["hdiutil", "detach", "-force", mount]),
    );
    if (existsSync(mount)) rmdirSync(mount);
  }
  progress(98);
}

async function installWindowsExe(exePath: string, tmp: string) {
  // Strategy 1: Portable unpack of Chromium mini_installer.exe via 7z if available
  const sevenZipCandidates = [
    "7z",
    "C:\\Program Files\\7-Zip\\7z.exe",
    "C:\\Program Files (x86)\\7-Zip\\7z.exe",
  ];
  for (const bin of sevenZipCandidates) {
    try {
      const unpack = join(tmp, ".unpack");
      mkdirSync(unpack, { recursive: true });
      const p1 = Bun.spawn([bin, "x", "-y", `-o${unpack}`, exePath], {
        stdout: "ignore",
        stderr: "ignore",
      });
      if ((await p1.exited) === 0) {
        const inner7z = readdirSync(unpack).find((f) =>
          f.toLowerCase().endsWith(".7z"),
        );
        if (inner7z) {
          const p2 = Bun.spawn(
            [bin, "x", "-y", `-o${unpack}`, join(unpack, inner7z)],
            { stdout: "ignore", stderr: "ignore" },
          );
          if ((await p2.exited) === 0) {
            const chromeBin = join(unpack, "Chrome-bin");
            if (existsSync(join(chromeBin, "chrome.exe"))) {
              for (const item of readdirSync(chromeBin)) {
                renameSync(join(chromeBin, item), join(tmp, item));
              }
              rmSync(unpack, { recursive: true, force: true });
              return;
            }
          }
        }
      }
      rmSync(unpack, { recursive: true, force: true });
    } catch {}
  }

  throw Error("engine-7zip-required");
}

async function installZipArchive(zipPath: string, tmp: string) {
  if (process.platform === "win32") {
    await run(
      [
        "powershell",
        "-NoProfile",
        "-Command",
        "Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:ENG_ZIP, $env:ENG_DEST)",
      ],
      { ...process.env, ENG_ZIP: zipPath, ENG_DEST: tmp },
    );
  } else {
    await run(["unzip", "-q", "-o", zipPath, "-d", tmp]);
  }
  flattenSingleSubdir(tmp);
}

async function installTarArchive(tarPath: string, tmp: string, xz = false) {
  await run(["tar", xz ? "-xJf" : "-xzf", tarPath, "-C", tmp]);
  flattenSingleSubdir(tmp);
}

export async function installVendor(
  root: string,
  tmp: string,
  vendor: VendorBuild,
  progress: (n: number) => void,
) {
  const pkg = await downloadPackage(root, vendor, progress);
  if (vendor.format === "dmg") {
    await installDiskImage(root, tmp, pkg, progress);
  } else if (vendor.format === "exe") {
    await installWindowsExe(pkg, tmp);
  } else if (vendor.format === "zip") {
    await installZipArchive(pkg, tmp);
  } else if (vendor.format === "tar.xz") {
    await installTarArchive(pkg, tmp, true);
  } else {
    await installTarArchive(pkg, tmp, false);
  }
  const binary = join(tmp, vendor.file);
  if (process.platform === "darwin" && !existsSync(binary)) {
    const expectedApp = vendor.file.split("/")[0];
    if (expectedApp.endsWith(".app")) {
      const foundApp = readdirSync(tmp).find((f) => f.endsWith(".app"));
      if (foundApp && foundApp !== expectedApp) {
        renameSync(join(tmp, foundApp), join(tmp, expectedApp));
      }
    }
  }
  if (process.platform !== "win32" && existsSync(binary)) {
    try {
      chmodSync(binary, 0o755);
    } catch {}
  }
  if (process.platform === "darwin") {
    try {
      await run(["xattr", "-cr", tmp]);
    } catch {}
  }
  progress(99);
  return pkg;
}
