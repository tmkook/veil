import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAccelerator, saveAccelerator } from "@/core/downloads";
import { defaultVendors } from "@/engines/catalog";
import { downloadAccelerators, githubDownloadUrl } from "@/shared/downloads";

test("四个节点加速 GitHub 下载，保留路径，不重复拼接或转发凭据", () => {
  const url = "https://github.com/owner/repo/releases/download/v1.0/file.zip";
  expect(githubDownloadUrl(url, "")).toBe(url);
  for (const prefix of downloadAccelerators) {
    for (const source of [
      url,
      "https://raw.githubusercontent.com/owner/repo/main/test.js",
      "https://github.com/owner/repo/releases/latest/download/file.zip",
      "https://github.com/owner/repo/archive/refs/heads/main.zip",
      ...[
        ...defaultVendors("win32", "x64"),
        ...defaultVendors("darwin", "arm64"),
      ].map((v) => v.url),
    ]) {
      expect(githubDownloadUrl(source, prefix)).toBe(prefix + source);
    }
    for (const direct of [
      url + "?token=private",
      prefix + url,
      url.replace("github.com", "github.com.example.org"),
      "https://github.com/owner/repo/releases.atom",
      "http://127.0.0.1:4321/test.zip",
      "https://user:pass@github.com/owner/repo/releases/download/v1/file",
      "https://api.github.com/repos/tmkook/veil/releases/latest",
    ]) {
      expect(githubDownloadUrl(direct, prefix)).toBe(direct);
    }
  }
});
test("全局下载加速默认直连、持久化、拒绝自定义节点并可恢复直连", () => {
  const dir = mkdtempSync(join(tmpdir(), "veil-accelerator-"));
  try {
    expect(readAccelerator(dir)).toBe("");
    for (const value of downloadAccelerators) {
      saveAccelerator(dir, value);
      expect(readAccelerator(dir)).toBe(value);
    }
    expect(() => saveAccelerator(dir, "https://other.example/")).toThrow(
      "invalid-accelerator",
    );
    expect(readAccelerator(dir)).toBe(downloadAccelerators[3]);
    saveAccelerator(dir, "");
    expect(readAccelerator(dir)).toBe("");
    writeFileSync(join(dir, "download-accelerator"), "https://other.example/");
    expect(readAccelerator(dir)).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
