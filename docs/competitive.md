# 同一台 Mac 上，四个工具怎样解释一次 Codex 任务？

**结论**　先从项目和用量找异常，再回到某次工具调用、补丁和复测，Runlens 已能走通这条路径。若主要工作在 VS Code 内，编辑器与文件历史的联动仍值得参考 History Viewer。若重点是多种 Agent、历史价格和服务诊断，Session Observer 与 Agent Trail 覆盖更广。不能据此给四款产品的全部能力排名。

## 方法

第二轮测试在 macOS arm64 上实际部署，第三方项目只读取隔离的合成目录。三个参考项目分别固定在 [Agent Trail d81881f](https://github.com/camtrik/agent-trail/tree/d81881f75605c20e68e320d9992ccc3a8756bb33)、[Codex History Viewer 54ce9ad](https://github.com/HizTam/codex-history-viewer/tree/54ce9adb2e75d229dec2f1ea24c34dfec49d63bf) 和 [Session Observer 85e8413](https://github.com/Ax-For/session-observer/tree/85e84134f1b5dc7ce80b54131d8c4fa271e0edca)。网页测试使用 Chromium 与中文区域设置，扩展使用独立 VS Code 环境。首轮的[解析层对照](benchmark.md)与本次图形界面观测分开记录。

[样本生成器](competitive-fixtures.mjs)构造三个不同日期的会话，每个会话只有一个用户任务，用户消息分别记录在两类事件中。任务一沿用[17 行原样本](compare.mjs)，包含失败、两次改动、成功复测、复合脚本及 MCP。后两次任务各运行一个测试。日志中的命令不执行。

| 项目 | 日期 | 任务 | 输入 | 其中缓存 | 输出 | 其中推理 | 合计 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| orchard | 01-01 | Fix the pear counter | 100 | 40 | 20 | 5 | 120 |
| orchard | 01-02 | Check the pear counter | 200 | 100 | 40 | 10 | 240 |
| bakery | 01-03 | Check the bread counter | 400 | 200 | 80 | 20 | 480 |
| 全部 | 3 天 | 3 轮 | 700 | 340 | 140 | 35 | 840 |

## 界面实测

- **Agent Trail 0.2.0**　默认 30 天窗口不包含样本，切换 ALL 后出现 3 个会话、2 个项目、840 Token。项目榜 bakery 480、orchard 360，模型榜为 480 / 240 / 120。总览和 SES 列表显示 6 轮，打开第一条记录只看到 1 轮和两个工具卡 exec_command、exec，能读到最终答复。结合首轮解析结果，双写的用户消息可能导致列表与详情口径不同。
- **Session Observer 0.1.1**　事件检索显示 3 个活动、18 条归组记录。问答搜索 pear 命中两个会话。首个任务显示 1 个工具，文件内原始事件为 17 条，两个数字不能直接对比。用量分析切换「每日历史 → 全部日期」显示 840 Token，CSV 下载后核对 3 行输入与输出之和也为 840。三种虚构模型均未计价。会话管理把两次 orchard 任务归为 360 Token。
- **Codex History Viewer 3.0.3**　详见[独立 VS Code 部署、实测路径和限制](competitive-viewer.md)。其交互在编辑器内完成，未把扩展等同为浏览器服务。
- **Runlens**　全量筛选为 3 个会话、3 轮、840 Token。工具页有 7 次实录操作和另列的 2 次脚本推断。其中命令 4 次、文件 2 次、MCP 1 次。命令失败率 1/4，按疑似重试筛选剩下一轮。文件页 pear.js 成功改动两次。对照时发现缺少 turn_context 的任务未使用 session_meta.model，已增加模型回退测试。任务耗时取任务起止时间，不能和其他工具的模型等待时间直接相减。

## 产品审查后的取舍

| 用户问题 | 对照中看到了什么 | Runlens 的处理及剩余差距 |
| --- | --- | --- |
| 哪个项目耗费最多 | Trail 有项目、模型、Token 和成本榜 | 全局按时间、项目、角色、模型、任务条件交叉筛选，可下钻到任务。只接入 Codex |
| 怎样反复看同一批任务 | Observer 的问答检索和保存入口，Viewer 的历史导航 | 支持任务收藏、带参数及结果的搜索、保存分析条件。没有跨设备同步或标签库 |
| 能否看出失败后发生了什么 | Trail 展示工具轨迹，Observer 将事件归组 | 瀑布图、逐步输出、重试推断、跨会话文件与证据跳转。命令内部写盘可能没有补丁 |
| 任务之间如何比较 | Observer 提供会话管理和历史统计 | 可以对照两个会话或各自选一轮，差异缺少完整数据时标注。未接入 Git 时间窗口 |
| 能否制定预算 | Observer 可配置本机价格与历史，Trail 支持成本排行 | 按模型手填单价试算，提示覆盖率。没有历史价格表、账单接入或实际计费校验 |
| 能否分享结果 | Observer 可导出每日用量 | 导出受限的按日数字，省略项目、模型、提问、路径和日志。日期和活动规模仍可能敏感 |
| 如何解释正在运行的任务 | Observer 有服务诊断，Trail 有即时动态 | 多会话动态可暂停，按活动时间提示久未更新。没有进程级资源诊断或令牌流速测量 |

## 如何复测

1. 用空目录执行 `node docs/competitive-fixtures.mjs <sessions目录>`。生成器拒绝覆盖已有的同名文件。为参考工具设置独立 HOME 和配置目录，将 CODEX_SESSIONS_DIR 指向这个目录。安装时使用各自锁文件。不要将真实日志放入对照环境。
2. Agent Trail 用 pnpm 安装，单独构建 better-sqlite3，使用 tsx 启动 ingest 和 Next.js 生产版。实测副本有两处部署调整，强制 ingest 监听 127.0.0.1，移除构建时下载的 Google 字体，沿用系统字体。未修改解析器和统计逻辑。INGEST_PORT 为 4382，INGEST_URL 指向同一回环端口，Next.js 监听 127.0.0.1 的 4380 端口。
3. Session Observer 使用 npm ci、Vite 生产构建与 node server.js，HOST 为 127.0.0.1，PORT 为 4381。保持会话写入功能关闭。VS Code 只使用独立的扩展目录。
4. 在 Runlens 根目录构建，设置 RUNLENS_SESSIONS 为合成目录，使用独立 RUNLENS_CACHE 及 RUNLENS_PORT=4383 运行 npm start。内置 npm run demo 是另一批用于交互教学的样本。
5. 安装 README 指定的 Chromium 后执行 `node docs/competitive-check.mjs`。它只访问这三个本机网页，检查已观测的固定版本结果，CSV 仅在临时浏览器上下文中读取。升级上游后若结果改变，需检查断言和界面，不能直接当作上游故障。

这组样本适合查统计口径，不足以衡量大型目录速度、所有日志版本、日常易用性或全部第三方能力。没有在参考项目里导入个人会话。Runlens 的大目录测试见[性能记录](performance.md)和[本轮验收](roadmap.md)。
