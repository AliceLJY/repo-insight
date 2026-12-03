// 第 1 处：安全契约 lint 本身能不能拦住坏改动。
// CI 唯一的闸门是 tests/lint-safety-contract.mjs；它若静默放行，契约被删、被挪到任务之后都不会有人知道。
// 做法：把仓库拷到临时目录，在副本上做一处坏改动，跑副本里的 lint，断言它以非零退出并说出原因。
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  MODULE_GUIDE_PATH,
  SKILL_PATH,
  copyRepo,
  failing,
  readRepoFile,
  runLint,
} from "./helpers.mjs";

const CONTRACT = readRepoFile(
  "tests/fixtures/untrusted-repository-contract.txt",
).trim();

function edit(repoDir, relativePath, transform) {
  const full = path.join(repoDir, relativePath);
  const before = readFileSync(full, "utf8");
  const after = transform(before);
  // 用普通 Error 而不是断言：改动没落地属于测试自身出错，不能被 failing() 当成「bug 已复现」。
  if (after === before) throw new Error(`改动没有生效：${relativePath}`);
  writeFileSync(full, after);
}

function expectLintFails(t, mutate, expectedMessage) {
  const repo = copyRepo(t);
  mutate(repo);
  const { status, output } = runLint(repo);
  assert.notEqual(status, 0, `lint 应当失败，却通过了：\n${output}`);
  assert.match(output, expectedMessage);
}

/** 主技能里「核心原则」标记所在的位置之前插入/移出契约用。 */
const PRINCIPLES_MARKER = "<!-- repo-insight:principles-start -->";

test("未改动的仓库副本 lint 通过（基线，排除拷贝本身出错）", (t) => {
  const repo = copyRepo(t);
  const { status, output } = runLint(repo);
  assert.equal(status, 0, output);
  assert.match(output, /2 delegated prompt templates/);
});

test("主技能删掉安全契约 → lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) => edit(repo, SKILL_PATH, (s) => s.replace(CONTRACT, "")),
    /must contain the canonical safety contract/,
  );
});

test("主技能里契约被改了一个字（「不得安装依赖」→「可以安装依赖」）→ lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, SKILL_PATH, (s) =>
        s.replace(CONTRACT, CONTRACT.replace("不得安装依赖", "可以安装依赖")),
      ),
    /must contain the canonical safety contract/,
  );
});

test("主技能里契约出现两次 → lint 失败（防止新旧两版并存）", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, SKILL_PATH, (s) => `${s}\n\n${CONTRACT}\n`),
    /exactly one canonical safety contract/,
  );
});

test("主技能把契约挪到「核心原则」标记之后 → lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, SKILL_PATH, (s) =>
        s
          .replace(CONTRACT, "")
          .replace(PRINCIPLES_MARKER, `${PRINCIPLES_MARKER}\n\n${CONTRACT}`),
      ),
    /must place the safety contract before <!-- repo-insight:principles-start -->/,
  );
});

test("主技能丢了「项目获取」标记 → lint 失败（契约必须先于 clone 步骤）", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, SKILL_PATH, (s) =>
        s.replace("<!-- repo-insight:repository-acquisition -->", ""),
      ),
    /is missing <!-- repo-insight:repository-acquisition -->/,
  );
});

test("核心模块 subagent 模板里删掉契约 → lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, MODULE_GUIDE_PATH, (s) => {
        const at = s.indexOf("<!-- repo-insight:delegated-prompt core -->");
        const head = s.slice(0, at);
        return head + s.slice(at).replace(CONTRACT, "（契约已删）");
      }),
    /core must contain the canonical safety contract/,
  );
});

test("核心模块模板里契约出现两次 → lint 失败（改了一份忘了删旧的）", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, MODULE_GUIDE_PATH, (s) =>
        s.replace("## 需要分析的文件\n", `${CONTRACT}\n\n## 需要分析的文件\n`),
      ),
    /core must contain the safety contract exactly once/,
  );
});

