import { cpSync, existsSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { collectLicenses, type Sparkle } from "./licenses";
export async function stage(dir: string, sparkle?: Sparkle) {
  mkdirSync(dir, { recursive: true });
  for (const item of ["src", "tsconfig.json", "package.json", "LICENSE"])
    cpSync(item, join(dir, item), {
      recursive: true,
      filter: (path) => path !== join("src", "ui"),
    });
  // Only the compiled bundle and stylesheet are needed by the webview.
  mkdirSync(join(dir, "src/ui/styles"), { recursive: true });
  copyFileSync("src/ui/styles/main.css", join(dir, "src/ui/styles/main.css"));
  const built = await Bun.build({
    entrypoints: ["src/ui/main.tsx"],
    target: "browser",
    minify: true,
  });
  if (!built.success) throw new AggregateError(built.logs);
  await Bun.write(join(dir, "src/ui.js"), built.outputs[0]);
  const deps = join(dir, "node_modules");
  mkdirSync(deps, { recursive: true });
  for (const pkg of ["hono", "playwright-core"]) {
    cpSync("node_modules/" + pkg, join(deps, pkg), {
      recursive: true,
      dereference: true,
    });
  }
  const styles = "node_modules/basecoat-css";
  copyFileSync(
    styles + "/dist/basecoat.cdn.min.css",
    join(dir, "src/basecoat.css"),
  );
  collectLicenses(dir, sparkle);
  if (!existsSync(join(dir, "src/automation/worker.ts")))
    throw Error("Missing runner");
}
if (import.meta.main) {
  const [, , dir, license, version] = process.argv;
  if (!dir || Boolean(license) !== Boolean(version))
    throw Error(
      "Usage: bun tools/pack.ts <dir> [sparkle-license sparkle-version]",
    );
  await stage(dir, license ? { license, version } : undefined);
}
