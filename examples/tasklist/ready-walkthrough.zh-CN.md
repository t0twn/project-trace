# 实现并验收 Tasklist 的 `ready` 命令（补充实操）

用户想知道“现在有哪些任务可以开始”。假设 C 同时依赖 A 和 B，只完成 A 时，`ready` 应当隐藏 C，两者都完成后才显示 C。本文保留这个命令的开发演练。只想运行 Tasklist，可从[快速上手](README.md)开始。三条泳道的主案例见[图书馆预约取书](../library-pickup/README.md)。

## 准备独立的练习仓库

从 Project Trace 仓库根目录开始，准备好 Git 和 Node.js 24+。首次使用先运行 `npm ci` 和 `npm run build`。后面的命令按顺序在**同一个终端**执行。练习会在临时目录创建独立 Git 仓库，并用仓库自带的 Project Trace 和 OpenSpec CLI。

```sh
trace_root=$(pwd -P)
run_dir=$(mktemp -d)
git init -q "$run_dir/Tasklist"
git -C "$run_dir/Tasklist" fetch -q "$trace_root" "$(git rev-parse '1aa3fc7^{commit}')"
cd "$run_dir/Tasklist"
git switch -c ready-lab 3c78f58
git config user.name "Tasklist Walkthrough"
git config user.email "walkthrough@example.invalid"

pt() { "$trace_root/dist/cli.js" "$@"; }
ospec() { "$trace_root/node_modules/.bin/openspec" "$@"; }
change=openspec/changes/add-tasklist
```

起点 `3c78f58` 只有项目脚手架。为了复现同一次失败和修复，练习用 `git restore --source` 分步取出历史文件。`5af8ddb` 提供原始规格与前置功能，`1aa3fc7` 提供 `ready` 的测试与实现。如果准备时 Git 找不到这两段历史，回到 Project Trace 仓库运行 `git fetch origin tasklist-demo` 再开始。

## 01 · 用户提出需求

> “给 Tasklist 加一个 `ready` 命令。我只想看现在能开始的任务。请先举例，我们把规则说清楚。”

Agent 可以先问：“一个任务有两个前置任务，只完成一个时要显示吗？任务自身已经完成，还要显示吗？”这一步用对话明确目标，下一步再写文件。

## 02 · Agent 把需求写成可观察的场景

> “把刚才的例子写进规格，给我看哪些操作会让 C 出现或消失。”

Agent 创建 OpenSpec 变更。动机和范围写入 `proposal.md`，行为写入变更内的 `specs/tasklist/spec.md`。规格给“只显示自身未完成且所有前置任务均已完成的任务”分配 `REQ-READY`，给双前置任务场景分配 `SCN-READY`。[示例规格](openspec/specs/tasklist/spec.md)

```sh
ospec new change add-tasklist --schema arch-driven
git restore --source=5af8ddb -- "$change/proposal.md" "$change/specs/tasklist/spec.md"
cat "$change/specs/tasklist/spec.md"
```

## 03 · 用户确认验收场景

> “确认。新建 A、B 和依赖两者的 C。第一次运行 `ready` 应该看到 A、B。完成 A 后只看到 B，再完成 B 后只看到 C。最后完成 C，列表应该为空。就按这四个结果验收。”

这句话给出了第 07 步集成测试和第 13 步人工试用都要核对的结果。如果预期不同，现在请 Agent 回到第 02 步修订 `spec.md`。

## 04 · Agent 拆分任务，关联架构与测试

> “先让任务能保存、重新读取，再实现 `ready`。标出 CLI 调用谁，以及哪个测试能证明这个调用产生了正确结果。”