test("次要模块模板把契约挪到「## 背景信息」之后 → lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, MODULE_GUIDE_PATH, (s) => {
        const at = s.indexOf("<!-- repo-insight:delegated-prompt secondary -->");
        const tail = s
          .slice(at)
          .replace(`${CONTRACT}\n`, "")
          .replace("## 背景信息\n", `## 背景信息\n${CONTRACT}\n`);
        return s.slice(0, at) + tail;
      }),
    /secondary must place the contract before ## 背景信息/,
  );
});

test("删掉次要模块模板标记 → lint 失败（模板不能悄悄消失）", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, MODULE_GUIDE_PATH, (s) =>
        s.replace("<!-- repo-insight:delegated-prompt secondary -->", ""),
      ),
    /Missing delegated prompt template: secondary/,
  );
});

test("同一个模板标记出现两次 → lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, MODULE_GUIDE_PATH, (s) =>
        s.replace(
          "<!-- repo-insight:delegated-prompt secondary -->",
          "<!-- repo-insight:delegated-prompt core -->",
        ),
      ),
    /Delegated prompt markers must be unique/,
  );
});

test("模板标记后面没有代码块 → lint 失败而不是读到别处去", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, MODULE_GUIDE_PATH, (s) =>
        `${s}\n<!-- repo-insight:delegated-prompt core -->\n只有说明，没有模板。\n`,
      ),
    /(has no fenced prompt|must be unique)/,
  );
});

test("主技能写进 `source ~/.xxx.env` → lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, SKILL_PATH, (s) =>
        s.replace(
          "4. 获取元数据",
          "4. 先 `source ~/.github-token.env` 再获取元数据",
        ),
      ),
    /must not depend on maintainer-only files/,
  );
});

test(".gitignore 不再排除 .agents/ → lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) => edit(repo, ".gitignore", (s) => s.replace(".agents/\n", "")),
    /\.gitignore must exclude \.agents\//,
  );
});

test("plugin.json 与 package.json 版本不一致 → lint 失败", (t) => {
  expectLintFails(
    t,
    (repo) =>
      edit(repo, ".claude-plugin/plugin.json", (s) =>
        s.replace(/"version": "[^"]+"/u, '"version": "9.9.9"'),
      ),
    /versions must match/,
  );
});

// ---- 疑似 bug：lint 应当拦住、实际放行 ----

failing(
  "环境文件检查漏掉 `source ~/.env`（只认 ~/.名字.env 这一种写法）",
  (t) => {
    expectLintFails(
      t,
      (repo) =>
        edit(repo, SKILL_PATH, (s) =>
          s.replace("4. 获取元数据", "4. 先 `source ~/.env` 再获取元数据"),
        ),
      /must not depend on maintainer-only files/,
    );
  },
);

failing(
  "环境文件检查漏掉用点号执行的写法 `. ~/.secrets.env`",
  (t) => {
    expectLintFails(
      t,
      (repo) =>
        edit(repo, SKILL_PATH, (s) =>
          s.replace("4. 获取元数据", "4. 先 `. ~/.secrets.env` 再获取元数据"),
        ),
      /must not depend on maintainer-only files/,
    );
  },
);

failing(
  "环境文件检查只看主 SKILL.md：subagent 模板里写 `source ~/.github-token.env` 照样通过",
  (t) => {
    expectLintFails(
      t,
      (repo) =>
        edit(repo, MODULE_GUIDE_PATH, (s) =>
          s.replace(
            "## 需要分析的文件\n",
            "## 需要分析的文件\n开始前先 `source ~/.github-token.env`。\n",
          ),
        ),
      /must not depend on maintainer-only files/,
    );
  },
);

failing(
  "模板里把文件清单放到别的标题下、排在契约前面，lint 照样通过（SKILL.md 阶段 6 要求契约先于任何仓库文件路径）",
  (t) => {
    expectLintFails(
      t,
      (repo) =>
        edit(repo, MODULE_GUIDE_PATH, (s) =>
          s.replace(
            "正在对 {项目名} 的「{模块名}」模块进行深度分析。\n",
            "正在对 {项目名} 的「{模块名}」模块进行深度分析。\n\n## 文件范围\n{文件路径列表}\n先把这些文件读一遍。\n",
          ),
        ),
      /must place the contract before/,
    );
  },
);
