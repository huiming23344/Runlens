# Codex History Viewer 的扩展主机与图表实测

**结果**　使用独立的 VS Code 1.150.0 扩展主机激活 [Codex History Viewer 3.0.3](https://github.com/HizTam/codex-history-viewer/tree/54ce9adb2e75d229dec2f1ea24c34dfec49d63bf)。三份合成记录都成功打开 Markdown，正文包含各自的计数任务和测试通过的答复。扩展还创建了会话聊天和 History Insights 两个 Webview。测试主机退出码为 0。

## 看到了什么

| 实际执行的扩展命令 | 检查结果 |
| --- | --- |
| historyView.focus、refresh | 独立扩展在 VS Code 中激活，刷新命令执行完成 |
| openSessionMarkdown | 三个文档的文本长度依次为 802、627、627 个 JavaScript 字符串单元。每份均命中任务和答复文本 |
| openSession | 标签组中出现 codexHistoryViewer.chat 对应的 Webview |
| showHistoryInsights | 在聊天面板外新增 codexHistoryViewer.historyInsights 对应的 Webview |

## 补测 History Insights 图表与页内搜索

**三份合成日志在原版图表中显示 840 Token。** 补测时，带 DOM 回传探针的独立扩展副本两次在激活阶段超时，未取得编辑器内的图表读数。以下结果来自隔离的无头 Chromium。它载入同一提交的原版图表和搜索脚本，用本地替身接收发送给编辑器的消息，全程拦截页面网络请求。

| 操作 | 实际观测 |
| --- | --- |
| 让分析器读取三份日志，渲染汇总卡 | 3 个会话，3 次用户请求，输入 700、输出 140、推理 35、总计 840 Token。推理已计入输出 |
| 查看 Activity 默认的 Sessions 热图 | 2026 年 1 月 1 日至 3 日每天 1 个会话，三个按钮宽度均为 42 CSS 像素 |
| 点击 Display metric，选择 Total tokens | 三天的按钮无障碍名称分别报出 120、240、480，每天的数据覆盖均为 1/1 |
| 点击 1 月 2 日的热图格 | 捕获到消息 `{"type":"showDay","ymd":"2026-01-02"}`。未验证编辑器接收后的跳转 |
| 用页内搜索匹配器查询三条用户消息 | `pear` 命中 2 条，`bread` 命中 1 条，`counter` 命中 3 条。只测试用户消息的文本匹配，未操作全局索引或编辑器搜索框 |

分析器处理了 3 份记录，失败 0 份，其中 1 份只具备部分数据。Token 均可用。文件指标为部分覆盖，汇总值为 0 个可识别文件、新增 2 行、删除 2 行、1 次变更事件。这个样本的目录和补丁路径均为相对路径。不能将文件汇总值解读为没有改动。原始记录中的两次修改以及去重器、展示层的不同粒度见[首轮解析入口实验](benchmark.md)。

### 如何复测图表

1. 使用下方固定版本和合成目录。逐条从首行读取元数据，以会话 ID 作为 cacheKey 和 identityKey，指定 Codex 来源、文件路径、大小与修改时间。调用上游 `analyzeSessionFile`。另用 `buildChatSessionModel` 取得角色为 user 的消息文本。独立 Node 进程只给 vscode 模块提供英文语言和默认配置。
2. 同一批 ID 组成快照引用，项目取首行 cwd，日期按首行时间戳的 UTC 日期分桶，日期基准为 started。把分析条目和快照传给 `aggregateHistoryInsights`。此步骤自行构造筛选范围，未测试扩展的目录发现、缓存重建和时区筛选。
3. 在 1360 × 900 的无头 Chromium 空页放置 `<main id="app"></main>`。为 `acquireVsCodeApi` 提供空初始状态并记录 postMessage。加载上游 sharedFileKind 和 historyInsights 样式、生成的 localization.js、带相同指纹的 localizationBridge.js、[historyInsights.js](https://github.com/HizTam/codex-history-viewer/blob/54ce9adb2e75d229dec2f1ea24c34dfec49d63bf/media/historyInsights.js) 和 [pageSearchCore.js](https://github.com/HizTam/codex-history-viewer/blob/54ce9adb2e75d229dec2f1ea24c34dfec49d63bf/media/pageSearchCore.js)。
4. 通过窗口消息传入 `{type: "model", model}`。读取汇总卡和 `.heatCell` 的 aria-label，点击首个 `.activityMetricTrigger` 并选择 Total tokens，重新读取日期格。点击第二格后检查消息。对每条提示词执行 `CHV_PAGE_SEARCH.compileQuery(query, false).findAll(text)`，只统计至少有一次匹配的提示词。浏览器测试限时 18 秒，超时后最多再等 2 秒强制终止。

以上补测验证了上游图表脚本的真实渲染与点击处理。替代宿主没有复现 VS Code 的主题、完整 HTML 和内容安全策略，不能据此评价编辑器内的整页视觉质量。

## 扩展主机复测条件

1. 将固定版本源码单独检出，恢复上游原始本地化文件，按锁文件安装依赖、生成本地化资源、编译扩展及 Webview。不能直接使用首轮解析测试的翻译替身。
2. 用[合成记录脚本](competitive-fixtures.mjs)准备空目录。为 VS Code 指定独立的 HOME、user-data-dir 和 extensions-dir，使用 extensionDevelopmentPath 加载编译后的源码目录，不安装到日常编辑器。将 codexHistoryViewer.sessionsRoot 指向合成目录，只启用 Codex 数据源，关闭归档和图片，开启基础时间轴。
3. 通过 VS Code 的 extensionTestsPath 运行测试模块。模块中用 vscode.extensions.getExtension 取得 hiztam.codex-history-viewer，激活后校验配置的会话目录。按文件名排序，对每个文件使用带 fsPath 的参数执行 openSessionMarkdown，读取 activeTextEditor.document.getText()，检查任务与答复。再为第一条记录执行 openSession 并打开 showHistoryInsights，检查 window.tabGroups.all 下的 tab.input.viewType。命令均带 codexHistoryViewer 前缀。
4. 实测仅使用合成记录。编辑器本身仍尝试访问外部服务，出现网络超时日志，因此不将这项测试解读为 VS Code 环境完全离线。

## 对 Runlens 的启发

扩展能在同一编辑器里提供文本记录和专门分析面板。Runlens 选择在独立浏览器内按项目和路径跨会话追溯补丁，并把分析结果跳转到原始步骤。当前没有 VS Code 内的一键文件定位和编辑器集成。

[返回四项目对比](competitive.md)
