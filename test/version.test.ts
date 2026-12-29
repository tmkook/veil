import { expect, test } from "bun:test";
import { nextVersion } from "../tools/version";

test("版本号从 0.0.1 开始，补丁号和次版本号逢十进一", () => {
  for (const [current, next] of [
    ["0.0.0", "0.0.1"],
    ["0.0.1", "0.0.2"],
    ["0.0.9", "0.1.0"],
    ["0.9.9", "1.0.0"],
    ["9.9.9", "10.0.0"],
    ["10.0.9", "10.1.0"],
  ])
    expect(nextVersion(current)).toBe(next);
});

test("拒绝非规范版本，避免意外跳号", () => {
  for (const invalid of [
    "00.0.1",
    "0.10.0",
    "1.2.10",
    "v1.0.0",
    "1.0.0-rc",
    "1.0",
  ]) {
    expect(() => nextVersion(invalid)).toThrow();
  }
});
