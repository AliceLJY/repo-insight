// 第 5 处：技能正文有没有让 agent 去「动态执行」外来仓库，而没先要用户授权。
// 安全契约写的是「默认只读……任何动态执行都必须先取得用户明确授权，并在隔离环境中进行」；
// lint 只检查契约文字在不在，不检查正文其他段落有没有和它打架。这里逐段扫描。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MODULE_GUIDE_PATH,
  SKILL_PATH,
  readRepoFile,
} from "./helpers.mjs";

const CONTRACT = readRepoFile(
  "tests/fixtures/untrusted-repository-contract.txt",
).trim();

const SKILL_FILES = [
  SKILL_PATH,
  MODULE_GUIDE_PATH,
  "skills/repo-insight/references/analysis-guide.md",
];

/** 会执行外来仓库代码 / 安装外来依赖的说法。 */
const DYNAMIC_EXECUTION = [
  /\bnpm\s+(?:install|i|ci|pack|run|test|exec)\b/iu,
  /\b(?:pnpm|yarn|bun)\s+(?:install|add|run|test)\b/iu,
  /\bnpx\s+(?!skills\b)\S+/iu,
  /\bpip3?\s+install\b/iu,
  /\b(?:cargo|go)\s+(?:run|build|test|install)\b/iu,
  /\bmake(?:\s|$)/u,
  /\bdocker\s+(?:run|compose)\b/iu,
  /实装测试|装上跑|跑一下.{0,6}测试/u,
];

/** 段落里出现这些说法，视为已经挂上了授权闸门。 */
const GATED = /授权|用户同意|经用户确认|隔离环境/u;

/** 把 markdown 拆成段落（空行分隔），去掉契约原文本身。 */
function paragraphs(markdown) {
  return markdown
    .replaceAll(CONTRACT, "")
    .split(/\n\s*\n/u)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** 返回所有「要求动态执行却没提授权」的段落。 */
export function ungatedExecution(markdown) {
  return paragraphs(markdown).filter(
    (p) => DYNAMIC_EXECUTION.some((re) => re.test(p)) && !GATED.test(p),
  );
}

test("扫描器自身：认得出没授权的安装/执行，放过挂了授权的、只读的", () => {
  assert.equal(ungatedExecution("先 `npm install` 再跑 `npm test`。").length, 1);
  assert.equal(ungatedExecution("验证要覆盖发布产物（npm pack 实装测试）").length, 1);
  assert.equal(ungatedExecution("拉下来 `pip install -e .` 看看").length, 1);
  assert.equal(
    ungatedExecution("取得用户明确授权后，在隔离环境里 `npm ci && npm test`。").length,
    0,
  );
  assert.equal(ungatedExecution("`git grep -n telemetry` 查一遍").length, 0);
  assert.equal(ungatedExecution("npx skills add AliceLJY/repo-insight").length, 0);
  assert.equal(ungatedExecution(CONTRACT).length, 0, "契约原文自己不算");
});

test("subagent 模板与 analysis-guide 里没有要求动态执行外来仓库的段落", () => {
  for (const file of SKILL_FILES.slice(1)) {
    assert.deepEqual(ungatedExecution(readRepoFile(file)), [], file);
  }
});

test("主 SKILL.md 里没有未经授权的动态执行要求（防新增）", () => {
  assert.deepEqual(ungatedExecution(readRepoFile(SKILL_PATH)), []);
});

test("核心原则 0 的发布产物验证默认只读；要打包或安装实测就写明授权、隔离与 --ignore-scripts", () => {
  const para = readRepoFile(SKILL_PATH)
    .split(/\n\s*\n/u)
    .find((p) => p.trim().startsWith("**输出纪律**"));
  assert.ok(para, "找不到「输出纪律」那一段");
  assert.match(para, /发布产物/u);
  assert.match(para, /默认只读/u);
  assert.match(para, /用户明确授权/u);
  assert.match(para, /隔离环境/u);
  assert.match(para, /--ignore-scripts/u);
  assert.doesNotMatch(para, /npm pack 实装测试/u);
});

test("阶段 7.4 隐私必查只用只读的 git grep，不跑目标仓库代码", () => {
  const skill = readRepoFile(SKILL_PATH);
  const section = skill.slice(
    skill.indexOf("**7.4 隐私与外传必查"),
    skill.indexOf("### 阶段 8"),
  );
  assert.match(section, /`git grep -n -iE /u);
  assert.deepEqual(ungatedExecution(section), []);
});
