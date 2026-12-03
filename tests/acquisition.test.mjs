// 第 3 处：阶段 1「项目获取」——agent 照 SKILL.md 原文去 clone / 刷新外来仓库。
// 这是技能里唯一会往用户磁盘写外来代码的一步，写法错了要么静默分析错代码，要么删掉用户的缓存。
// 命令一律从 SKILL.md 原文里抠出来再执行（改 SKILL.md 测试就会跟着变），
// 上游仓库用本地 file:// 裸仓库代替，HOME 指到临时目录，不联网、不碰真实 ~/.cache。
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  SKILL_PATH,
  acquisitionCommands,
  addCommit,
  git,
  makeTempDir,
  makeUpstream,
  readRepoFile,
  sh,
} from "./helpers.mjs";

const skill = readRepoFile(SKILL_PATH);

/**
 * 照 SKILL.md 阶段 1 第 3 步原文执行：缓存不存在就 clone；
 * 存在就先核对缓存的来源地址是不是本次要分析的仓库，不是就另 clone 到带 owner 的目录；
 * 是同一个仓库才跑刷新命令，失败则 clone 到带日期的新目录。返回 bash 结果。
 */
function acquire({ home, url, repoName, owner = "someone" }) {
  const { clone, refresh, fallback, origin, otherRepo } = acquisitionCommands();
  const script = `
set -u
REPO_NAME=${JSON.stringify(repoName)}
OWNER=${JSON.stringify(owner)}
URL=${JSON.stringify(url)}
norm() { printf '%s' "$1" | sed -E 's#^[a-z+]+://##; s#\\.git$##; s#/+$##' | tr '[:upper:]' '[:lower:]'; }
mkdir -p ~/.cache/repo-insight
if [ -d ~/.cache/repo-insight/\${REPO_NAME} ]; then
  if [ "$(norm "$(${origin})")" != "$(norm "$URL")" ]; then
    ${clone} -q "$URL" ${otherRepo} && echo "other-repo:$(basename ${otherRepo})"
  elif ${refresh} >/dev/null 2>&1; then echo "refreshed"
  else ${clone} -q "$URL" ${fallback} && echo "fallback:$(basename ${fallback})"
  fi
else
  ${clone} -q "$URL" ~/.cache/repo-insight/\${REPO_NAME} && echo "cloned"
fi`;
  return sh(script, { home });
}

const cacheDir = (home, name) => path.join(home, ".cache/repo-insight", name);
const head = (dir, home) => git(["rev-parse", "HEAD"], { cwd: dir, home });

const HISTORY = [
  { date: "2025-01-10", files: { "src/index.js": "v1\n" } },
  { date: "2025-02-28", files: { "src/index.js": "v2\n" } },
  { date: "2025-10-16", files: { "README.md": "# demo\n" } },
];

test("能从 SKILL.md 原文里抠出 clone / 刷新 / 新目录三条写法", () => {
  const cmds = acquisitionCommands();
  assert.match(cmds.clone, /^git clone /);
  assert.match(cmds.refresh, /pull --ff-only$/);
  assert.match(cmds.fallback, /\$\(date \+%Y%m%d\)$/);
});

