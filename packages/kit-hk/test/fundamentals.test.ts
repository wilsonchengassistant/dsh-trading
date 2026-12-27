import { describe, expect, it, vi } from 'vitest'
import {
  fetchHkFundamentals,
  fetchHkFinancialMatrix,
  renderHkFundamentals,
  normalizeHkSymbol,
} from '../src/fundamentals.ts'
import { createGetFundamentalsTool } from '../src/index.ts'

describe('hk_get_fundamentals', () => {
  it('normalizes HK stock codes correctly', () => {
    expect(normalizeHkSymbol('700')).toEqual({ code5: '00700', canonical: '00700.HK' })
    expect(normalizeHkSymbol('00700')).toEqual({ code5: '00700', canonical: '00700.HK' })
    expect(normalizeHkSymbol('00700.HK')).toEqual({ code5: '00700', canonical: '00700.HK' })
    expect(normalizeHkSymbol('9988')).toEqual({ code5: '09988', canonical: '09988.HK' })
  })

  it('fetches and parses HK stock fundamentals from Tencent quote mock data', async () => {
    // 腾讯接口真实返回 GBK 编码数据（"腾讯控股" GBK bytes: 0xcc, 0xda, 0xd1, 0xb6, 0xbf, 0xd8, 0xb9, 0xc9）
    const gbkName = new Uint8Array([0xcc, 0xda, 0xd1, 0xb6, 0xbf, 0xd8, 0xb9, 0xc9])
    const prefix = new TextEncoder().encode('v_r_hk00700="100~')
    const suffix = new TextEncoder().encode('~00700~455.200~447.800~444.000~27742475.0~0~0~455.200~0~0~0~0~0~0~0~0~0~455.200~0~0~0~0~0~0~0~0~0~27742475.0~2026/08/28 16:08:37~7.400~1.65~462.200~443.400~455.200~27742475.0~12655334445.330~0~16.65~~0~0~4.20~41437.5241~41437.5241~TENCENT~1.17~677.700~411.000~1.53~0.44~0~0~0~0~0~15.28~3.18~0.30~100~-23.33~-0.39~GP~20.41~11.00~3.45~-4.21~-2.40~9103146761.00~9103146761.00~15.77~5.309~456.172~-25.58~HKD~1~50";')
    const encoded = new Uint8Array(prefix.length + gbkName.length + suffix.length)
    encoded.set(prefix, 0)
    encoded.set(gbkName, prefix.length)
    encoded.set(suffix, prefix.length + gbkName.length)

    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => encoded.buffer,
    }) as unknown as Response)

    const result = await fetchHkFundamentals({ symbol: '00700.HK', fetch: mockFetch as unknown as typeof globalThis.fetch })
    expect(result.data).toBeDefined()
    expect(result.data?.symbol).toBe('00700.HK')
    expect(result.data?.name).toBe('腾讯控股')
    expect(result.nameEn).toBe('TENCENT')
    expect(result.data?.marketCap).toBe(4143752410000)
    expect(result.data?.peTtm).toBe(15.28)
    expect(result.data?.peDynamic).toBe(16.65)
    expect(result.data?.pb).toBe(3.18)
    expect(result.data?.dividendYield).toBeCloseTo(0.0117)
    expect(result.data?.turnoverRate).toBe(0.30)
    expect(result.amplitudePercent).toBe(4.20)
    expect(result.data?.fiftyTwoWeekHigh).toBe(677.7)
    expect(result.data?.fiftyTwoWeekLow).toBe(411.0)

    const rendered = renderHkFundamentals(result, '00700.HK')
    expect(rendered).toContain('hk_get_fundamentals 00700.HK (腾讯控股) [TENCENT]:')
    expect(rendered).toContain('总市值: 41437.52 亿港元 (HKD)')
    expect(rendered).toContain('滚动市盈率 (PE TTM): 15.28')
    expect(rendered).toContain('市净率 (PB): 3.18')
    expect(rendered).toContain('股息率 (Dividend Yield): 1.17%')
    expect(rendered).toContain('换手率: 0.30%')
    expect(rendered).toContain('52 周最高/最低: HK$411.000 ~ HK$677.700')
  })

  it('handles errors gracefully in execute', async () => {
    const mockFetch = vi.fn(async () => ({ ok: false, status: 500 } as unknown as Response))
    const tool = createGetFundamentalsTool({ fetch: mockFetch as unknown as typeof globalThis.fetch })
    const output = await tool.execute({ symbol: '700' })
    expect(output).toContain('hk_get_fundamentals 700: no fundamental data available')
  })

  it('maps HK main-indicator rows onto the upstream field names (ROE_AVG / OPERATE_INCOME / HOLDER_PROFIT)', async () => {
    // 上游 RPT_HKF10_FN_MAININDICATOR 真实字段名：不存在 DPS / ROE / TOTAL_OPERATE_INCOME / PARENT_NETPROFIT
    const eastmoneyRows = [
      {
        REPORT_DATE: '2026-09-30 00:00:00', BPS: 14.05, BASIC_EPS: 1.03, DPS_HKD: 0.47001389,
        GROSS_PROFIT_RATIO: null, NET_PROFIT_RATIO: 44.2, ROE_AVG: 7.2078, ROE_YEARLY: 9.61, ROA: 0.5812,
        OPERATE_INCOME: 623_558_000_000, OPERATE_INCOME_YOY: 11.2937,
        HOLDER_PROFIT: 274_226_000_000, HOLDER_PROFIT_YOY: 6.5534,
      },
      {
        REPORT_DATE: '2025-09-30 00:00:00', BPS: 13.75, BASIC_EPS: 0.95, DPS_HKD: 0.47001389,
        GROSS_PROFIT_RATIO: null, NET_PROFIT_RATIO: 46.1279, ROE_AVG: 7.4, ROE_YEARLY: 9.6, ROA: 0.5989,
        OPERATE_INCOME: 560_281_000_000, OPERATE_INCOME_YOY: null,
        HOLDER_PROFIT: 257_360_000_000, HOLDER_PROFIT_YOY: null,
      },
    ]
    // DPS_HKD 是滚动 TTM 快照（每期同一值），不能用，改为按 RPT_HKF10_MAIN_DIVBASIC 派息事件逐期计算；这里给空派息表。
    const dividendRows: Array<Record<string, unknown>> = []
    const mockFetch = vi.fn(async (input: unknown) => {
      const url = String(input)
      const data = url.includes('RPT_HKF10_MAIN_DIVBASIC') ? dividendRows : eastmoneyRows
      return { ok: true, status: 200, json: async () => ({ result: { data } }) } as unknown as Response
    })

    const matrix = await fetchHkFinancialMatrix('00939.HK', mockFetch as unknown as typeof globalThis.fetch)
    expect(matrix).toBeDefined()
    expect(matrix?.currency).toBe('HKD')
    expect(matrix?.periods).toEqual(['2025/Q3', '2026/Q3'])

    const rowOf = (id: string) => matrix?.groups.flatMap(g => g.rows).find(r => r.id === id)
    // 派息事件为空时，每股股息应为空值（不再回落到滚动 TTM 的 DPS_HKD，避免各期同一个数）
    expect(rowOf('dividend_ps')?.values['2026/Q3']?.value).toBeUndefined()
    expect(rowOf('dividend_ps')?.unit).toBe('HKD')
    expect(rowOf('roe')?.values['2026/Q3']?.value).toBeCloseTo(7.2078)
    expect(rowOf('revenue')?.values['2026/Q3']?.value).toBe(623_558_000_000)
    expect(rowOf('revenue')?.values['2026/Q3']?.changePercent).toBeCloseTo(11.2937)
    expect(rowOf('net_profit')?.values['2026/Q3']?.value).toBe(274_226_000_000)
    expect(rowOf('net_profit')?.values['2026/Q3']?.changePercent).toBeCloseTo(6.5534)
    // 银行没有毛利口径 -> 保留空值（界面显示 --）
    expect(rowOf('gross_margin')?.values['2026/Q3']?.value).toBeUndefined()
    // 上游没有 BPS_YOY / BASIC_EPS_YOY -> 用去年同期自算同比
    expect(rowOf('bps')?.values['2026/Q3']?.changePercent).toBeCloseTo(((14.05 - 13.75) / 13.75) * 100, 5)
    expect(rowOf('basic_eps')?.values['2026/Q3']?.changePercent).toBeCloseTo(((1.03 - 0.95) / 0.95) * 100, 5)
    expect(rowOf('bps')?.values['2025/Q3']?.changePercent).toBeUndefined()
  })

  it('computes per-period dividend/share from declared dividend events (no rolling TTM snapshot)', async () => {
    const mainRows = [
      { REPORT_DATE: '2026-09-30 00:00:00', REPORT_TYPE: '2026年三季报', BPS: 14.05 },
      { REPORT_DATE: '2026-06-30 00:00:00', REPORT_TYPE: '2026年中报', BPS: 13.68 },
      { REPORT_DATE: '2025-12-31 00:00:00', REPORT_TYPE: '2025年年报', BPS: 13.24 },
      { REPORT_DATE: '2025-06-30 00:00:00', REPORT_TYPE: '2025年中报', BPS: 12.86 },
      { REPORT_DATE: '2024-12-31 00:00:00', REPORT_TYPE: '2024年年报', BPS: 12.09 },
      { REPORT_DATE: '2024-06-30 00:00:00', REPORT_TYPE: '2024年中报', BPS: 11.8 },
    ]
    const dividendRows = [
      { YEAR: '2026', REPORT_TYPE: '中期分配', PLAN_EXPLAIN: '每股派人民币0.201元(相当于港币0.23575777元)', EX_DIVIDEND_DATE: '2026/12/03', NOTICE_DATE: '2026-08-28 00:00:00' },
      { YEAR: '2025', REPORT_TYPE: '年度分配', PLAN_EXPLAIN: '每股派人民币0.2029元(相当于港币0.23425612元)', EX_DIVIDEND_DATE: '2026/07/02', NOTICE_DATE: '2026-03-27 00:00:00' },
      { YEAR: '2025', REPORT_TYPE: '中期分配', PLAN_EXPLAIN: '每股派人民币0.1858元(相当于港币0.204656204元)', EX_DIVIDEND_DATE: '2025/12/03', NOTICE_DATE: '2025-08-29 00:00:00' },
      { YEAR: '2024', REPORT_TYPE: '年度分配', PLAN_EXPLAIN: '每股派人民币0.206元(相当于港币0.22177484元)', EX_DIVIDEND_DATE: '2025/04/30', NOTICE_DATE: '2025-03-28 00:00:00' },
      { YEAR: '2024', REPORT_TYPE: '中期分配', PLAN_EXPLAIN: '每股派人民币0.197元(相当于港币0.21313104元)', EX_DIVIDEND_DATE: '2025/01/02', NOTICE_DATE: '2024-08-30 00:00:00' },
      { YEAR: '2023', REPORT_TYPE: '年度分配', PLAN_EXPLAIN: '每股派人民币0.4元(相当于港币0.43839268元)', EX_DIVIDEND_DATE: '2024/07/04', NOTICE_DATE: '2024-03-28 00:00:00' },
      { YEAR: '2025', REPORT_TYPE: '特别分配', PLAN_EXPLAIN: '每股派港币9.99元', EX_DIVIDEND_DATE: '2025/07/07', NOTICE_DATE: '2025-06-01 00:00:00' },
    ]
    const mockFetch = vi.fn(async (input: unknown) => {
      const data = String(input).includes('RPT_HKF10_MAIN_DIVBASIC') ? dividendRows : mainRows
      return { ok: true, status: 200, json: async () => ({ result: { data } }) } as unknown as Response
    })

    const matrix = await fetchHkFinancialMatrix('00939.HK', mockFetch as unknown as typeof globalThis.fetch)
    const dividend = matrix?.groups.flatMap(g => g.rows).find(r => r.id === 'dividend_ps')
    // 2026/Q3 无派息 → 空（不再是每期同一个 TTM 数）
    expect(dividend?.values['2026/Q3']?.value).toBeUndefined()
    // 2026/H1 = 2026 中期分配港币等值
    expect(dividend?.values['2026/H1']?.value).toBeCloseTo(0.23575777)
    // 2025/FY = 该财年全部现金派息（2025 中期 + 2025 年度末期），不含特别分配
    expect(dividend?.values['2025/FY']?.value).toBeCloseTo(0.204656204 + 0.23425612)
    // 2025/H1 = 2025 中期分配；同比对应 2024 中期分配
    expect(dividend?.values['2025/H1']?.value).toBeCloseTo(0.204656204)
    expect(dividend?.values['2025/H1']?.changePercent).toBeCloseTo(((0.204656204 - 0.21313104) / 0.21313104) * 100, 5)
    // 2024/FY = 2024 中期 + 2024 年度末期；同比用 2023 年度分配（来自分红事件，不依赖矩阵窗口）
    expect(dividend?.values['2024/FY']?.value).toBeCloseTo(0.21313104 + 0.22177484)
    expect(dividend?.values['2024/FY']?.changePercent).toBeCloseTo(((0.21313104 + 0.22177484 - 0.43839268) / 0.43839268) * 100, 5)
  })

  it('parses HKD cash per share from all upstream plan text formats', async () => {
    const { parseHkDividendCashHkd } = await import('../src/fundamentals.ts')
    expect(parseHkDividendCashHkd('每股派港币5.3元')).toBeCloseTo(5.3)
    expect(parseHkDividendCashHkd('每股派人民币0.201元(相当于港币0.23575777元)')).toBeCloseTo(0.23575777)
    expect(parseHkDividendCashHkd('每股派美元0.1元,每股派港元0.783194元')).toBeCloseTo(0.783194)
    expect(parseHkDividendCashHkd('每股派美元0.13125元(相当于港币1.027545元(计算值))')).toBeCloseTo(1.027545)
    expect(parseHkDividendCashHkd('未派发或宣派股息')).toBeUndefined()
  })
})
