# Claude Code 任务复盘对照

**首轮已知用量为 720 Token，第二轮没有用量记录。** 同一条答复既有流式快照又有结束记录时，Runlens 只计算最终用量。若某次响应完全没有用量记录，则把整轮标为未知。下表对照两款网页产品的源码解析入口，另见 [Codex 同机界面实测](competitive.md)和 [Codex 解析对照](benchmark.md)。

## 两轮提问，五次操作

[合成样本](source-fixtures.mjs)的首轮先运行测试并失败，将 `pear.js` 中的数字从 0 改为 1、从 1 改为 2，调用一次 `mcp__books__find`，最后再次运行同一测试并通过。第二轮只追问改动内容。两轮都有最终答复。脚本把命令和工具名作为文本解析，未运行样本中的命令或访问 MCP 服务。

| 观察点                 | Runlens                                    | Agent Trail                                      | Session Observer                                                                 |
| ---------------------- | ------------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------- |
| 基础样本               | 2 轮，5 次工具调用                         | 2 条用户消息，5 次工具调用                       | 2 条 User，5 条 Tool_Call                                                        |
| 结果与失败             | 5 个结果均已关联，首次失败，末次为疑似重试 | 5 个活动均绑定结果，第一个 error，后四个 success | 5 条 Tool_Result，保留了失败文本，本入口的结果事件缺少可匹配的 callId 和 isError |
| 一个父会话带两个子代理 | 3 个独立 ID，2 个子会话均指向父会话        | 同左                                             | 同左                                                                             |

重试关系来自失败后再次出现的相同工具和参数，也可能是一次主动复测。Runlens 可回查两次替换的前后片段，无法据此还原行号、完整文件或磁盘最终内容。一次 MCP 调用也不能说明发起了几次网络请求。

## Token 和费用

每条有用量的完整响应含普通输入 60、缓存读取 30、缓存写入 10、输出 20。首轮 6 条响应在 Runlens 中共输入 600、输出 120。缓存读取 180、写入 60 已包含在输入里。Session Observer 的事件 `tokenUsage.total` 仅含普通输入和输出，缓存另列，因此 480 加缓存 240 与 720 可对齐。

| 样本                         | Runlens 首轮 Token | Agent Trail 会话 Token | Session Observer 事件合计 |
| ---------------------------- | -----------------: | ---------------------: | ------------------------: |
| 基础                         |                720 |                    720 |            480 + 缓存 240 |
| 重复结束行                   |                720 |                    720 |            480 + 缓存 240 |
| 同一响应的中间快照           |                720 |                    828 |            480 + 缓存 240 |
| 缺失一次用量                 |               未知 |                    600 |            400 + 缓存 200 |
| 费用齐全，含快照和重复结束行 |                720 |                    828 |            480 + 缓存 240 |
| 缺失一次费用                 |                720 |                    720 |            480 + 缓存 240 |

- `duplicate` 原样重复首轮结束行，包含相同 UUID。`snapshot` 在该行前插入一个 UUID 不同、响应 ID 相同的中间快照，含输入 100 和临时输出 8。828 比最终量多出的 108 正好等于该快照。
- `partial` 只删除第一条响应的用量。剩余五条共 600，整轮总量未知。第二轮始终没有用量，所以表中各列都不能视为两轮的实际总消耗。
- `cost` 为首轮每条最终响应设置 0.01 美元的 `costUSD`，其中末条响应另有 0.004 美元的中间快照和一条完全重复的结束行。Runlens 记录 0.06 美元，Session Observer 的 `recordedCostUsd` 事件之和同为 0.06 美元。
- `cost-partial` 仅给五条响应设置费用。Runlens 报告已知 0.05 美元并标记 `costPartial`，Session Observer 事件已知数值之和为 0.05 美元。两份费用样本中，Agent Trail 解析结果均未提供会话 `sourceCostUsd`。所有金额均为虚构的日志字段，未核验任何实际账单或定价。
- `delegation` 另建父会话和两个子代理文件。三份记录共享原始 sessionId，子文件放在父会话 ID 目录的 `subagents` 下。Runlens 另校验两次 Agent 调用都指向各自的子会话。父、子一、子二在 Runlens 和 Agent Trail 中分别为 360、120、120 Token。Session Observer 分别为 240、80、80，另列缓存 120、40、40。这里只核对各文件的独立用量，不把子代理重复加到父会话。

## 测试范围与复现

macOS arm64，Node 26.12.1，独立 HOME 和临时目录，三方使用相同 JSONL。下面列出测量入口。没有访问个人日志，也未运行第三方数据库汇总、归组、价格计算或网页展示，结果仅反映固定版本解析层的行为。

- Runlens [createClaudeParser](../server/conversations.mjs) 对每份文件新建独立解析器，逐行调用 `feed`，检查 `session.turns` 与步骤。
- [Agent Trail 0.2.0](https://github.com/camtrik/agent-trail/blob/d81881f75605c20e68e320d9992ccc3a8756bb33/ingest/parser/claude.ts) 用 `parseClaudeSession` 读取文件，检查会话指标、消息、活动与关联结果。
- [Session Observer 0.1.1](https://github.com/Ax-For/session-observer/blob/85e84134f1b5dc7ce80b54131d8c4fa271e0edca/shared/observer-core.js) 每份文件用独立上下文逐行调用 `parseClaudeCodeLineToEvent`，展平事件，累加 `tokenUsage`，不再累加快照 `reportedTokenUsage`。

仅复测 Runlens 时，在项目根目录运行以下命令。输出目录必须尚不存在。脚本会断言两轮回答、用量、费用、分类、工具参数与结果、失败、疑似重试、修改片段及子代理关联。

```sh
mkdir -p .cache
node docs/source-fixtures.mjs .cache/new-claude-samples
```

复测三方时，先按以上固定提交准备源码到 `.cache/peers/agent-trail` 和 `.cache/peers/session-observer`，审阅待执行的代码。将 esbuild 0.27.7 加入 PATH 后，从项目根目录执行以下命令。无需启动网页服务。

```sh
set -eu
mkdir -p .cache
work="$(mktemp -d .cache/claude-review.XXXXXX)"
mkdir -p "$work/home" "$work/tmp" "$work/build"
export HOME="$PWD/$work/home" TMPDIR="$PWD/$work/tmp"
export XDG_CONFIG_HOME="$HOME" XDG_CACHE_HOME="$TMPDIR"
esbuild .cache/peers/agent-trail/ingest/parser/claude.ts \
  --bundle --platform=node --outfile="$work/build/claude.cjs"
node docs/source-fixtures.mjs "$work/samples" "$work/build" .cache/peers/session-observer
```

脚本生成 9 份文件，标准输出包含 7 条 JSON。按 `variant` 找到相应实验。每个实验独立使用，多个变体会复用会话 ID，不要把整个输出目录当作一个会话库统计。第三方输出只记录，不作为 Runlens 的通过条件。
