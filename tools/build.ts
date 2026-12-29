import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { stage } from "./pack";

async function buildWindows() {
  mkdirSync("dist", { recursive: true });
  const dir = process.env.VEIL_WIN_OUT || mkdtempSync("dist/Veil-win-");
  mkdirSync(dir, { recursive: true });
  await stage(dir);
  copyFileSync(process.execPath, join(dir, "bun.exe"));
  copyFileSync("windows/Veil.cmd", join(dir, "Veil.cmd"));
  const key = (await Bun.file("tools/update.pub").text()).trim();
  if (
    Buffer.from(key, "base64").length !== 32 ||
    Buffer.from(key, "base64").toString("base64") !== key
  )
    throw Error("Invalid update key");
  await Bun.write(join(dir, "update.pub"), key);
  console.log("Portable build", dir);
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--clean") {
  rmSync(join(import.meta.dir, "../dist"), {
    recursive: true,
    force: true,
    maxRetries: 3,
  });
} else if (args.length) {
  throw Error("Use bun run build or bun run clean");
} else if (process.platform === "darwin" && process.arch === "arm64") {
  execFileSync("bash", ["macos/build.sh"], { stdio: "inherit" });
} else if (process.platform === "win32" && process.arch === "x64") {
  await buildWindows();
} else {
  throw Error("Veil builds require macOS arm64 or Windows x64");
}
