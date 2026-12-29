import { readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  isDownloadAccelerator,
  type DownloadAccelerator,
} from "@/shared/downloads";

// Sparkle reads this same file at download time, including scheduled updates.
const fileName = "download-accelerator";
export function readAccelerator(root: string): DownloadAccelerator {
  try {
    const value = readFileSync(join(root, fileName), "utf8");
    if (isDownloadAccelerator(value)) return value;
  } catch {}
  return "";
}
export function saveAccelerator(root: string, value: unknown) {
  if (!isDownloadAccelerator(value)) throw Error("invalid-accelerator");
  const file = join(root, fileName);
  const tmp = file + "." + crypto.randomUUID();
  try {
    writeFileSync(tmp, value, { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  return value;
}
