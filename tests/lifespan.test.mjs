// 第 4 处：阶段 1 第 5 步「项目寿命体检」——agent 照抄的那几条命令算出来的数对不对。
// 这一步是硬判据（先于任何代码阅读），算错会把停摆项目判成活跃、把速成项目判成成熟。
// git 命令在本地 file:// 仓库上真跑；gh api 那几条把 `gh api … -q EXPR` 换成 `jq -r EXPR fixture.json`
// 跑同一个表达式（gh 的 -q 与 jq 语法一致），不联网、不要 token。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  SKILL_PATH,
  acquisitionCommands,
  bashBlocks,
  failing,
  need,
  makeTempDir,
  makeUpstream,
  readRepoFile,
  sh,
} from "./helpers.mjs";

const skill = readRepoFile(SKILL_PATH);
const lifespanSection = skill.slice(
  skill.indexOf("5. **项目寿命体检"),
  skill.indexOf("### 阶段 2"),
);
const lifespanBlocks = bashBlocks(lifespanSection);

/** 寿命体检里「最后一次改代码」那条 git log 命令（原文）。 */
function lastCodeChangeCommand(section = lifespanSection) {
  const line = bashBlocks(section)
    .flatMap((b) => b.split("\n"))
    .find((l) => /^git -C .* log -1 /u.test(l));
  need(line, "寿命体检里找不到 `git -C … log -1` 命令");
  return line;
}

/** 按 SKILL.md 的 clone 写法把上游拉进临时 HOME 的缓存目录，再在里面跑「最后一次改代码」。 */
function lastCodeChange(t, commits, { cloneOverride } = {}) {
  const home = makeTempDir(t);
  const up = makeUpstream(t, home, commits);
  const clone = cloneOverride ?? acquisitionCommands().clone;
  const r = sh(
    `REPO_NAME=demo; mkdir -p ~/.cache/repo-insight && ${clone} -q ${JSON.stringify(up.url)} ~/.cache/repo-insight/demo && ${lastCodeChangeCommand()}`,
    { home },
  );
  need(r.status === 0, r.stderr);
  return { out: r.stdout.trim(), home };
}

const CODE_THEN_NOISE = [
  { date: "2025-01-10", files: { "src/index.js": "v1\n" }, message: "feat: init" },
  { date: "2025-02-28", files: { "src/index.js": "v2\n" }, message: "fix: last real code" },
  { date: "2025-06-01", files: { "README.md": "# demo\n" }, message: "docs: readme" },
  { date: "2025-08-01", files: { "docs/Communication.md": "群二维码\n" }, message: "docs: group" },
  { date: "2025-10-16", files: { "assets/qrcode.png": "PNG\n" }, message: "chore: new qrcode" },
];

test("「最后一次改代码」跳过 README、子目录里的 .md 和 .png，答出真正的代码日期", (t) => {
  const { out } = lastCodeChange(t, CODE_THEN_NOISE);
  assert.match(out, /^2025-02-28 Test \| fix: last real code$/u);
});

test("SKILL.md 的 clone 写法不是浅克隆；换成 --depth 1 会静默答错日期，而文档给的浅克隆自检能认出来", (t) => {
  const { out: right } = lastCodeChange(t, CODE_THEN_NOISE);
  assert.match(right, /^2025-02-28/u);

  const { out: wrong, home } = lastCodeChange(t, CODE_THEN_NOISE, {
    cloneOverride: "git clone --depth 1",
  });
  assert.match(wrong, /^2025-10-16/u, "浅克隆下 git log 只能看到 HEAD");

  const check = /`(git rev-parse --is-shallow-repository)`/u.exec(lifespanSection);
  assert.ok(check, "寿命体检里找不到浅克隆自检命令");
  const r = sh(`git -C ~/.cache/repo-insight/demo ${check[1].slice(4)}`, { home });
  assert.equal(r.stdout.trim(), "true");
});

