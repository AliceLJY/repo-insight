// 测试共用工具：只用 Node 内置模块，不联网、不碰真实 HOME。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

export const testsDir = path.dirname(fileURLToPath(import.meta.url));
export const rootDir = path.resolve(testsDir, "..");
export const SKILL_PATH = "skills/repo-insight/SKILL.md";
export const MODULE_GUIDE_PATH =
  "skills/repo-insight/references/module-analysis-guide.md";

export const readRepoFile = (relativePath) =>
  readFileSync(path.join(rootDir, relativePath), "utf8");

/**
 * 钉住疑似 bug：断言写的是「应当如此」，现状下会抛错。
 * - 现状仍有 bug（fn 抛 AssertionError）→ 本条通过，输出里带「疑似 bug」标记；
 * - 有人修好了（fn 不再抛）→ 本条变红，提醒把它改成普通 test。
 * 与 bun 的 test.failing 语义相同；node:test 没有内置这个写法。
 */
export function failing(name, fn) {
  test(`[疑似 bug，已钉住] ${name}`, async (t) => {
    let threw = false;
    try {
      await fn(t);
    } catch (error) {
      if (!(error instanceof assert.AssertionError)) throw error;
      threw = true;
      // 把现状的失败原因打进输出，便于确认钉住的是预期那一处，而不是别的前置步骤出错。
      t.diagnostic(`现状：${error.message.split("\n")[0]}`);
    }
    assert.ok(
      threw,
      `疑似 bug 似乎已修好：「${name}」现在通过了，请把 failing(...) 改成普通 test(...)。`,
    );
  });
}

/** 新建临时目录，测试结束自动删除。 */
export function makeTempDir(t, prefix = "repo-insight-test-") {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 把仓库（不含 .git、node_modules、图片资源）拷到临时目录，用来对副本做改坏实验。 */
export function copyRepo(t) {
  const dest = makeTempDir(t, "repo-insight-copy-");
  cpSync(rootDir, dest, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(rootDir, src);
      if (rel === "") return true;
      const top = rel.split(path.sep)[0];
      return ![".git", "node_modules", ".agents"].includes(top) &&
        !rel.startsWith(path.join("docs", "assets"));
    },
  });
  return dest;
}

/** 与 CI 相同的方式跑安全契约 lint（对指定目录里的那份脚本）。 */
export function runLint(repoDir) {
  const result = spawnSync(
    process.execPath,
    [path.join(repoDir, "tests/lint-safety-contract.mjs")],
    { encoding: "utf8", cwd: repoDir },
  );
  return {
    status: result.status,
    output: `${result.stdout}\n${result.stderr}`,
  };
}

/** 隔离的 git / shell 环境：临时 HOME、不读系统与全局配置、固定身份。 */
export function isolatedEnv(home, extra = {}) {
  return {
    PATH: process.env.PATH,
    HOME: home,
    LANG: "C.UTF-8",
    TZ: "UTC",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig-test"),
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
    GIT_TERMINAL_PROMPT: "0",
    ...extra,
  };
}

