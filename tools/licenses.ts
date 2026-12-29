import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dependencies } from "../package.json";

export type Sparkle = { license: string; version: string };
const licenseFile = /^(?:licen[cs]es?|copying)(?:[._ -]|$)/i;
const noticeFile =
  /^(?:notices?|third[._ -]?party[._ -]?(?:notices?|licen[cs]es?))(?:[._ -]|$)/i;

export function collectLicenses(dir: string, sparkle?: Sparkle) {
  const output = join(dir, "licenses");
  mkdirSync(output, { recursive: true });
  const index = ["Veil — Third-party notices", ""];
  function include(
    name: string,
    version: string,
    files: Record<string, string>,
  ) {
    index.push(name + " " + version);
    for (const [dest, path] of Object.entries(files)) {
      const text = readFileSync(path);
      if (!text.toString().trim())
        throw Error("Empty license or notice: " + path);
      writeFileSync(join(output, dest), text);
      index.push("  " + dest);
    }
    index.push("");
  }

  include("Bun", Bun.version, { "Bun-LICENSE.md": "licenses/Bun-LICENSE.md" });
  for (const name of Object.keys(dependencies).sort()) {
    const root = join("node_modules", name);
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const files = readdirSync(root, { withFileTypes: true })
      .filter(
        (item) =>
          item.isFile() &&
          (licenseFile.test(item.name) || noticeFile.test(item.name)),
      )
      .map((item) => item.name)
      .sort();
    if (!files.some((file) => licenseFile.test(file)))
      throw Error("Missing license for " + name);
    if (
      name === "playwright-core" &&
      (!files.includes("NOTICE") || !files.includes("ThirdPartyNotices.txt"))
    )
      throw Error("Missing Playwright notices");
    include(
      name,
      pkg.version,
      Object.fromEntries(
        files.map((file) => [
          name.replaceAll("/", "-") + "-" + file,
          join(root, file),
        ]),
      ),
    );
  }
  if (sparkle)
    include("Sparkle", sparkle.version, { "Sparkle-LICENSE": sparkle.license });
  writeFileSync(join(output, "INDEX.txt"), index.join("\n"));
}
