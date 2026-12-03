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
  failing,
  git,
  makeTempDir,
  makeUpstream,
  readRepoFile,
  sh,
} from "./helpers.mjs";

const skill = readRepoFile(SKILL_PATH);

/**
 * 照 SKILL.md 阶段 1 第 3 步原文执行：缓存不存在就 clone；
 * 存在就先跑刷新命令，失败则 clone 到带日期的新目录。返回 bash 结果。
 */
function acquire({ home, url, repoName }) {
  const { clone, refresh, fallback } = acquisitionCommands();
  const script = `
set -u
REPO_NAME=${JSON.stringify(repoName)}
URL=${JSON.stringify(url)}
mkdir -p ~/.cache/repo-insight
if [ -d ~/.cache/repo-insight/\${REPO_NAME} ]; then
  if ${refresh} >/dev/null 2>&1; then echo "refreshed"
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

failing(
  "缓存只按仓库名分目录：先分析 upstream/demo，再分析 fork/demo，刷新命令照样成功，分析的其实是 upstream 的代码",
  (t) => {
    const home = makeTempDir(t);
    const upstream = makeUpstream(t, home, HISTORY, "demo");
    assert.equal(acquire({ home, url: upstream.url, repoName: "demo" }).status, 0);

    // 另一个 owner 下同名的 fork，多了一个提交
    const fork = makeUpstream(t, home, HISTORY, "demo");
    addCommit(fork.work, home, {
      date: "2025-11-20",
      files: { "src/fork-only.js": "fork\n" },
    });
    git(["push", "-q", "upstream", "main"], { cwd: fork.work, home });

    const r = acquire({ home, url: fork.url, repoName: "demo" });
    assert.equal(r.status, 0, r.stderr);
    const dir = cacheDir(home, "demo");
    // 预期：要么换目录、要么报错；实际：沿用 upstream 的缓存，fork 独有的文件不存在
    assert.equal(
      git(["remote", "get-url", "origin"], { cwd: dir, home }),
      fork.url,
      "缓存目录的 origin 仍是先前那个仓库，本次要分析的仓库根本没被拉下来",
    );
  },
);

failing(
  "Linux 上 `~/.Trash/` 不存在时，按写法 `mv` 旧缓存进 `~/.Trash/` 会把旧缓存改名成 ~/.Trash 本身",
  (t) => {
    const home = makeTempDir(t);
    const up = makeUpstream(t, home, HISTORY);
    assert.equal(acquire({ home, url: up.url, repoName: "demo" }).status, 0);
    assert.match(skill, /旧目录收工时 `mv` 进 `~\/\.Trash\/`/u);

    const r = sh("mv ~/.cache/repo-insight/demo ~/.Trash/", { home });
    assert.equal(r.status, 0, r.stderr);
    // 预期：旧缓存成为回收站里的一个子目录 ~/.Trash/demo
    assert.ok(
      existsSync(path.join(home, ".Trash/demo")),
      "~/.Trash 不存在时 mv 直接把 demo 改名成了 ~/.Trash（.git 就在 ~/.Trash 下面），下一个旧缓存会被塞进这个仓库里",
    );
  },
);
