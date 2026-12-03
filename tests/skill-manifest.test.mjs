// 第 2 处：技能被加载的那条边界。
// Claude Code 按 .claude-plugin/plugin.json 的 skills 路径找目录、读 SKILL.md 的 frontmatter；
// name 对不上、frontmatter 坏掉、引用的 references 文件不存在，技能都会「装上了却不工作」，lint 不查这些。
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { SKILL_PATH, readRepoFile, rootDir } from "./helpers.mjs";

/** 解析 SKILL.md 开头的 YAML frontmatter（只支持本仓用到的 `key: value` 与 `key: |` 两种写法）。 */
export function parseFrontmatter(markdown) {
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(markdown);
  assert.ok(match, "SKILL.md 必须以 --- 包裹的 frontmatter 开头");
  const fields = {};
  let currentBlock = null;
  for (const line of match[1].split("\n")) {
    if (currentBlock && /^\s+/u.test(line)) {
      fields[currentBlock] += `${line.trim()}\n`;
      continue;
    }
    currentBlock = null;
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/u.exec(line);
    assert.ok(kv, `frontmatter 行无法解析：${JSON.stringify(line)}`);
    const [, key, value] = kv;
    assert.ok(!(key in fields), `frontmatter 字段重复：${key}`);
    if (value === "|") {
      fields[key] = "";
      currentBlock = key;
    } else {
      fields[key] = value;
    }
  }
  return fields;
}

/** 收集 markdown 里的相对链接（跳过 http(s)、锚点、mailto）。 */
function relativeLinks(markdown) {
  return [...markdown.matchAll(/\]\(([^)\s]+)\)/gu)]
    .map((m) => m[1])
    .filter((href) => !/^(https?:|mailto:|#)/u.test(href));
}

const KNOWN_TOOLS = new Set([
  "Read",
  "Write",
  "Edit",
  "Grep",
  "Glob",
  "Bash",
  "WebFetch",
  "WebSearch",
  "AskUserQuestion",
  "Agent",
  "Task",
  "TodoWrite",
  "NotebookEdit",
]);

test("plugin.json 列出的每个技能目录都存在、在仓库内、顶层有 SKILL.md", () => {
  const plugin = JSON.parse(readRepoFile(".claude-plugin/plugin.json"));
  assert.ok(Array.isArray(plugin.skills) && plugin.skills.length > 0);
  for (const skillPath of plugin.skills) {
    const resolved = path.resolve(rootDir, skillPath);
    assert.ok(
      resolved.startsWith(rootDir + path.sep),
      `${skillPath} 指到了仓库外面`,
    );
    assert.ok(statSync(resolved).isDirectory(), `${skillPath} 不是目录`);
    assert.ok(
      existsSync(path.join(resolved, "SKILL.md")),
      `${skillPath} 顶层没有 SKILL.md（嵌套一层 Claude Code 就找不到）`,
    );
  }
});

test("SKILL.md frontmatter：name 与目录名一致，description 非空，allowed-tools 都是已知工具", () => {
  const fields = parseFrontmatter(readRepoFile(SKILL_PATH));
  assert.equal(fields.name, path.basename(path.dirname(SKILL_PATH)));
  assert.ok(fields.description && fields.description.trim().length > 20);
  const tools = fields["allowed-tools"].split(",").map((s) => s.trim());
  assert.ok(tools.length > 0);
  for (const tool of tools) {
    assert.ok(KNOWN_TOOLS.has(tool), `未知工具名：${tool}`);
  }
});

test("frontmatter 解析器自身：坏掉的 frontmatter 会被认出来（防止上一条同义反复）", () => {
  assert.throws(() => parseFrontmatter("# 没有 frontmatter\n"), /frontmatter/);
  assert.throws(
    () => parseFrontmatter("---\nname: a\nname: b\n---\n"),
    /字段重复/,
  );
  assert.throws(
    () => parseFrontmatter("---\nname a\n---\n"),
    /无法解析/,
  );
  assert.deepEqual(
    parseFrontmatter("---\nname: x\ndescription: |\n  第一行\n  第二行\n---\n"),
    { name: "x", description: "第一行\n第二行\n" },
  );
});

test("SKILL.md 与 references 里的相对链接都指向技能目录内真实存在的文件", () => {
  const skillDir = path.join(rootDir, path.dirname(SKILL_PATH));
  const files = [
    SKILL_PATH,
    "skills/repo-insight/references/analysis-guide.md",
    "skills/repo-insight/references/module-analysis-guide.md",
  ];
  let checked = 0;
  for (const file of files) {
    const markdown = readRepoFile(file);
    for (const href of relativeLinks(markdown)) {
      const target = path.resolve(
        path.dirname(path.join(rootDir, file)),
        href.split("#")[0],
      );
      assert.ok(
        target.startsWith(skillDir + path.sep),
        `${file} 的链接 ${href} 指出了技能目录（用户只装技能目录时会断）`,
      );
      assert.ok(existsSync(target), `${file} 的链接 ${href} 指向不存在的文件`);
      checked += 1;
    }
  }
  assert.ok(checked >= 3, `只找到 ${checked} 个相对链接，链接提取可能坏了`);
});

test("README 的两种安装方式都指向真实存在的技能目录 skills/repo-insight", () => {
  for (const readme of ["README.md", "README_CN.md"]) {
    const text = readFileSync(path.join(rootDir, readme), "utf8");
    assert.match(text, /npx skills add AliceLJY\/repo-insight/);
    const links = [...text.matchAll(/repo-insight\/(skills\/repo-insight)\b/gu)];
    assert.ok(links.length > 0, `${readme} 的手动安装没有指向 skills/repo-insight`);
    assert.ok(existsSync(path.join(rootDir, "skills/repo-insight/SKILL.md")));
  }
});
