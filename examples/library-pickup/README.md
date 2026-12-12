# 图书馆预约取书的 14 步交付实操

> “我排在第二位。如果书已经还了，前一位读者又取消预约，我能马上取书吗？”

这次只跟踪一本书。它起初已借出，甲先预约，乙随后预约。读者关心的是**谁现在能取书**。开发者或 AI Agent 要交付的变更是**甲取消后，把取书资格交给乙，并在取书时执行这条规则**。[三角色泳道图](../../docs/diagrams/request-to-acceptance.svg)

**作为用户，你只需提需求（01）、确认场景（03）、看演示或试用（13）、决定是否验收（14）。** 可以直接对 Agent 说：“我们先确认取书规则。确认后，请你完成实现、测试、提交和归档，在交付版本上分别以甲、乙的身份演示给我看。”下面的开发命令由 Agent 执行。如果只想试用成品，在终端进入 `examples/library-pickup`，直接做第 13 步。

如果想先看交付页面，在 Project Trace 根目录执行 `npm run demo` 并打开终端打印的本地链接。选择 **MVP** 查看已验收的取书规则、完成项和测试记录。选择 **NEXT** 查看要求再次确认的草案及待补验证。

## 演练准备

从 Project Trace 仓库根目录开始，使用 Git 和 Node.js 24+。首次使用先运行 `npm ci`、`npm run build`。以下命令在同一终端按顺序运行，用独立临时 Git 仓库保存本次的提交和证据。仓库内的示例是完成版。第 05 步会在临时副本里建立一个“取消只释放资格”的起点，以便看见顺延测试怎样先失败、修复后再通过。

```sh
trace_root=$(pwd -P)
sample="$trace_root/examples/library-pickup"
materials="$sample/openspec/changes/archive/2026-12-02-library-pickup"
lab=$(mktemp -d)
git init -q "$lab/library"
cd "$lab/library"
git config user.name "Library Walkthrough"
git config user.email "library-walkthrough@example.invalid"
pt() { "$trace_root/dist/cli.js" "$@"; }
ospec() { "$trace_root/node_modules/.bin/openspec" "$@"; }
pt init . --skill codex
change=openspec/changes/library-pickup
```

## 01 · 用户提出需求

> “我和前一位读者预约了同一本书。他不取的时候，我希望轮到我。先告诉我，你打算怎么判断轮到谁。”

Agent 先问清楚，书还在借出时是否有人能取，以及书已归还、甲刚取消时乙是否需要重新预约。读者的回答决定验收标准。

## 02 · Agent 把需求写成可观察的场景

> “请把预约顺序和取消后的取书规则写下来。用两位读者，让我看见每一步谁能取书。”

Agent 创建 OpenSpec 变更，在 `proposal.md` 写明动机，在 `specs/library-pickup/spec.md` 分别记录预约顺序 `REQ-QUEUE` 和取书规则 `REQ-HANDOFF`。顺延场景的稳定 ID 是 `SCN-HANDOFF`。[正式规格](openspec/specs/library-pickup/spec.md)

```sh
ospec new change library-pickup --schema arch-driven
cp "$materials/proposal.md" "$change/"
cp -R "$materials/specs" "$change/"
cat "$change/specs/library-pickup/spec.md"
```

## 03 · 用户确认验收场景

> “确认。甲、乙依次预约同一本在借的书。还书前两人都不能取。还书后只允许甲取，乙提前来要被拒绝。甲一取消，乙就能取，甲再来要被拒绝。乙取走后，没有人再有资格。”

这一步同时约定了**查询结果和实际办理结果**。即使屏幕显示“乙可取”，只要柜台仍允许甲取走，就不满足需求。

## 04 · Agent 拆分任务，关联架构和测试

> “先把预约顺序保存下来，再实现取书资格顺延。告诉我哪个测试能证明柜台确实执行了这条规则。”

Agent 在 `tasks.md` 列出两个开发任务，在 `trace.yaml` 声明 `TASK-HANDOFF` 依赖 `TASK-QUEUE`。LikeC4 模型用 `cli_to_storage` 表示柜台读取和保存流通记录，用 `cli_to_pickup` 表示柜台调用取书规则。`TEST-HANDOFF` 同时验证 `SCN-HANDOFF` 和后一条交互。[架构模型](docs/architecture/model.c4) · [追踪清单](openspec/changes/archive/2026-12-02-library-pickup/trace.yaml)

```sh
cp "$sample/GLOSSARY.md" "$sample/trace.config.yaml" .
cp "$sample/docs/architecture/model.c4" docs/architecture/
cp "$materials/design.md" "$materials/architecture.md" "$materials/trace.yaml" "$change/"
sed 's/\[x\]/[ ]/g' "$materials/tasks.md" > "$change/tasks.md"
```