test("首次获取：克隆出完整提交历史，不是浅克隆，放在 ~/.cache 而不是工作区", (t) => {
  const home = makeTempDir(t);
  const up = makeUpstream(t, home, HISTORY);
  const r = acquire({ home, url: up.url, repoName: "demo" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "cloned");
  const dir = cacheDir(home, "demo");
  assert.equal(
    git(["rev-parse", "--is-shallow-repository"], { cwd: dir, home }),
    "false",
  );
  assert.equal(git(["rev-list", "--count", "HEAD"], { cwd: dir, home }), "3");
  assert.ok(!existsSync(path.join(home, "repo-analyses")), "不该在工作区里 clone");
});

test("缓存已存在、上游有新提交：原地快进，不另起目录", (t) => {
  const home = makeTempDir(t);
  const up = makeUpstream(t, home, HISTORY);
  assert.equal(acquire({ home, url: up.url, repoName: "demo" }).status, 0);
  addCommit(up.work, home, { date: "2025-11-01", files: { "src/index.js": "v3\n" } });
  git(["push", "-q", "upstream", "main"], { cwd: up.work, home });

  const r = acquire({ home, url: up.url, repoName: "demo" });
  assert.equal(r.stdout.trim(), "refreshed", r.stderr);
  const dir = cacheDir(home, "demo");
  assert.equal(git(["rev-list", "--count", "HEAD"], { cwd: dir, home }), "4");
  assert.deepEqual(readdirSync(path.join(home, ".cache/repo-insight")), ["demo"]);
});

test("缓存已存在、上游改写了历史：旧缓存原样保留（不删、不 reset），新历史进带日期的新目录", (t) => {
  const home = makeTempDir(t);
  const up = makeUpstream(t, home, HISTORY);
  assert.equal(acquire({ home, url: up.url, repoName: "demo" }).status, 0);
  const dir = cacheDir(home, "demo");
  const before = head(dir, home);

  // 上游 force-push 一条全新的历史
  git(["checkout", "-q", "--orphan", "rewritten"], { cwd: up.work, home });
  git(["rm", "-q", "-rf", "."], { cwd: up.work, home });
  addCommit(up.work, home, { date: "2025-12-01", files: { "src/new.js": "x\n" } });
  git(["push", "-q", "-f", "upstream", "rewritten:main"], { cwd: up.work, home });

  const r = acquire({ home, url: up.url, repoName: "demo" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /^fallback:demo-\d{8}$/);
  assert.equal(head(dir, home), before, "旧缓存的 HEAD 被动过了");
  assert.ok(existsSync(path.join(dir, "src/index.js")), "旧缓存的文件不见了");
  const fresh = cacheDir(home, r.stdout.trim().slice("fallback:".length));
  assert.ok(existsSync(path.join(fresh, "src/new.js")));
});

// ---- 疑似 bug ----

test("同名 fork 不会沿用上游的缓存：来源地址对不上就另 clone 到带 owner 的目录，原缓存不动", (t) => {
  const home = makeTempDir(t);
  const upstream = makeUpstream(t, home, HISTORY, "demo");
  assert.equal(acquire({ home, url: upstream.url, repoName: "demo", owner: "upstream" }).status, 0);
  const dir = cacheDir(home, "demo");
  const before = head(dir, home);

  // 另一个 owner 下同名的 fork，多了一个提交
  const fork = makeUpstream(t, home, HISTORY, "demo");
  addCommit(fork.work, home, {
    date: "2025-11-20",
    files: { "src/fork-only.js": "fork\n" },
  });
  git(["push", "-q", "upstream", "main"], { cwd: fork.work, home });

  const r = acquire({ home, url: fork.url, repoName: "demo", owner: "forker" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "other-repo:demo--forker");
  const forkDir = cacheDir(home, "demo--forker");
  assert.equal(git(["remote", "get-url", "origin"], { cwd: forkDir, home }), fork.url);
  assert.ok(existsSync(path.join(forkDir, "src/fork-only.js")), "fork 独有的文件没拉下来");
  // 原来的上游缓存原样留着
  assert.equal(git(["remote", "get-url", "origin"], { cwd: dir, home }), upstream.url);
  assert.equal(head(dir, home), before, "上游缓存的 HEAD 被动过了");
  assert.ok(!existsSync(path.join(dir, "src/fork-only.js")));
});

test("同一个仓库换一种地址写法（带不带 .git、末尾斜杠、大小写）仍算同一个，照常刷新", (t) => {
  const home = makeTempDir(t);
  const up = makeUpstream(t, home, HISTORY, "demo");
  assert.equal(acquire({ home, url: up.url, repoName: "demo" }).status, 0);
  const variant = up.url.endsWith(".git") ? up.url.slice(0, -4) : `${up.url}/`;
  const r = acquire({ home, url: variant, repoName: "demo" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "refreshed");
});

test("`~/.Trash/` 不存在时，照写法把旧缓存移进回收站，旧缓存成为回收站里的子目录", (t) => {
  const home = makeTempDir(t);
  const up = makeUpstream(t, home, HISTORY);
  assert.equal(acquire({ home, url: up.url, repoName: "demo" }).status, 0);
  assert.ok(!existsSync(path.join(home, ".Trash")));

  const r = sh(acquisitionCommands().trash("~/.cache/repo-insight/demo"), { home });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(path.join(home, ".Trash/demo/.git")), "旧缓存应当是 ~/.Trash/demo");
  assert.ok(!existsSync(path.join(home, ".Trash/.git")), "旧缓存被改名成了 ~/.Trash 本身");
});
