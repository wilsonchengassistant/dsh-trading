# Agent Note: 港股基本面「每股股息 / ROE / 营业总收入 / 净利润」恒显示 `--`（上游字段名写错）

Status: implemented

## Problem

GUI Fundamentals 页（港股）的指标表里 `Dividend / share (HKD)` 每期都是 `--`，同一组里 `Return on equity (ROE)`、`Total revenue`、`Net profit` 也一样；实测 00939.HK / 00941.HK / 00700.HK 均如此。

`packages/kit-hk/src/fundamentals.ts` 的 `fetchHkFinancialMatrix` 从东方财富 `RPT_HKF10_FN_MAININDICATOR` 取数，但映射用的字段名在该报表里并不存在，`typeof rawVal === 'number'` 永远为假 → `value: undefined`，前端按 `--` 渲染：

| 行 | 原字段（不存在） | 上游真实字段 |
| --- | --- | --- |
| `dividend_ps` | `DPS` | `DPS_HKD`（每股派息，港元，滚动口径） |
| `roe` | `ROE` | `ROE_AVG`（报告期平均口径；另有 `ROE_YEARLY` 年化） |
| `revenue` / `revenue_yoy` | `TOTAL_OPERATE_INCOME(_YOY)` | `OPERATE_INCOME` / `OPERATE_INCOME_YOY` |
| `net_profit` / `net_profit_yoy` | `PARENT_NETPROFIT(_YOY)` | `HOLDER_PROFIT` / `HOLDER_PROFIT_YOY` |
| `bps` / `basic_eps` 的同比 | `BPS_YOY` / `BASIC_EPS_YOY` | 报表无此字段，需自算 |

## Decision

1. 修正上述字段名；`gross_margin` 仍用 `GROSS_PROFIT_RATIO`（银行股本来为 `null`，`--` 是正确表现）。
2. 上游缺 `*_YOY` 的同比改由本函数自算：按 `REPORT_DATE` 找「去年同期同报告期」（同月同日、年份 -1）的行，`(本期 - 同期) / |同期| * 100`；上游给了 `*_YOY` 的仍优先用上游值。`bps` / `basic_eps` 启用自算，`revenue` / `net_profit` 以上游值为准、缺失时回落自算。
3. `dividend_ps` 不加同比：`DPS_HKD` 在上游是滚动每股派息，各期相同，自算同比会恒为 0%，具有误导性。报告期列表只有 8 期，最早的 2024/FY 一期没有可比的 2023 数据，同比留空。
4. 新增 `packages/kit-hk/test/fundamentals.test.ts` 的字段映射回归测试（DPS_HKD / ROE_AVG / OPERATE_INCOME / HOLDER_PROFIT / 自算同比）。

## 后续：每股股息改为逐期宣派口径（2026-12-27 同日晚些）

修好字段名后 GUI 每期都显示同一个数（如 939 各期恒为 0.47、941 恒为 5.42），用户质疑。原因是 `DPS_HKD` 本身是**滚动 12 个月快照**（`DPS_HKD = 最近一期中期 + 最近一期年度`，实测 939：0.23575777 + 0.23425612 = 0.47001389），上游每一期都返回同一个当前值，不能当成分报告期派息。

正确来源：东方财富港股分红派息报表 `RPT_HKF10_MAIN_DIVBASIC`（从 HK F10 前端包 `pages/static/script/home/index/index.js` 里查到的报表名），过滤 `(SECUCODE="00939.HK")`，无排序列（`REPORT_DATE` 不存在），返回 `YEAR`（财年）、`REPORT_TYPE`（年度分配 / 中期分配 / 一季度…四季度分配 / 特别分配）、`PLAN_EXPLAIN`（派息说明）、`NOTICE_DATE`、`EX_DIVIDEND_DATE`、`DIVIDEND_DATE`。`PLAN_EXPLAIN` 有三种写法，按优先顺序解析港元金额：`每股派港币X元`/`每股派港元X元` → `相当于港币X元`（可带「(计算值)」尾巴）。

判定与实现：
1. 新增 `fetchHkDividendRecords` / `parseHkDividendCashHkd`，`fetchHkFinancialMatrix` 接受预取的派息事件并新增 `dividend_ps` 行：一季度分配 → Q1 列；中期分配/二季度分配 → H1 列；三季度分配 → Q3 列；四季度分配 → 只计入 FY；**FY 列 = 该财年全部现金派息之和（含中期）**；特别分配（实物股息/特殊股息）不计入该行但仍进派息历史；同比用派息事件本身的上一财年同槽位数据（可超出 8 期窗口）。
2. 顺带修正报告期标签：原来只按 `REPORT_DATE` 月份映射（阿里 FY 截至 3-31，`2026年年报` 被误标成 `2026/Q1`），改用 `REPORT_TYPE` / `DATE_TYPE_CODE`（001 年报→FY，002 中报→H1，003 一季报→Q1，004 三季报→Q3）并取 REPORT_TYPE 里的财年，缺字段时才回落到日期月份。
3. `fetchHkFundamentalsPackage` 顺带把派息事件映射成 `dividends: DividendItem[]`（剔除「未派发或宣派股息」占位行），港股「Dividend history」页不再空白；上游无「股权登记日」，`recordDate` 留空显示 `--`。
4. 测试补充：逐期派息计算（939 案例）、三种 `PLAN_EXPLAIN` 写法解析、FY 汇总与特别分配剔除、2024/FY 同比取至 2023 年派息事件。

验证（2026-12-27，真实接口）：939 `FY24 0.4349 / H1-25 0.2047 / FY25 0.4389 / H1-26 0.2358`，Q1/Q3 为 `--`（无派息）；941 `FY24 5.09 / FY25 5.27 / H1-26 2.9003`；700 仅 `FY24 4.5 / FY25 5.3`；00005 汇丰按季度分派（Q1 0.784、Q3 0.778、FY25 合计 5.862）；09988 阿里 2026/FY 1.0275（财年标签已修正）；03690 美团全 `--`（确实从未派息）。

## 使用提示

trading-web profile **不是**直接从仓库加载，而是从 `~/.dsh-trading/local-pkgs/*.tgz`（`reload-fork.sh` 打包并 `pnpm install` 进 `~/.dsh-trading/profiles/trading-web/node_modules`）加载 `@dshtrading/*`。只构建 `packages/kit-hk/lib` 再重启服务，仍会跑旧 tarball 里的代码（实测 2026-12-27：旧包 `dividend_ps -> "DPS"`，重启后 GUI 仍为 `--`）。

正确上线流程：
1. `cd ~/Documents/dsh-trading && ./reload-fork.sh`（build + pack 全部 59 个包到 `local-pkgs`，按带时间戳的新 tag 命名，重写 profile 的 `package.json`/`pnpm-workspace.yaml` 并 `pnpm install`）；
2. 从宿主 :3080、Terminal 或 `:8888` 会话之外执行 `~/.dsh/restart-dsh-trading.sh` 重启 trading-web（在 `:8888` 会话内部脚本会拒绝重启，避免自杀），再硬刷新浏览器。