<a id="specialist-handoff"></a>
### 可选演练 · 从领域建模到架构设计

> “甲取消了，乙就一定能取书吗？先核对取书资格的定义，再检查这个规则由哪个模块负责。”

在第 04 步的临时仓库里，Agent 可以按下面的顺序交接。示例假设当前会话能使用 `domain-modeling` 和 `codebase-design`。缺少哪一个就省略对应的 `--available-skill` 参数，按 Project Trace 内置方法完成同一项工作。

```sh
domain_run=$(pt skill start domain --milestone MVP --available-skill domain-modeling --json |
  node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).id")
cat GLOSSARY.md
pt skill finish "$domain_run" --output domain:DOM-ELIGIBLE \
  --summary "借出时无人可取。归还后，甲取消预约，乙仍在队列中才会取得资格。"
design_run=$(pt skill start design --milestone MVP --from "$domain_run" \
  --available-skill codebase-design --json |
  node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).id")
pt skill history --milestone MVP --json
pt inspect relation cli_to_pickup
pt skill finish "$design_run" --output component:pickup --output relation:cli_to_pickup \
  --summary "取书规则模块负责决定资格，柜台调用该模块，无须自行推算队首和借出状态。"
```

设计环节从 `from.sources` 取得 `DOM-ELIGIBLE` 对应的文件和行号。可以用 `pt skill history --milestone MVP` 查看两次执行的关联。若交接前改动了文件，Project Trace 会拒绝使用旧结果，需要先在当前版本重新核对。演练不会改变任务进度或审批记录。

## 05 · Project Trace 校验引用和任务依赖

> “先检查清单。现在能开始顺延功能吗？”

```sh
pt validate
pt task start TASK-HANDOFF --agent codex
```

`validate` 提示计划中的文件尚未创建，引用校验通过。第二条命令预期被拒，原因是 `TASK-HANDOFF is blocked by task:TASK-QUEUE`。

先让 Agent 完成预约队列。它会在 `src/library.mjs` 接入柜台命令，在 `src/storage.mjs` 保存单册图书的流通记录，并用两个独立 CLI 进程验证预约先后顺序。下面的 `sed` 在临时副本中构造旧行为。此时还书会把资格分配给甲，甲取消则会清空资格。

```sh
pt task start TASK-QUEUE --agent codex
mkdir -p src test
cp "$sample/src/library.mjs" "$sample/src/storage.mjs" src/
sed 's/state[.]heldFor = state[.]waiting[.]shift() ?? null/state.heldFor = null/' \
  "$sample/src/pickup.mjs" > src/pickup.mjs
cp "$sample/test/helpers.mjs" "$sample/test/reservations.test.mjs" test/
pt verify --test TEST-QUEUE
sed '/TASK-HANDOFF/s/\[x\]/[ ]/' "$materials/tasks.md" > "$change/tasks.md"
git add -- GLOSSARY.md trace.config.yaml docs/architecture/model.c4 "$change" src/ test/
pt commit -m "feat: keep reservations in booking order" --task TASK-QUEUE
pt milestone approve MVP --by "演练读者"
git add -- trace.config.yaml
git commit -m "docs: record the library reader’s goal approval"
```

## 06 · Agent 从读者入口编写测试

> “现在实现顺延。先从柜台命令复现：甲取消后，乙去查谁有资格时会看到什么？”

Agent 新增 `test/handoff.test.mjs`。测试通过独立进程依次预约、还书、尝试提前取书、取消、再次查询并取书，跨进程读写同一份临时记录。最后一条验证命令此时**应当失败**。[端到端测试](test/handoff.test.mjs)

```sh
pt task start TASK-HANDOFF --agent codex
cp "$sample/test/handoff.test.mjs" test/
pt verify --test TEST-HANDOFF
```

## 07 · Project Trace 记录失败，Agent 修复后重验

> “给我看预期和实际结果。修复顺延规则，再跑同一个测试。”

甲取消之后，`eligible` 的实际值是 `null`，期望值是 `"乙"`。Agent 修改 `src/pickup.mjs` 的取消分支，让候补队首成为当前可取者，候补为空才清空资格。再次运行后应看到 `TEST-HANDOFF passed`。两次结果分别保存在 `.project-trace/evidence/TEST-HANDOFF/`。[取书规则源码](src/pickup.mjs)

```sh
cp "$sample/src/pickup.mjs" src/pickup.mjs
git diff -- src/pickup.mjs
pt verify --test TEST-HANDOFF
```

## 08 · Agent 勾选开发任务并提交

> “勾选顺延任务，把实现、测试和清单一起提交，让我以后能从需求查到这个提交。”

