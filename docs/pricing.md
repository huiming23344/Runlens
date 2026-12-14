# OpenAI 与 Anthropic API 历史参考价

核对日为 2026-12-14。每列单位均为 **美元／百万 Token**。适用于标准档文本请求、普通上下文长度、无地区或合同加价的情形。价格随应用打包，估算过程不向服务商发送数据。

## 如何理解日期

- 对照 [OpenAI API 更新日志][log] 和下表公告，以 API 开放日的 UTC 零时作为估算起点。这里只能定位到天。发布当天早于实际开放时刻的记录也可能匹配。ChatGPT、Codex 客户端的上线日有时更早。
- 公告未列全三项价格时，使用同名 [API 模型卡](https://developers.openai.com/api/docs/models) 或 [标准价格页][price] 核对。此类估计假定该型号的标准价从开放日起适用，无法证明每一天的实际成交价。已知有变化又缺少完整费率时不补齐。
- 严格匹配表中列出的 ID。快照名中的日期未必是开放日。例如 GPT-5.5 在 2026-04-23 公告中仍待开放，API 更新日志于次日确认上线。更早的任务、未列出的模型和无完整用量的任务无法用本表估价。
- 这些数字用于比较工作量，不代表实际账单或订阅额度。批处理、Flex、Fast、Ultrafast、长上下文加价、OpenAI 独立缓存写入费、媒体、工具、税费及第三方服务均不在表内。请按服务商对账单核算实际支出。

## OpenAI 标准文本费率

| API 开放日 | 模型 ID                                   | 未缓存输入 | 缓存命中 | 输出 | 官方依据                                                                                                                                   |
| ---------- | ----------------------------------------- | ---------: | -------: | ---: | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 2025-04-14 | `gpt-4.1`                                 |          2 |      0.5 |    8 | [公告](https://openai.com/index/gpt-4-1/)                                                                                                  |
| 2025-04-14 | `gpt-4.1-mini`                            |        0.4 |      0.1 |  1.6 | [公告](https://openai.com/index/gpt-4-1/)                                                                                                  |
| 2025-04-14 | `gpt-4.1-nano`                            |        0.1 |    0.025 |  0.4 | [公告](https://openai.com/index/gpt-4-1/)                                                                                                  |
| 2025-05-16 | `codex-mini-latest`                       |        1.5 |    0.375 |    6 | [公告](https://openai.com/index/introducing-codex/)                                                                                        |
| 2025-08-07 | `gpt-5`、`gpt-5-2025-08-07`               |       1.25 |    0.125 |   10 | [公告](https://openai.com/index/introducing-gpt-5-for-developers/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5)         |
| 2025-08-07 | `gpt-5-mini`、`gpt-5-mini-2025-08-07`     |       0.25 |    0.025 |    2 | [公告](https://openai.com/index/introducing-gpt-5-for-developers/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5-mini)    |
| 2025-08-07 | `gpt-5-nano`、`gpt-5-nano-2025-08-07`     |       0.05 |    0.005 |  0.4 | [公告](https://openai.com/index/introducing-gpt-5-for-developers/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5-nano)    |
| 2025-09-23 | `gpt-5-codex`                             |       1.25 |    0.125 |   10 | [更新日志][log] · [模型卡](https://developers.openai.com/api/docs/models/gpt-5-codex)                                                      |
| 2025-11-13 | `gpt-5.1`、`gpt-5.1-2025-11-13`           |       1.25 |    0.125 |   10 | [公告](https://openai.com/index/gpt-5-1-for-developers/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.1)                 |
| 2025-11-13 | `gpt-5.1-codex`                           |       1.25 |    0.125 |   10 | [公告](https://openai.com/index/gpt-5-1-for-developers/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.1-codex)           |
| 2025-11-13 | `gpt-5.1-codex-mini`                      |       0.25 |    0.025 |    2 | [公告](https://openai.com/index/gpt-5-1-for-developers/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.1-codex-mini)      |
| 2025-12-04 | `gpt-5.1-codex-max`                       |       1.25 |    0.125 |   10 | [更新日志][log] · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.1-codex-max)                                                |
| 2025-12-11 | `gpt-5.2`、`gpt-5.2-2025-12-11`           |       1.75 |    0.175 |   14 | [公告](https://openai.com/index/introducing-gpt-5-2/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.2)                    |
| 2026-01-14 | `gpt-5.2-codex`                           |       1.75 |    0.175 |   14 | [更新日志][log] · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.2-codex)                                                    |
| 2026-02-24 | `gpt-5.3-codex`                           |       1.75 |    0.175 |   14 | [更新日志][log] · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.3-codex)                                                    |
| 2026-03-05 | `gpt-5.4`、`gpt-5.4-2026-03-05`           |        2.5 |     0.25 |   15 | [公告](https://openai.com/index/introducing-gpt-5-4/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.4)                    |
| 2026-03-17 | `gpt-5.4-mini`、`gpt-5.4-mini-2026-03-17` |       0.75 |    0.075 |  4.5 | [公告](https://openai.com/index/introducing-gpt-5-4-mini-and-nano/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.4-mini) |
| 2026-03-17 | `gpt-5.4-nano`、`gpt-5.4-nano-2026-03-17` |        0.2 |     0.02 | 1.25 | [公告](https://openai.com/index/introducing-gpt-5-4-mini-and-nano/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.4-nano) |
| 2026-04-24 | `gpt-5.5`、`gpt-5.5-2026-04-23`           |          5 |      0.5 |   30 | [公告](https://openai.com/index/introducing-gpt-5-5/) · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.5)                    |
| 2026-07-09 | `gpt-5.6-terra`                           |          2 |      0.2 |   12 | [更新日志][log] · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.6-terra)                                                    |
| 2026-07-09 | `gpt-5.6-luna`                            |        0.2 |     0.02 |  1.2 | [更新日志][log] · [模型卡](https://developers.openai.com/api/docs/models/gpt-5.6-luna)                                                     |
| 2026-09-03 | `gpt-6-astra`                             |         10 |        1 |   50 | [更新日志][log] · [模型卡](https://developers.openai.com/api/docs/models/gpt-6-astra)                                                      |
| 2026-09-22 | `gpt-6-sol`                               |          2 |      0.2 |   10 | [更新日志][log]                                                                                                                            |
| 2026-09-22 | `gpt-6-luna`                              |        0.1 |     0.01 |  0.5 | [更新日志][log]                                                                                                                            |
| 2026-09-29 | `gpt-6.1-sol`                             |          2 |      0.1 |   10 | [更新日志][log]                                                                                                                            |
| 2026-10-26 | `gpt-6.1-terra`                           |          1 |     0.05 |    5 | [标准价格][price]                                                                                                                          |
| 2026-11-17 | `gpt-6.2-astra`                           |          8 |      0.4 |   40 | [更新日志][log] · [模型卡](https://developers.openai.com/api/docs/models/gpt-6.2-astra)                                                    |
| 2026-11-17 | `gpt-6.2-sol`                             |          2 |      0.1 |   10 | [标准价格][price]                                                                                                                          |
| 2026-12-11 | `gpt-6.3-astra`                           |          8 |      0.4 |   40 | [标准价格][price]                                                                                                                          |

## OpenAI 核算示例与缺口

若一次 `gpt-5` 请求总输入为 100,000，其中 40,000 命中缓存，输出为 5,000，则估算为 `(60,000 × 1.25 + 40,000 × 0.125 + 5,000 × 10) ÷ 1,000,000 = 0.13` 美元。输入总数已含缓存命中量。若输出总数已含推理量，也无需再累加。

- `codex-mini-latest` 的公告列出 75% 缓存折扣，缓存价按 1.50 × 25% 算得。
- [2026-08-21 的更新日志][log] 提到 GPT-5.6 Sol 促销，未列出完整的历史缓存单价及确定的截止日，因此省略 `gpt-5.6-sol` 和指向它的 `gpt-5.6`。
- [GPT-5.4 公告](https://openai.com/index/introducing-gpt-5-4/) 中 Pro 型号的缓存价格留空。未公布与免费含义不同，这些型号不按零价处理。

## Claude API 标准文本费率

下表采用 [Anthropic 价格页](https://platform.claude.com/docs/en/about-claude/pricing) 中的基础档。依据 [API 发布与调价记录](https://platform.claude.com/docs/en/release-notes/overview) 确定日期，并用 [官方模型生命周期表](https://platform.claude.com/docs/en/about-claude/model-deprecations) 核对精确 ID。日期按 UTC 零时近似，不能据此推断更新发生的具体时刻。未单独公布早期缓存价格时，按官方列出的同名模型缓存费率估算。表中保留已退役型号以复盘历史任务，不判断某个账号当时能否调用该模型。

| API 开放或调价日 | 模型 ID                                           | 普通输入 | 缓存命中 | 写入 5 分钟 | 写入 1 小时 | 输出 |
| ---------------- | ------------------------------------------------- | -------: | -------: | ----------: | ----------: | ---: |
| 2025-05-22       | `claude-sonnet-4-20250514`                        |        3 |      0.3 |        3.75 |           6 |   15 |
| 2025-05-22       | `claude-opus-4-20250514`                          |       15 |      1.5 |       18.75 |          30 |   75 |
| 2025-08-05       | `claude-opus-4-1-20250805`                        |       15 |      1.5 |       18.75 |          30 |   75 |
| 2025-09-29       | `claude-sonnet-4-5`、`claude-sonnet-4-5-20250929` |        3 |      0.3 |        3.75 |           6 |   15 |
| 2025-10-15       | `claude-haiku-4-5`、`claude-haiku-4-5-20251001`   |        1 |      0.1 |        1.25 |           2 |    5 |
| 2025-11-24       | `claude-opus-4-5`、`claude-opus-4-5-20251101`     |        5 |      0.5 |        6.25 |          10 |   25 |
| 2026-02-05       | `claude-opus-4-6`                                 |        5 |      0.5 |        6.25 |          10 |   25 |
| 2026-02-17       | `claude-sonnet-4-6`                               |        3 |      0.3 |        3.75 |           6 |   15 |
| 2026-04-16       | `claude-opus-4-7`                                 |        5 |      0.5 |        6.25 |          10 |   25 |
| 2026-05-28       | `claude-opus-4-8`                                 |        5 |      0.5 |        6.25 |          10 |   25 |
| 2026-06-30       | `claude-sonnet-5`                                 |        2 |      0.2 |         2.5 |           4 |   10 |
| 2026-07-24       | `claude-opus-5`                                   |        5 |      0.5 |        6.25 |          10 |   25 |
| 2026-09-22       | `claude-opus-5-5`                                 |        4 |      0.2 |           5 |           8 |   20 |
| 2026-09-28       | `claude-sonnet-5-5`                               |        2 |      0.2 |         2.5 |           4 |   10 |
| 2026-10-07       | `claude-sonnet-5-5`                               |        2 |      0.1 |         2.5 |           4 |   10 |

[Sonnet 4.5](https://www.anthropic.com/news/claude-sonnet-4-5) 和 [Haiku 4.5](https://www.anthropic.com/news/claude-haiku-4-5) 的发布公告明确给出了短 ID。Haiku 4.5 快照标记为 10 月 1 日，实际以 10 月 15 日发布为起点。Sonnet 5.5 在 2026-10-07 将缓存命中单价从 0.20 降至 0.10，保留了两版价格。

Runlens 的总输入包含命中和写入。普通输入量等于总输入减去命中量、5 分钟写入量与 1 小时写入量。写入量按各自费率单独计价，不能再次按普通输入收费。若只有写入总数且大于零，无法区分时长时不套用任一写入价。

例如 Sonnet 4.5 的总输入为 10,000，其中命中 4,000，5 分钟写入 2,000，1 小时写入 1,000，另有输出 500。费用为 `(3,000 × 3 + 4,000 × 0.30 + 2,000 × 3.75 + 1,000 × 6 + 500 × 15) ÷ 1,000,000 = 0.0312` 美元。

不覆盖 Claude Code 订阅、Fast、Batch、区域加价、第三方托管或长上下文附加费。Haiku 5.5 按每个请求的输入是否超过 100,000 Token 分档，仅凭整轮合计无法选择单价，因此未收录。

[log]: https://developers.openai.com/api/docs/changelog
[price]: https://developers.openai.com/api/docs/pricing
