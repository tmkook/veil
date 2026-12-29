import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nextVersion } from "./version";

const root = join(import.meta.dir, "..");
const file = join(root, "package.json");
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
function run(program: string, ...args: string[]) {
  execFileSync(program, args, { cwd: root, stdio: "inherit" });
}

function release() {
  if (process.argv.length > 2)
    throw Error("请直接执行 bun run release，无需传入版本号");
  if (git("branch", "--show-current") !== "main")
    throw Error("请在 main 分支发布");
  if (git("status", "--porcelain", "--untracked-files=no"))
    throw Error("请先提交已跟踪文件的修改");
  const source = readFileSync(file, "utf8");
  const pkg = JSON.parse(source);
  const current = "v" + pkg.version;
  const next = "v" + nextVersion(pkg.version);
  const head = git("rev-parse", "HEAD");
  run("git", "fetch", "--no-tags", "origin", "refs/heads/main");
  if (
    git("merge-base", "HEAD", "FETCH_HEAD") !== git("rev-parse", "FETCH_HEAD")
  )
    throw Error("本地 main 落后于远端，请先同步");
  const tags = git(
    "ls-remote",
    "--tags",
    "--refs",
    "origin",
    "refs/tags/" + current,
    "refs/tags/" + next,
  );
  const remoteHas = (tag: string) =>
    tags.split("\n").some((line) => line.endsWith("\trefs/tags/" + tag));
  // A failed tag or atomic push leaves the version commit available for a retry.
  const retry =
    git("log", "-1", "--format=%s") === "Release " + current &&
    !remoteHas(current);
  const tag = retry ? current : next;
  const exists = git("tag", "--list", tag);
  if (
    remoteHas(tag) ||
    (exists && (!retry || git("rev-parse", tag + "^{commit}") !== head))
  )
    throw Error(tag + " 已存在，请检查标签");
  const updated =
    JSON.stringify({ ...pkg, version: tag.slice(1) }, null, 2) + "\n";
  console.log(retry ? "继续发布 " + tag : current + " → " + tag);
  if (!retry) writeFileSync(file, updated);
  try {
    run(process.execPath, "run", "check");
    if (
      git("rev-parse", "HEAD") !== head ||
      git("branch", "--show-current") !== "main" ||
      readFileSync(file, "utf8") !== (retry ? source : updated)
    )
      throw Error("测试期间分支或版本发生变化，已停止发布");
    if (!retry)
      run(
        "git",
        "commit",
        "-m",
        "Release " + tag,
        "--only",
        "--",
        "package.json",
      );
  } catch (error) {
    if (
      !retry &&
      git("rev-parse", "HEAD") === head &&
      readFileSync(file, "utf8") === updated
    )
      writeFileSync(file, source);
    throw error;
  }
  if (!exists) run("git", "tag", "-a", tag, "-m", "Veil " + tag);
  run(
    "git",
    "push",
    "--atomic",
    "origin",
    "refs/heads/main",
    "refs/tags/" + tag,
  );
  console.log(tag + " 已推送，请在 GitHub Actions 查看 Release 构建结果");
}

try {
  release();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