```sh
cp "$materials/tasks.md" "$change/tasks.md"
git add -- "$change/tasks.md" src/pickup.mjs test/handoff.test.mjs
pt commit -m "feat: pass pickup to the next reader" --task TASK-HANDOFF
git log -1 --format=%B
```

提交包含三个文件。消息末尾应有 `Change: library-pickup`、`Task: TASK-HANDOFF` 和 `Requirement: REQ-HANDOFF`。

## 09 · Project Trace 验证整个里程碑

> “在这个提交上检查 MVP，同时确认原有的预约顺序仍然正确。”

```sh
pt inspect test TEST-HANDOFF --depth 0
pt verify --milestone MVP
pt coverage --milestone MVP --check
pt status --milestone MVP
```

提交改变了 Git HEAD，第一条命令会看到上次的证据为 `stale`。重验后两项测试均通过，`REQ-QUEUE` 与 `REQ-HANDOFF` 均为 `verified`，必需任务权重为 `2/2 verified`。缺测试关联时回到第 04 步，行为不符时回到第 06、07 步。

## 10 · Agent 同步正式规格并归档

> “把这条取书规则同步到正式规格，归档这次变更并提交。”

```sh
ospec archive library-pickup --yes
git add -A -- openspec/
git commit -m "docs: archive the library pickup change"
```

OpenSpec 发布 `openspec/specs/library-pickup/spec.md`，并把活动变更移到 `openspec/changes/archive/<当日日期>-library-pickup/`。场景、测试与架构交互的关联随清单保留下来。

## 11 · Project Trace 在交付版本重新验证

> “请在归档后的提交上重跑检查，我要看这个版本的证据。”

```sh
pt validate --strict
pt verify --milestone MVP
pt coverage --milestone MVP --check
pt inspect relation cli_to_pickup --depth 1
```

本次从空仓库实跑，严格校验和覆盖检查均成功。归档后的报告包含以下结果。如果复跑时最终验证失败，Agent 可以开启后续变更处理问题，然后在新的交付提交上重验。

```text
TEST-QUEUE passed
TEST-HANDOFF passed
REQ-HANDOFF · verified · Honor the next reservation at pickup
relation:cli_to_pickup · Determines who can collect the returned copy · verified
```

## 12 · Agent 交付版本和证据

> “把版本号和对应的需求给我，在这个版本上演示甲取消后乙取书。”

```sh
git rev-parse --short HEAD
pt inspect requirement REQ-HANDOFF --depth 1
```

记录第一条输出的提交号。第二条应显示 `REQ-HANDOFF` 为 `verified`，并追到场景、任务和实现提交。Agent 可以把终端交给读者，也可以按下面的步骤代为操作，由读者判断结果。

## 13 · 用户试用取消、顺延和实际取书

在练习仓库根目录运行，或直接在成品目录 `examples/library-pickup` 运行。用新的临时流通记录代表一本已借出的书。命令中的读者名表示柜台本次为谁办理业务。

```sh
record="$(mktemp -d)/library.json"
desk() { node src/library.mjs --file "$record" "$@"; }

desk reserve 甲
desk reserve 乙
desk eligible        # null，书仍在借出
desk return          # "甲"，柜台办理还书
desk pickup 乙       # 预期拒绝，退出码 1
desk eligible        # "甲"，提前取书没有改变资格
desk cancel 甲       # "乙"，甲取消后立即顺延
desk eligible        # "乙"
desk pickup 甲       # 预期拒绝，退出码 1
desk pickup 乙       # "乙"，实际取书成功
desk eligible        # null，书已取走
```

**甲取消后马上查询就应返回乙，乙不用重新预约。已经取消的甲亲自来取也应被拒绝。** 两次拒绝均会打印 `Only the eligible reader may pick up the book`。

## 14 · 用户验收或反馈差距

用第 12 步的提交号替换 `<版本号>`。如果实际办理结果与第 03 步一致，可以这样验收。

> “我验了 `<版本号>`。还书后乙不能抢先取。甲取消后只轮到乙，甲被拒，乙成功取走，最后没人有资格。我接受这个版本。”

用户确认验收后，Agent 记录这次决定。提交验收记录后，Overview 会保留验收时的版本、规则和测试结果。

```sh
pt milestone accept MVP --by "演练读者"
git add -- trace.config.yaml
git commit -m "docs: record the library pickup acceptance"
pt serve
```

如果发现偏差，保留触发它的操作和实际输出。

> “在 `<版本号>` 上，还书后甲取消，`eligible` 却返回 `null`，预期是乙。请开启后续变更，复现这组操作，再给我新版本试用。”

Agent 带着反馈回到第 02 步。修复并重验后，用户在新的交付版本上再做第 13 步。
