# 同一轮 Codex 任务，四个项目读出了什么？

**结论**　四套入口都读出了 120 Token 和子代理的父 ID。Runlens 能把这条样本里的失败、修复、再测试连起来。History Viewer 也正确合并了双写改动。单一合成样本只能说明这些事件形态的兼容性，不能证明整套产品体验持平。

> 本文保留首轮基线。随后增加了多维分析、正文搜索和跨会话对比。新版部署、界面观察及当前差距见[同机实测](competitive.md)。

## 首轮实测范围

macOS arm64，Node 26.12.1，esbuild 0.25.12，独立临时目录和空 HOME。实际执行下列代码，未启动三个参考项目的完整 GUI。链接固定到测试时的提交。

- [Agent Trail 0.2.0](https://github.com/camtrik/agent-trail/blob/d81881f75605c20e68e320d9992ccc3a8756bb33/ingest/parser/codex.ts) 的 parseCodexSession，观察 session、activities 和结果关联，未运行入库后的汇总。
- [Codex History Viewer 3.0.3](https://github.com/HizTam/codex-history-viewer/blob/54ce9adb2e75d229dec2f1ea24c34dfec49d63bf/src/chat/chatModelBuilder.ts) 的 buildChatSessionModel，开启明细和基础时间轴，另运行文件去重器和代理元数据解析器。测试替身只提供 VS Code 语言与翻译键，未验证编辑器交互和翻译。
- [Session Observer 0.1.1](https://github.com/Ax-For/session-observer/blob/85e84134f1b5dc7ce80b54131d8c4fa271e0edca/shared/observer-core.js) 的 parseCodexLineToEvent，共用上下文按行调用，未运行后续语义聚合。Raw 表示原文仍可查看。
- [Runlens](../server/parser.mjs) 的 parseSession，另有[项目验收计划](acceptance.md)。

## 解析层结果

[合成任务](compare.mjs)共 17 行，要求修正梨的计数。用户消息和答案各写入两种格式，第一次测试失败，exec 脚本包含列目录和搜索，同一文件改两次，随后测试通过，并调用书籍服务。另跑一遍，仅将来源改成子代理。脚本中的命令和搜索都是字符串，未执行。

| 观察点 | Agent Trail | History Viewer | Session Observer | Runlens |
|---|---|---|---|---|
| 用户输入双写 | userMessageCount 为 2 | 1 条用户消息 | 1 Prompt 和 1 Raw | 1 轮，提示词只出现一次 |
| 首次测试退出码 1 | 有结果，活动仍为 pending | 工具卡保留退出码文本 | Tool_Call 与 Tool_Result | 标记错误并保留输出 |
| exec 内 2 个操作 | 1 条 exec，结果数组空 | 1 张 exec 卡，有输出 | 脚本和输出均为 Raw | 推断 1 命令和 1 Web 操作，整组输出只挂一次 |
| patch_apply_end 与 FileChange 双写，再一次 FileChange | activities 无文件项 | 去重器 3→2，展示层同文件合为 1 项，+2/−2 | 3 个 Raw | 两份独立 Diff，0→1、1→2 |
| 仅有 CommandExecution 的成功复测 | 无对应 activity | 无对应工具卡 | Raw | 保留退出码 0，关联先前失败 |
| 仅有 McpToolCall | 无对应 activity | 无对应工具卡 | Raw | 1 次 MCP，有参数与结果 |
| 输入 100 含缓存 40，输出 20 含推理 5 | 120 | 120 | 120 | 120 |
| 子代理变体 | parentSessionId 正确 | parentThreadId 正确 | parentSessionId 正确 | parentId 正确 |

本例 7 步中有 2 步按脚本静态推断，不能据此断言两步都执行过或并行运行。MCP 与 Web 的底层 HTTP 请求数未知。重复执行相同命令也可能是独立验证，重试关系为推断。

## 产品层对照与差距

此表参考各项目文档和本项目代码，不对未实测的功能打分。参考文档为 [Trail](https://github.com/camtrik/agent-trail/blob/d81881f75605c20e68e320d9992ccc3a8756bb33/README.zh-CN.md)、[Viewer](https://github.com/HizTam/codex-history-viewer/blob/54ce9adb2e75d229dec2f1ea24c34dfec49d63bf/README.md)、[Observer](https://github.com/Ax-For/session-observer/blob/85e84134f1b5dc7ce80b54131d8c4fa271e0edca/README.zh-CN.md)。

| 场景 | 参考项目的能力 | Runlens 覆盖和差距 |
|---|---|---|
| 本地大目录 | Observer 有受限内存测试和查询取消，Viewer 支持简化展示 | 后台增量索引、SQLite 缓存，单个超长会话仍需解压明细。没有同机四方性能排名 |
| 搜索与整理 | Trail 提供正文全局检索，Viewer 有收藏、标签与归档 | 项目、会话 ID、提问、答案、步骤标题和文件路径可搜，未索引全部工具输出 |
| 每轮回放与实时性 | Trail 逐轮回放，Viewer 可启用 live 时间轴，Observer 支持实时跟随和暂停 | 轮次、时间定位与执行瀑布图，未覆盖 Observer 的多会话实时性能监控 |
| 耗时与 Token | Trail 成本趋势，Viewer 统计热图，Observer 预算和价格审计 | 以单轮用量和活动耗时为主，未提供价格账本 |
| 并发和委派 | Viewer 有 Agent Runs，Observer 独立归属子代理用量 | 利用时间重叠与父子关系，不能从脚本时间精确还原组内调度 |
| 文件追溯 | Viewer 从工作区文件追查跨会话更改 | 逐次 Diff 在当前任务内查看，缺少编辑器级跨会话文件历史 |
| 复盘和工具证据 | Trail 有参数结果，Observer 可对比两会话并关联 Git 时间窗口 | 聚焦单轮失败、重复修改、外部工具与建议证据。未验证跨会话归因或真实代码正确性 |
| 数据源 | 三者都覆盖多种代理 | 集中支持 Codex JSONL，未对其他代理做兼容承诺 |

## 复现

从 Runlens 根目录执行。仅在新建临时目录使用下列命令，首次下载需要网络。第三方解析代码以当前用户权限运行，建议先审阅固定版本。每次复跑请使用新目录，样例采用排他创建防止覆盖。

```sh
set -eu
root="$PWD"
cd "$(mktemp -d)"
checkout() {
  git init -q "$2"
  git -C "$2" fetch -q --depth=1 "https://github.com/$1.git" "$3"
  git -C "$2" checkout -q --detach FETCH_HEAD
}
checkout camtrik/agent-trail agent-trail d81881f75605c20e68e320d9992ccc3a8756bb33
checkout HizTam/codex-history-viewer codex-history-viewer 54ce9adb2e75d229dec2f1ea24c34dfec49d63bf
checkout Ax-For/session-observer session-observer 85e84134f1b5dc7ce80b54131d8c4fa271e0edca
npm install --ignore-scripts --no-audit esbuild@0.25.12
export HOME="$PWD/home"
mkdir "$HOME"
echo 'module.exports = {env:{language:"en"}}' > stub.cjs
echo 'exports.t = key => key' > codex-history-viewer/src/i18n.ts
bundle() { node_modules/.bin/esbuild --bundle --platform=node "$@"; }
bundle agent-trail/ingest/parser/codex.ts --outfile=trail.cjs
bundle codex-history-viewer/src/agents/codexAgentMetadata.ts --outfile=agent.cjs
bundle codex-history-viewer/src/sessions/codexFileChangeEvents.ts --outfile=changes.cjs
bundle codex-history-viewer/src/chat/chatModelBuilder.ts --alias:vscode=./stub.cjs --outfile=viewer.cjs
node "$root/docs/compare.mjs" "$root/server/parser.mjs" > result.json
node "$root/docs/compare.mjs" "$root/server/parser.mjs" --child > child.json
```

脚本对 Runlens 上述关键计数和关联做断言。检查 result.json 的 trail.activities、viewer.items、history、observer 和 runlens.turns，再看 child.json 的父 ID。保留原数据结构以便区分工具卡、活动和原始行。
