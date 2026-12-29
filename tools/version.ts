import { readFileSync, writeFileSync } from "node:fs";

export function nextVersion(version: string): string {
  if (!/^(0|[1-9]\d*)\.\d\.\d$/.test(version)) {
    throw new Error(
      "Expected major.minor.patch with single-digit minor and patch",
    );
  }
  const [major, minor, patch] = version.split(".");
  if (patch !== "9") return `${major}.${minor}.${Number(patch) + 1}`;
  if (minor !== "9") return `${major}.${Number(minor) + 1}.0`;
  return `${BigInt(major) + 1n}.0.0`;
}

if (import.meta.main) {
  const file = new URL("../package.json", import.meta.url);
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  const previous = pkg.version;
  pkg.version = nextVersion(previous);
  writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
  console.log(`${previous} → ${pkg.version}`);
}
