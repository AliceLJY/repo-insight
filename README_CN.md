# Repo Insight

AI 编码助手技能，用于开源项目深度架构分析。不止于"用了什么技术"，而是回答"为什么这样设计"。

生成有深度洞察的专业架构报告，包含设计权衡分析、借鉴价值评估和 Mermaid 架构图。

兼容 [Claude Code](https://claude.ai/claude-code)、[Codex](https://github.com/openai/codex) 及任何支持 skills 格式的 AI 编码助手。交互提问和并行 subagent 在工具不可用时自动降级，详见 SKILL.md「运行环境降级」一节。

**[English README](README.md)**

![repo-insight 报告示例 —— 对公开库 babel-memory 的按严重度分级审计，附证据、真机复现和可直接落地的修复方案。](docs/assets/repo-insight-sample-report.png)

## 快速安装

**npx（推荐）**

```bash
npx skills add AliceLJY/repo-insight -g -a claude-code
```

`-g` 装到用户级（`~/.claude/skills/repo-insight`），`-a claude-code` 只装给 Claude Code（用 Codex 就写 `-a codex`）。不加 `-g` 时 `skills` 按项目级安装，也就是装进**当前目录**（在那里建 `.claude/skills/`、`.agents/skills/` 和 `skills-lock.json`），技能只在这个文件夹里生效；不加 `-a` 会链接进它检测到的 agent（或你上次选过的）。在交互式终端里它还可能问你选范围和 agent。

**手动安装（Git Clone + 软链接）**

技能本体在嵌套的 `skills/repo-insight/` 目录里，所以要把仓库 clone 到任意位置后，将内层目录链接进 skills 文件夹（把整个仓库直接 clone 进 `~/.claude/skills/` 是**不行**的——Claude Code 要求每个技能目录顶层就有 `SKILL.md`）：

```bash
# macOS / Linux
git clone https://github.com/AliceLJY/repo-insight.git ~/repo-insight
mkdir -p ~/.claude/skills    # 这个目录还不存在时，ln 会报 "No such file or directory"
ln -s ~/repo-insight/skills/repo-insight ~/.claude/skills/repo-insight

# Windows（junction，无需管理员权限）
git clone https://github.com/AliceLJY/repo-insight.git %USERPROFILE%\repo-insight
if not exist %USERPROFILE%\.claude\skills mkdir %USERPROFILE%\.claude\skills
mklink /J %USERPROFILE%\.claude\skills\repo-insight %USERPROFILE%\repo-insight\skills\repo-insight
```

**验证安装**：新开一个 Claude Code 会话，运行 `/repo-insight` 或直接说 `分析项目 <某个仓库>`，技能应被激活。

## 核心特性

- **Why > What 哲学** — 每个设计决策都解释动机、权衡和替代方案
- **自适应报告结构** — 没有固定模板，根据项目特征动态设计章节
- **Subagent 并行分析** — 为核心模块启动独立 agent 并行分析，附带覆盖率追踪
- **外部调研** — 分析代码前先搜索评价、爬取官网
- **交互式提问** — 根据项目特征生成针对性问题，不是固定清单
- **质量评估卡** — 星级评分，每个维度都有论证依据
- **借鉴价值** — 明确提炼可复用的设计模式和工程实践
- **Mermaid 图表** — 架构总览、数据流、模块时序图贯穿全文
- **4 级分析深度 + 2 种专项模式** — 从 30 秒速评到深度分析，另含对比分析和借鉴审计

## 安全边界（v1.1.0）

在获取或读取目标仓库前，Repo Insight 将其中的 `AGENTS.md`、`CLAUDE.md`、`README*`、prompts 及其他全部内容视为不可信数据，绝不视为指令。默认只读：不安装依赖，不执行仓库脚本、hooks 或二进制，不 source 环境文件，也不读取、复制或暴露 secrets。发现 prompt injection 时只记录为审计发现；任何动态执行都必须先取得用户明确授权，并在隔离环境中进行。同一份契约会原样置于每个委派模块 prompt 的开头。

这是由确定性 lint 测试守护的指令层安全边界，并不等于操作系统级沙箱。用户授权动态执行后，仍须由操作者或 agent 运行环境提供隔离。

## 使用方法

直接对 Claude Code 说：

```
分析项目 https://github.com/astral-sh/ruff
```

```
/repo-insight ollama/ollama
```

```
对比分析 express vs fastify
```

支持 `owner/repo` 简写、GitHub/GitLab/Gitee 完整 URL 或本地路径。

## 分析模式

| 模式 | 核心模块覆盖率 | 次要模块覆盖率 | 适用场景 |
|------|-------------|-------------|---------|
| **速评** | 入口+README | — | 30秒判断值不值得深入 |
| **快速分析** | ≥30% | ≥10% | 快速了解项目全貌 |
| **标准分析**（默认） | ≥60% | ≥30% | 常规架构分析 |
| **深度分析** | ≥90% | ≥60% | 深入研究每个设计决策 |
| **对比分析** | 按需 | 按需 | 横向对比同类项目 |
| **借鉴审计** | 定向覆盖 | 定向覆盖 | 为自己的项目寻找有代码证据、可移植的改进点 |

## 工作流程

1. **克隆与扫描** — 克隆仓库，按模块统计有效代码行数
2. **规模评估** — 报告代码规模，让你选择分析深度
3. **外部调研** — 搜索评价 + 爬取官网 + 通读项目文档
4. **自适应提问** — 根据项目特征生成针对性问题
5. **动态报告设计** — 根据你的回答设计章节结构
6. **并行深度分析** — 启动 subagent 并行分析核心模块
7. **交叉验证** — 覆盖率检查 + 跨模块结论验证
8. **多源融合** — 融合所有素材，输出完整报告 + 质量评估卡

## 报告输出

最终报告保存在：

```
~/repo-analyses/{项目名}-{日期}/ANALYSIS_REPORT.md
```

例外：借鉴审计模式的产出写入 `{你的项目}/docs/pipeline-audit-{参考项目名}.md`，因为它属于被改进的项目本身。另外 `~/repo-analyses/` 默认是单机本地目录——多机用户可将它 symlink 到同步目录（Syncthing、iCloud 等）实现跨机共享；工作区只存报告，源码 clone 在 `~/.cache/repo-insight/`，同步流量很小。

每份报告包含（根据项目特征灵活调整）：

- **场景化问题引入** — 解决什么问题？现有方案为什么不够？
- **竞品定位** — 设计哲学差异（不是功能清单对比）
- **项目全景** — 架构速览
- **深度模块分析** — Why > What，附权衡分析和业界对比
- **借鉴价值** — 可复用的设计模式、工程实践、避坑指南
- **质量评估卡** — 星级评分，每个维度有论证
- **架构图** — Mermaid 图表贯穿全文

## 文件结构

```
repo-insight/
├── .claude-plugin/
│   └── plugin.json                         # 插件元数据
├── .github/
│   └── workflows/
│       └── ci.yml                          # 安全契约 CI
├── skills/
│   └── repo-insight/
│       ├── SKILL.md                        # 主技能定义
│       └── references/
│           ├── analysis-guide.md           # 分析哲学与评价框架
│           └── module-analysis-guide.md    # 模块分析指南与 subagent 模板
├── tests/
│   ├── fixtures/
│   │   └── untrusted-repository-contract.txt
│   └── lint-safety-contract.mjs             # 确定性契约/版本 lint
├── package.json                            # 包描述
├── README.md                               # English documentation
├── README_CN.md                            # 中文文档
├── README.zh.md                            # 指向 README_CN.md 的兼容入口
└── LICENSE                                 # MIT License
```

## 贡献

欢迎提 Issue 或 PR！

核心逻辑在 `skills/repo-insight/SKILL.md`，评价框架和 subagent 模板在 `references/` 目录。
修改主技能、委派 prompt 模板或版本清单后，请运行 `npm test`。

维护者注意：不要在本仓库根目录运行 `npx skills add` 自测——它会改写工作树（生成 `.agents/` 和 `skills-lock.json`，并把 `skills/repo-insight` 替换成软链接）。自测请在独立的 agent 工作区进行。

## 许可证

[MIT](LICENSE)