Agent 在 `design.md` 和 `architecture.md` 记录实现方案，在 `docs/architecture/model.c4` 标记 CLI 到规划器的交互 `cli_to_planner`。`tasks.md` 的两个任务起初都未勾选。`trace.yaml` 声明 `TASK-READY` 依赖 `TASK-ADD`，并把集成测试 `TEST-READY` 同时连到 `SCN-READY` 和 `cli_to_planner`。前置任务还用到了词汇表和 JSON 存储决策。[示例追踪清单](openspec/changes/archive/2026-11-30-add-tasklist/trace.yaml)

```sh
git restore --source=5af8ddb -- .gitignore GLOSSARY.md docs/adr/ADR-001-json-storage.md \
  docs/architecture/model.c4 "$change/design.md" "$change/architecture.md" "$change/trace.yaml"
git show "5af8ddb:$change/tasks.md" | sed 's/\[x\]/[ ]/' > "$change/tasks.md"
```

## 05 · Project Trace 校验引用和任务依赖

> “检查关联是否有效，再试着启动 `TASK-READY`。如果被阻塞，告诉我先要完成什么。”

Agent 执行以下命令。`validate` 会提示几个计划中的源码和测试文件尚未创建，并输出 `Trace is valid.`。第二条命令预期失败，输出 `TASK-READY is blocked by task:TASK-ADD`。

```sh
pt validate
pt task start TASK-READY --agent codex
```

先交付前置任务。Agent 还原存储实现、基础 CLI 和存储测试，验证跨进程保存与读取，然后勾选并提交 `TASK-ADD`。此时 `TASK-READY` 仍未勾选。

```sh
pt task start TASK-ADD --agent codex
git restore --source=5af8ddb -- src/storage.mjs src/tasklist.mjs test/helpers.mjs test/storage.test.mjs
pt verify --test TEST-ADD
git restore --source=5af8ddb -- "$change/tasks.md"
git add -- .gitignore GLOSSARY.md docs/ "$change" src/ test/
pt commit -m "feat: persist and reload task entries" --task TASK-ADD
```

## 06 · Agent 编写验收测试，发起验证

> “现在做 `TASK-READY`。先让测试模拟用户从命令行完成这四次查询，把第一次失败给我看。”

先只加入 `test/planner.test.mjs`。它启动真实的 Tasklist 子进程，在临时任务文件中建三项任务，检查每次 `ready` 返回的 ID。以下最后一条命令预期返回退出码 1。[集成测试源码](test/planner.test.mjs)

```sh
pt task start TASK-READY --agent codex
git restore --source=1aa3fc7 -- test/planner.test.mjs
pt verify --test TEST-READY
```

## 07 · Project Trace 执行测试，Agent 按失败原因修复

> “哪个用户操作先失败了？修好它，保留这四个断言，重跑同一个测试。”

测试第一次在 `add "Paint the sign" --after 1,2` 处失败。旧 CLI 只认识 `add <title>` 和 `list`，连带前置依赖的 C 都还建不起来。Agent 修改 `src/tasklist.mjs`，支持 `add --after`、`done`、`ready`，新增 `src/planner.mjs`，逐项判断“自身未完成且所有前置 ID 均已完成”。重跑后输出 `TEST-READY passed`。[规划器源码](src/planner.mjs)

```sh
git restore --source=1aa3fc7 -- src/tasklist.mjs src/planner.mjs
pt verify --test TEST-READY
```

Project Trace 将每次结果连同当时的 Git 提交和工作区指纹写入 `.project-trace/evidence/TEST-READY/`，因此可以分别查看失败和通过的两次记录。

## 08 · Agent 勾选任务，带任务 ID 提交

> “把 `TASK-READY` 勾选完成，只提交这项任务的代码、测试和清单，并关联到原需求。”

```sh
git restore --source=1aa3fc7 -- "$change/tasks.md"
git add -- "$change/tasks.md" src/planner.mjs src/tasklist.mjs test/planner.test.mjs
pt commit -m "feat: list tasks ready after every prerequisite" --task TASK-READY
git log -1 --format=%B
```

