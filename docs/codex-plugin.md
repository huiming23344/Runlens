# 在 Codex 对话里复盘 Runlens 数据

Runlens 的 [Codex 插件](../plugins/runlens/plugin.json)提供一个技能 `$runlens-review`。它让你在对话中比较用量和失败次数。看某项任务的命令、改动或复测证据时，打开本机网页。插件可独立卸载，不影响网页或已有索引。

## 用合成演示试一次

1. 按 [README](../README.md) 安装并构建，在项目根目录执行 `npm run demo`。保留这个终端。
2. 在另一个终端进入同一项目根目录。下列命令会登记此仓库的本地插件目录并安装 Runlens。需要支持 `codex plugin` 的 CLI，本项目实测版本为 0.177.4。

   ```sh
   codex plugin marketplace add .
   codex plugin add runlens@runlens-local
   ```

3. 开一个新 Codex 会话，选择 Runlens 的技能或输入下面的问题。

   > 用 $runlens-review 看看合成演示的 Token 统计完整吗？

   预期答复中有 23 个会话、24 轮、22 轮有用量记录，覆盖率 91.67%。已记录 67.91K Token，精确值为 67,906。缺失的两轮不能补零。可在[本机演示](http://127.0.0.1:4317)的「多维分析」里复核。

如果想先看插件拿到的数据，可以从项目根目录直接执行脚本。无需安装插件，也不会调用模型。

```sh
node plugins/runlens/skills/runlens-review/scripts/report.mjs
node plugins/runlens/skills/runlens-review/scripts/report.mjs --agent codex --markdown
node plugins/runlens/skills/runlens-review/scripts/report.mjs --agent claude
```

## 对话里能看到什么

Runlens 0.3.1 配套的插件 0.3 通过技能在回答里给出简表与链接。输入「用 $runlens-review 看合成演示里 Codex 的用量，给我筛选参数和链接」，就能看到类似下面的结果。没有常驻侧栏或自动刷新面板。

**合成演示 · Codex · 全部时间 · 端口 4317**

| 指标 | 合计 |
| --- | ---: |
| 会话 / 轮次 | 14 / 15 |
| 已知 Token | 46.71K |
| 用量覆盖 | 13/15 轮（86.67%） |
| 缺少用量 | 2 轮 |
| 失败 / 工具操作 | 2 / 24 |

[用量概览](http://127.0.0.1:4317/?mode=demo&agent=codex&days=all&view=overview) · [工具与失败](http://127.0.0.1:4317/?mode=demo&agent=codex&days=all&view=tools) · [预算](http://127.0.0.1:4317/?mode=demo&agent=codex&days=all&view=budget)

以上链接只在运行对应服务的电脑上生效。打开时看板会按链接中的模式、来源、时间和页签初始化。相对时间随打开日期变化，任务追加后数字也会变化。链接不包含搜索词、项目名、会话 ID 或工具参数。演示和真实服务端口调换时，模式不符的链接会被拒绝。查看某步命令和结果，请在「工具」展开工具并点击对应证据。

Claude Code 的 9 轮演示均有记录，共 21.2K Token。两组任务内容不同，数字仅供核对。

## 比较自己的用量

要让本机数字进入对话，请在另一个终端用 `RUNLENS_PORT=4318 npm start` 启动本机只读索引，等看板显示扫描完成。例如可以问以下问题。

> 用 $runlens-review 查我本机 4318 端口的 Runlens。比较最近 7 天和之前 7 天的工具失败比例，同时列出调用数、疑似重试数和 Token 覆盖率。

等价的脚本命令为 `node plugins/runlens/skills/runlens-review/scripts/report.mjs --local --port 4318 --days 7`。若只运行了默认端口的真实服务，保留 `--local`、省略端口即可。

| 选项 | 范围 |
| --- | --- |
| 不加 `--local` | 仅合成演示，默认连接 127.0.0.1 的 4317 端口，合计两种来源 |
| `--local` | 使用指定端口已启动的本机索引，默认仅查 Codex，即使网页已启用 Claude Code。统计全部项目，包含子代理，不跟随网页筛选 |
| `--agent codex`、`--agent claude`、`--agent all` | 分别选择 Codex、Claude Code、所有已启用的来源。要查询本机 Claude Code，需启动含该来源的服务并明确指定 `--local --agent claude` 或 `--local --agent all` |
| `--days 1`、`7`、`30` | 按服务所在时区和任务开始日分组，包含尚未结束的今天，同时返回紧邻的上一段等长日历区间。全库开始日未知的轮次单列并排除 |
| `--days all` | 默认全量，包括日期未知的轮次，无对照期 |
| `--markdown` | 对话用的简表和三个本机链接，Token 使用 K、M、B、T 缩写，最多保留两位小数。脚本省略该开关时仍返回原始整数 JSON |

失败比例用实录失败数除以实录工具操作数。工具操作数为零时没有可比较的比率。疑似重试需要回到「工具」页核对参数和结果。推断操作另列。MCP 和网页工具调用数不能表示实际网络流量。文件改动按成功步骤和路径计次。Token 只统计有明确记录的轮次。

## 权限与排查

- 每次执行脚本只向固定回环地址发送一次 `GET /api/summary`，传入数据模式、来源和时间范围，不跟随重定向。接口只输出固定选项、计数和缺失标记。脚本再次挑选和检查字段。本机链接由已校验的选项生成，忽略接口提供的链接及额外文本。不会输出提示词、回答、文件路径、工具名、模型名、项目名或会话 ID。
- **在 Codex 中使用时，汇总数字会进入当前对话。** 任务量与使用频率也可能敏感。若要求数据留在本机，只使用网页或直接在本机终端运行脚本。看板其他接口仍能在本机访问详情。不要公开端口。
- 模式不符会拒绝查询，不会自动改查另一种来源。首次建库、目录不可读或损坏归档可能导致暂时不可用。先看网页的索引状态，再检查服务版本、端口与沙箱的回环访问权限。汇总只覆盖可识别的已索引记录。
- 本仓库是[本地插件目录](https://developers.openai.com/plugins/build/plugins)，没有提交到公共插件商店。实测覆盖隔离配置下的 CLI 安装、已安装脚本与浏览器对照，未验证桌面端的插件目录界面。支持方式详见 [Codex 官方插件说明](https://developers.openai.com/codex/plugins)。

## 卸载

```sh
codex plugin remove runlens@runlens-local
codex plugin marketplace remove runlens-local
```

卸载后重新开启会话。停止网页服务或删除缓存可参考[本机索引说明](indexing.md)。
