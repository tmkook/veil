import { stage } from "./pack";
import { join } from "node:path";
import { copyFileSync, mkdtempSync, mkdirSync } from "node:fs";
if (process.platform !== "win32")
  throw Error("Run bun run build:win on Windows using Windows Bun");
mkdirSync("dist", { recursive: true });
const dir = process.env.VEIL_WIN_OUT || mkdtempSync("dist/Veil-win-");
mkdirSync(dir, { recursive: true });
await stage(dir);
copyFileSync(process.execPath, join(dir, "bun.exe"));
copyFileSync("windows/Veil.cmd", join(dir, "Veil.cmd"));
console.log("Portable build", dir);
{
  const key = (await Bun.file("tools/update.pub").text()).trim();
  if (
    Buffer.from(key, "base64").length !== 32 ||
    Buffer.from(key, "base64").toString("base64") !== key
  )
    throw Error("Invalid update key");
  await Bun.write(join(dir, "update.pub"), key);
}
