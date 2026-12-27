# Agent Note: 腾讯 K 线由减法前复权（qfq）转为等比（乘法）前复权

Status: implemented

## Problem

腾讯公共端点 `/appstock/app/{fqkline,hkfqkline}/get?param=...,qfq` 对个股返回的是**减法前复权**（`P_qfq = P_raw / split - cumDiv`）：
- 累计分红或实物分派超过历史拆股后股价时，旧 K 线直接变为**负价**（实测 2026-12-27：`00700.HK` 腾讯控股 2011-12 收 `-24.22`，月 K 共 109 根负价；`01288.HK` 农行 2012 收 `-0.456`，26 根负价；`600519.SH` 茅台 184 根负价）；
- 即使尚未变负（如 `01288.HK` 2022-10 原价 `2.24`、减法 `qfq` `1.049`），历史基数被大幅压低导致 4 年百分比涨幅失真为 `+569%`（真实含息回报约 `+267%–315%`），图表左轴百分比与回测指标一并失真。

## Decision

在 `packages/connector-tencent/src/rest.ts` 内新增纯函数 `convertAdditiveQfqToProportional(qfqBars, rawBars)`，并在 `TencentRestClient.getKlines` 返回了 `qfq*` 键且 `klines.length >= 2` 时，于同一命中主机补拉未复权 `/appstock/app/kline/kline?param=<wire>,<tf>,,,<count>` 实时转换为**等比（乘法）前复权**：

1. **快速直通**：若全段 `qfq > 0` 且有复权差异的 K 线已满足等比关系（如港股 ETF `02800.HK` 上游本身返回乘法前复权，或窗口内无除息事件），原样保留 `qfq`，零二次误差。
2. **分段常值拆股平台**：在单根 OHLC 上以最小二乘斜率识别无根内除息的干净 K 线，自新向旧按相邻干净 K 线共振确认拆股/送股/配股因子 `S[i]`（过滤月/周 K 根内除息导致的假拆股跳变）。
3. **等比除息递推**：按 `D[i] = raw.close / S[i] - qfq.close` 提取逐期分红 `d = D[i] - D[i+1]`，自新向旧递推等比乘子 `M[i] = M[i+1] * (p_sa - d) / p_sa`（锚定最新一根 `S=1, M=1`）；根内除息 K 线逐点归属除息前后区间并保证 `0 < low <= open,close <= high`。
4. **降级与零额外开销**：无 `qfq*` 键（如 `03690.HK`、`HSI`）或 `klines.length < 2` 不发第二次请求；`kline/kline` 补拉失败或不可对齐时静默回落原 `qfq`，不改变既有主机回退与 fail-closed 错误语义。