failing(
  "二维码是 .jpeg / .webp 时被算成「改代码」：停摆项目会被判成最近还在改",
  (t) => {
    const commits = [
      ...CODE_THEN_NOISE.slice(0, 2),
      { date: "2025-09-01", files: { "assets/group-qr.jpeg": "JPEG\n" }, message: "chore: qr" },
      { date: "2025-10-16", files: { "assets/group-qr.webp": "WEBP\n" }, message: "chore: qr" },
    ];
    const { out } = lastCodeChange(t, commits);
    assert.match(out, /^2025-02-28/u, `实际答的是：${out}`);
  },
);

// ---- gh api 的 jq 表达式 ----

const hasJq = spawnSync("jq", ["--version"]).status === 0;

/**
 * 把寿命体检代码块里第 index 条匹配 endpointPattern 的 gh 命令，
 * 换成对 fixture 跑同一个 -q / --jq 表达式，管道后半段原样保留。
 */
function runGhLine(t, endpointPattern, fixture) {
  const line = lifespanBlocks
    .flatMap((b) => b.split("\n"))
    .find((l) => l.startsWith("gh api") && endpointPattern.test(l));
  need(line, `寿命体检里找不到匹配 ${endpointPattern} 的 gh api 命令`);
  const m = /^gh api .*?(?:-q|--jq) '([^']+)'(.*)$/u.exec(line);
  need(m, `无法从这条命令里取出 jq 表达式：${line}`);
  const [, expr, rest] = m;
  const dir = makeTempDir(t);
  const file = path.join(dir, "fixture.json");
  writeFileSync(file, JSON.stringify(fixture));
  const exprFile = path.join(dir, "expr.jq");
  writeFileSync(exprFile, expr);
  const r = sh(`jq -r -f ${JSON.stringify(exprFile)} ${JSON.stringify(file)}${rest}`, {
    home: dir,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test("仓库概况：watchers 取的是真正的关注数 subscribers_count，不是总等于 star 数的 watchers_count", { skip: !hasJq && "没有 jq" }, (t) => {
  const out = JSON.parse(
    runGhLine(t, /^gh api repos\/OWNER\/REPO --jq/u, {
      created_at: "2026-08-28T01:02:03Z",
      pushed_at: "2026-08-31T09:00:00Z",
      stargazers_count: 812,
      watchers_count: 812,
      subscribers_count: 3,
      open_issues_count: 7,
    }),
  );
  assert.deepEqual(out, {
    created: "2026-08-28T01:02:03Z",
    pushed: "2026-08-31T09:00:00Z",
    stars: 812,
    watchers: 3,
    issues: 7,
  });
});

test("按天统计提交：单日 233 次排在第一行（速成项目判据「单日 >100 次」靠它）", { skip: !hasJq && "没有 jq" }, (t) => {
  const commit = (date) => ({ commit: { author: { date: `${date}T10:00:00Z` } } });
  const fixture = [
    ...Array.from({ length: 233 }, () => commit("2026-08-30")),
    ...Array.from({ length: 80 }, () => commit("2026-08-29")),
    ...Array.from({ length: 20 }, () => commit("2026-08-31")),
  ];
  const lines = runGhLine(t, /\/commits --paginate/u, fixture).split("\n");
  assert.match(lines[0].trim(), /^233 2026-08-30$/u);
  assert.equal(lines.length, 3);
});

test("贡献者与「代码目录最后一次提交」两条表达式输出可读的单行", { skip: !hasJq && "没有 jq" }, (t) => {
  assert.equal(
    runGhLine(t, /\/contributors/u, [
      { login: "alice", contributions: 333 },
      { login: "bot", contributions: 2 },
    ]),
    "alice 333\nbot 2",
  );
  assert.equal(
    runGhLine(t, /commits\?path=/u, [
      { commit: { committer: { date: "2025-02-28T08:00:00Z" } } },
    ]),
    "2025-02-28",
  );
});

test("open issue 列表：零回复标成 [0c]，标题截到 60 字（含中文）", { skip: !hasJq && "没有 jq" }, (t) => {
  const longTitle = "远程代码执行：".repeat(20);
  const out = runGhLine(t, /\/issues\?state=open/u, [
    {
      created_at: "2026-09-27T00:00:00Z",
      comments: 0,
      author_association: "NONE",
      title: longTitle,
    },
  ]);
  assert.equal(out, `2026-09-27 [0c] NONE ${[...longTitle].slice(0, 60).join("")}`);
});