/** 在临时 HOME 里用 bash 跑一段命令，返回 { status, stdout, stderr }。 */
export function sh(script, { home, cwd, env = {} }) {
  const result = spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    cwd: cwd ?? home,
    env: isolatedEnv(home, env),
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

/** 必须成功的 git 调用。 */
export function git(args, { cwd, home, env = {} }) {
  const result = spawnSync("git", args, {
    encoding: "utf8",
    cwd,
    env: isolatedEnv(home, env),
  });
  need(
    result.status === 0,
    `git ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`,
  );
  return result.stdout.trim();
}

/**
 * 建一个本地「上游」仓库（裸仓库，允许 partial clone），按给定提交序列写入。
 * commits: [{ date: "2025-02-28", files: { "src/a.js": "..." }, message }]
 * 返回 { bare, work, url }：url 用 file:// 协议，能让 --filter / --depth 真正生效。
 */
export function makeUpstream(t, home, commits, name = "demo") {
  const base = makeTempDir(t, "repo-insight-upstream-");
  const work = path.join(base, `${name}-work`);
  const bare = path.join(base, `${name}.git`);
  git(["-c", "init.defaultBranch=main", "init", "-q", work], { cwd: base, home });
  for (const commit of commits) {
    addCommit(work, home, commit);
  }
  git(["clone", "-q", "--bare", work, bare], { cwd: base, home });
  git(["config", "uploadpack.allowFilter", "true"], { cwd: bare, home });
  git(["config", "uploadpack.allowAnySHA1InWant", "true"], { cwd: bare, home });
  git(["remote", "add", "upstream", bare], { cwd: work, home });
  return { bare, work, url: `file://${bare}` };
}

/** 在工作副本里提交一次（日期固定，便于断言）。 */
export function addCommit(work, home, { date, files, message }) {
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(work, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  git(["add", "-A"], { cwd: work, home });
  const stamp = `${date}T12:00:00+00:00`;
  git(["commit", "-q", "-m", message ?? `change at ${date}`], {
    cwd: work,
    home,
    env: { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp },
  });
}

/** 取 SKILL.md 中所有 ```bash 代码块的正文。 */
export function bashBlocks(markdown) {
  return [...markdown.matchAll(/^([ \t]*)```bash\n([\s\S]*?)\n\1```/gmu)].map(
    ([, indent, body]) =>
      body
        .split("\n")
        .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
        .join("\n"),
  );
}

/**
 * 测试自身的前置条件（从 SKILL.md 抠命令、拷贝文件等）用普通 Error 报错，
 * 不用 assert：否则 failing() 会把「测试没搭起来」误当成「bug 已复现」。
 */
export function need(condition, message) {
  if (!condition) throw new Error(message);
}

/** 从 SKILL.md 阶段 1 抠出三条命令 / 路径模板。 */
export function acquisitionCommands(markdown = readRepoFile(SKILL_PATH)) {
  const section = markdown.slice(
    markdown.indexOf("### 阶段 1: 项目获取"),
    markdown.indexOf("### 阶段 2"),
  );
  const clone = /`(git clone [^`]+)` 到 `~\/\.cache\/repo-insight\/\$\{REPO_NAME\}\/`/u.exec(section);
  const refresh = /`(git -C ~\/\.cache\/repo-insight\/\$\{REPO_NAME\} pull [^`]+)`/u.exec(section);
  const origin = /`(git -C ~\/\.cache\/repo-insight\/\$\{REPO_NAME\} remote get-url origin)`/u.exec(section);
  const otherRepo = /另 clone 到 `(~\/\.cache\/repo-insight\/\$\{REPO_NAME\}--\$\{OWNER\})\/?`/u.exec(section);
  const trash = /`(mkdir -p ~\/\.Trash && mv )<旧目录> (~\/\.Trash\/)`/u.exec(section);
  const fallback = /clone 到新目录 `(~\/\.cache\/repo-insight\/\$\{REPO_NAME\}-[^`]+?)\/?`/u.exec(section);
  need(clone, "SKILL.md 阶段 1 找不到 clone 命令");
  need(refresh, "SKILL.md 阶段 1 找不到「缓存已存在」时的刷新命令");
  need(fallback, "SKILL.md 阶段 1 找不到刷新失败时的新目录写法");
  need(origin, "SKILL.md 阶段 1 找不到核对缓存来源地址的命令");
  need(otherRepo, "SKILL.md 阶段 1 找不到「不是同一个仓库」时的新目录写法");
  need(trash, "SKILL.md 阶段 1 找不到旧目录进回收站的写法");
  return {
    clone: clone[1],
    refresh: refresh[1],
    fallback: fallback[1],
    origin: origin[1],
    otherRepo: otherRepo[1],
    trash: (dir) => `${trash[1]}${dir} ${trash[2]}`,
  };
}

