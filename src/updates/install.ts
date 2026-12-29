// Run only after the service has stopped, using a copy of Bun outside the install directory.
import { rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { WindowsUpdate, readKey, setup } from "./windows";
import { spawnSync } from "node:child_process";

export function install(dir: string, home: string) {
  const update = new WindowsUpdate(dir, readKey(home));
  const release = update.check();
  const result = spawnSync(
    join(dir, setup),
    [
      "/VERYSILENT",
      "/SUPPRESSMSGBOXES",
      "/NORESTART",
      "/SP-",
      "/NOCLOSEAPPLICATIONS",
      "/DIR=" + home,
    ],
    { cwd: dir, windowsHide: true },
  );
  if (
    result.status !== 0 ||
    "v" +
      JSON.parse(readFileSync(join(home, "package.json"), "utf8")).version !==
      release.tag
  )
    throw Error("Setup failed");
}
if (import.meta.main) {
  const dir = resolve(process.env.PROFILE_ROOT!, "updates");
  try {
    install(dir, process.cwd());
    rmSync(join(dir, setup), { force: true });
    rmSync(join(dir, "release.json"), { force: true });
  } catch (error) {
    writeFileSync(join(dir, "failed"), "1");
    console.error(error);
    process.exitCode = 1;
  }
}
