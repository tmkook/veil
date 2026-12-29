import { test, expect } from "bun:test";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

test("单命令发布只推送 main 与对应版本标签，测试失败恢复版本，推送失败复用标签", () => {
  const root = mkdtempSync(join(tmpdir(), "veil-release-test-"));
  const remote = join(root, "remote.git");
  const cwd = join(root, "work");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const run = (fail = false) =>
    Bun.spawnSync([process.execPath, "run", "release"], {
      cwd,
      env: { ...process.env, TEST_FAIL: fail ? "1" : "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
  const file = join(cwd, "package.json");
  const version = () => JSON.parse(readFileSync(file, "utf8")).version;
  try {
    mkdirSync(join(cwd, "tools"), { recursive: true });
    for (const script of ["version.ts", "release.ts"])
      copyFileSync(
        join(import.meta.dir, "../tools", script),
        join(cwd, "tools", script),
      );
    writeFileSync(
      file,
      JSON.stringify({
        version: "0.0.9",
        scripts: { release: "bun tools/release.ts", check: "bun check.js" },
      }),
    );
    writeFileSync(
      join(cwd, "check.js"),
      "process.exit(Number(process.env.TEST_FAIL))",
    );
    git("init", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.org");
    git("config", "commit.gpgsign", "false");
    git("config", "tag.gpgsign", "false");
    git("add", ".");
    git("commit", "-m", "init");
    git("init", "--bare", remote);
    git("remote", "add", "origin", remote);
    git("push", "origin", "main");
    writeFileSync(join(cwd, "private.js"), "untracked");
    expect(run(true).success).toBe(false);
    expect(version()).toBe("0.0.9");
    expect(git("tag")).toBe("");
    git("remote", "set-url", "--push", "origin", join(root, "missing.git"));
    expect(run().success).toBe(false);
    expect(version()).toBe("0.1.0");
    expect(git("tag")).toBe("v0.1.0");
    const head = git("rev-parse", "HEAD");
    git("remote", "set-url", "--push", "origin", remote);
    const result = run();
    expect(result.success, result.stderr.toString()).toBe(true);
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(
      git("--git-dir=" + remote, "rev-parse", "refs/tags/v0.1.0^{commit}"),
    ).toBe(head);
    expect(git("--git-dir=" + remote, "rev-parse", "refs/heads/main")).toBe(
      head,
    );
    expect(git("status", "--porcelain")).toBe("?? private.js");
    writeFileSync(file, "{}");
    expect(run().success).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("{}");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