此提交包含四个文件。提交消息末尾会出现 `Change: add-tasklist`、`Task: TASK-READY` 和 `Requirement: REQ-READY`。现在可以从需求追到这次实现。

## 09 · Project Trace 验证里程碑，检查覆盖

> “在刚提交的版本上检查整个 MVP，也确认原先的存储功能还能用。”

```sh
pt inspect test TEST-READY --depth 0
pt verify --milestone MVP
pt coverage --milestone MVP --check
pt status --milestone MVP
```

第一条命令显示先前证据为 `stale`，因为提交已改变。重验后应看到 `TEST-ADD passed`、`TEST-READY passed`，覆盖报告里的 `REQ-READY` 和 `SCN-READY` 均为 `verified`，必需任务权重为 `2/2 verified`。若缺少测试关联，回第 04 步补清单。若测试失败，回第 06、07 步复现并修复。

## 10 · Agent 同步正式规格，归档变更

> “把通过验收测试的规则同步进正式规格，归档这次变更并提交。”

```sh
ospec archive add-tasklist --yes
git add -A -- openspec/
git commit -m "docs: archive tasklist change and publish specifications"
```

OpenSpec 创建正式的 `openspec/specs/tasklist/spec.md`，并把活动变更移到 `openspec/changes/archive/<当天日期>-add-tasklist/`。归档保留任务和测试 ID，供后续查询。

## 11 · Project Trace 在最终版本上重新验证

> “用归档后的提交再验一次，给我这个版本的证据。”

```sh
pt validate --strict
pt verify --milestone MVP
pt coverage --milestone MVP --check
```

预期严格校验通过，两个测试都通过，覆盖检查退出码为 0。如果最终验证失败，Agent 开启后续变更处理问题，给新版本重新生成证据。

## 12 · Agent 交付已验证的版本

> “给我交付版本号、`ready` 对应的实现提交，以及我能自己运行的验收命令。”

```sh
git rev-parse --short HEAD
pt inspect requirement REQ-READY --depth 1
```

把第一条输出的版本号交给用户。第二条应显示 `requirement:REQ-READY` 为 `verified`，并能追到 `SCN-READY`、`TASK-READY` 及实现提交。此前演练的实现提交是 `ae72b55`，归档交付提交是 `21c89ce`。你的练习仓库会生成自己的提交号。

## 13 · 用户亲自试用交付版本

> “我来验。给我一份空任务列表，我会按第 03 步的约定亲自完成 A、B、C。”

在第 12 步的 Tasklist 仓库根目录运行。每次试用都在工作区外新建任务文件，因此 A、B、C 的 ID 固定为 1、2、3，试用也不会改变交付版本的工作区指纹。

```sh
task_file="$(mktemp -d)/tasks.json"
task() { node src/tasklist.mjs --file "$task_file" "$@"; }

task add A
task add B
task add C --after 1,2
task ready
task done 1
task ready
task done 2
task ready
task done 3
task ready
```

`ready` 输出 JSON 数组。依次核对每次返回对象的 `title`，尤其注意只完成 A 的那一次。

| 查询时机 | 预期标题（按返回顺序） |
| --- | --- |
| 刚创建 A、B、C | `["A", "B"]` |
| 完成 A | `["B"]` |
| 再完成 B | `["C"]` |
| 最后完成 C | `[]` |

## 14 · 用户验收或反馈差距

用第 12 步查到的实际提交号替换 `<版本号>`。全部符合时，可以这样确认。

> “我验的是 `<版本号>`。四次输出依次是 A、B → B → C → 空，`REQ-READY` 验收通过。”

若结果有偏差，把具体操作、预期与实际结果一起交给 Agent。

> “在 `<版本号>` 上，只完成 A 时我看到了 B 和 C，预期只有 B。请开启后续变更，让回归测试复现这组操作，再给我新版本试用。”

Agent 带着这条反馈回到第 02 步，用户在修复后的交付版本上再做第 13 步。
