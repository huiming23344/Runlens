# Codex History Viewer 在 VS Code 中的实测

**结果**　使用独立的 VS Code 1.150.0 扩展主机激活 [Codex History Viewer 3.0.3](https://github.com/HizTam/codex-history-viewer/tree/54ce9adb2e75d229dec2f1ea24c34dfec49d63bf)。三份合成记录都成功打开 Markdown，正文包含各自的计数任务和测试通过的答复。扩展还创建了会话聊天和 History Insights 两个 Webview。测试主机退出码为 0。

## 看到了什么

| 实际执行的扩展命令 | 检查结果 |
| --- | --- |
| historyView.focus、refresh | 独立扩展在 VS Code 中激活，刷新命令执行完成 |
| openSessionMarkdown | 三个文档的文本长度依次为 802、627、627 个 JavaScript 字符串单元。每份均命中任务和答复文本 |
| openSession | 标签组中出现 codexHistoryViewer.chat 对应的 Webview |
| showHistoryInsights | 在聊天面板外新增 codexHistoryViewer.historyInsights 对应的 Webview |

这里检查的是扩展主机、文档正文和标签的类型。直接连接界面的自动化调试超时，未核实 Webview 内每个图表的读数、热图交互、搜索命中数或整页视觉质量。因而不把三条任务合计 840 Token 写成扩展界面的实测结果。单条任务读出 120 Token、文件变更合并和父代理识别来自[首轮解析入口实验](benchmark.md)。

## 复测条件

1. 将固定版本源码单独检出，恢复上游原始本地化文件，按锁文件安装依赖、生成本地化资源、编译扩展及 Webview。不能直接使用首轮解析测试的翻译替身。
2. 用[合成记录脚本](competitive-fixtures.mjs)准备空目录。为 VS Code 指定独立的 HOME、user-data-dir 和 extensions-dir，使用 extensionDevelopmentPath 加载编译后的源码目录，不安装到日常编辑器。将 codexHistoryViewer.sessionsRoot 指向合成目录，只启用 Codex 数据源，关闭归档和图片，开启基础时间轴。
3. 通过 VS Code 的 extensionTestsPath 运行测试模块。模块中用 vscode.extensions.getExtension 取得 hiztam.codex-history-viewer，激活后校验配置的会话目录。按文件名排序，对每个文件使用带 fsPath 的参数执行 openSessionMarkdown，读取 activeTextEditor.document.getText()，检查任务与答复。再为第一条记录执行 openSession 并打开 showHistoryInsights，检查 window.tabGroups.all 下的 tab.input.viewType。命令均带 codexHistoryViewer 前缀。
4. 实测仅使用合成记录。编辑器本身仍尝试访问外部服务，出现网络超时日志，因此不将这项测试解读为 VS Code 环境完全离线。

## 对 Runlens 的启发

扩展能在同一编辑器里提供文本记录和专门分析面板。Runlens 选择在独立浏览器内按项目和路径跨会话追溯补丁，并把分析结果跳转到原始步骤。当前没有 VS Code 内的一键文件定位和编辑器集成。

[返回四项目对比](competitive.md)
