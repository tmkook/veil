import { expect, test } from "bun:test";
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  existsSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectLicenses } from "../../tools/licenses";
import { stage } from "../../tools/pack";
import { smoke } from "../../tools/smoke";

test("独立目录加载预构建前端、服务入口和 Playwright Worker", async () => {
  const dir = mkdtempSync(join(tmpdir(), "Veil staged app "));
  try {
    await stage(dir);
    expect(existsSync(join(dir, "src/ui/main.tsx"))).toBe(false);
    expect(existsSync(join(dir, "src/ui.js"))).toBe(true);
    const output = join(dir, "licenses");
    const sources = {
      "Bun-LICENSE.md": "licenses/Bun-LICENSE.md",
      "basecoat-css-LICENSE.md": "node_modules/basecoat-css/LICENSE.md",
      "lucide-LICENSE": "node_modules/lucide/LICENSE",
      "hono-LICENSE": "node_modules/hono/LICENSE",
      "playwright-core-LICENSE": "node_modules/playwright-core/LICENSE",
      "playwright-core-NOTICE": "node_modules/playwright-core/NOTICE",
      "playwright-core-ThirdPartyNotices.txt":
        "node_modules/playwright-core/ThirdPartyNotices.txt",
    };
    expect(readdirSync(output).sort()).toEqual(
      [...Object.keys(sources), "INDEX.txt"].sort(),
    );
    for (const [file, source] of Object.entries(sources)) {
      expect(
        readFileSync(join(output, file)).equals(readFileSync(source)),
      ).toBe(true);
    }
    smoke(dir, process.execPath);
    rmSync(join(output, "playwright-core-NOTICE"));
    expect(() => smoke(dir, process.execPath)).toThrow(
      "playwright-core-NOTICE",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);

test("macOS 按构建版本收录 Sparkle 许可，拒绝空文件", () => {
  const dir = mkdtempSync(join(tmpdir(), "Veil notices "));
  try {
    const sparkle = { version: "test-version", license: join(dir, "LICENSE") };
    writeFileSync(sparkle.license, "test license");
    collectLicenses(dir, sparkle);
    expect(readFileSync(join(dir, "licenses/Sparkle-LICENSE"), "utf8")).toBe(
      "test license",
    );
    expect(readFileSync(join(dir, "licenses/INDEX.txt"), "utf8")).toContain(
      "Sparkle test-version",
    );
    writeFileSync(sparkle.license, " ");
    expect(() => collectLicenses(dir, sparkle)).toThrow("Empty license");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
