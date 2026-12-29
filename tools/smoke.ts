import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version, dependencies } from "../package.json";

export function smoke(
  dir: string,
  bunPath = join(
    dir,
    process.platform === "win32" ? "bun.exe" : "../../Helpers/bun",
  ),
) {
  const licenses = join(dir, "licenses");
  const index = readFileSync(join(licenses, "INDEX.txt"), "utf8");
  const entries = index.split("\n");
  for (const name of ["Bun", ...Object.keys(dependencies)]) {
    const i = entries.findIndex((line) => line.startsWith(name + " "));
    if (
      i === -1 ||
      !entries[i + 1]?.startsWith("  " + name.replaceAll("/", "-") + "-")
    )
      throw Error("Missing license for " + name);
  }
  if (
    process.platform === "darwin" &&
    bunPath !== process.execPath &&
    !entries.includes("  Sparkle-LICENSE")
  )
    throw Error("Missing Sparkle license");
  for (const line of entries) {
    if (!line.startsWith("  ")) continue;
    const file = line.trim();
    if (!readFileSync(join(licenses, file), "utf8").trim())
      throw Error("Empty packaged notice: " + file);
  }
  const root = mkdtempSync(join(tmpdir(), "veil-smoke-"));
  try {
    const result = Bun.spawnSync(
      [
        bunPath,
        "--no-install",
        "-e",
        `
      const { app } = await import("./src/main.ts");
      const { runPlaywright } = await import("./src/automation/runner.ts");
      const report = await runPlaywright({
        code: "return typeof playwright.chromium.launch",
        meta: {timeoutMs: 10000, name: "smoke"},
      }, {}, {id: "smoke", name: "smoke", device: "Windows"});
      if(report.result !== "function") throw Error("Missing Playwright worker");
      const host = "127.0.0.1:4321";
      for (const path of ["/", "/api", "/ui.js", "/ui.css", "/basecoat.css", "/icon.png"]) {
        const res = await app.request("http://" + host + path, { headers: { host } });
        if (!res.ok || !(await res.clone().arrayBuffer()).byteLength) throw Error(path);
        if (path === "/api" && (await res.json()).version !== ${JSON.stringify(version)})
          throw Error("Incorrect package version");
      }
    `,
      ],
      {
        cwd: dir,
        env: { ...process.env, PROFILE_ROOT: root, PORT: "4321" },
        stdout: "inherit",
        stderr: "inherit",
        timeout: 30000,
      },
    );
    if (!result.success) throw Error("Packaged app smoke test failed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
if (import.meta.main) smoke(resolve(process.argv[2]));
