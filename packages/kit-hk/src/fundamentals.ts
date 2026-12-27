/**
 * hk_get_fundamentals 取数与解析层（WS4 港股财务与估值基本面数据面）。
 * @module @dshtrading/kit-hk/fundamentals
 */
import type {
  DividendItem,
  FinancialCell,
  FinancialIndicatorRow,
  FinancialReportMatrix,
  FundamentalsPackage,
  StockFundamentals,
} from '@dshtrading/api'
import { toFiniteNumber } from '@dshtrading/api/connector-kit'

export interface HkFundamentalsOptions {
  symbol: string
  fetch?: typeof globalThis.fetch
}

export interface HkFundamentalsResult {
  data?: StockFundamentals
  amplitudePercent?: number
  turnoverValueHkd?: number
  nameEn?: string
  unavailable?: string[]
}

const TENCENT_HK_QUOTE_BASE = 'https://qt.gtimg.cn/q=r_hk'
const UPSTREAM_TIMEOUT_MS = 10_000

async function fetchJsonUpstream<T>(url: string, fetchImpl: typeof globalThis.fetch): Promise<T | undefined> {
  const res = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
  return res.ok ? ((await res.json()) as T) : undefined
}

export function normalizeHkSymbol(input: string): { code5: string; canonical: string } {
  const raw = input.trim().toLowerCase().replace(/\.hk$/, '')
  if (!/^\d{1,5}$/.test(raw)) {
    throw new Error(`hk_get_fundamentals: invalid HK stock symbol ${JSON.stringify(input)} — expected e.g. 00700, 700, 00700.HK`)
  }
  const code5 = raw.padStart(5, '0')
  return { code5, canonical: `${code5}.HK` }
}

export async function fetchHkFundamentals(options: HkFundamentalsOptions): Promise<HkFundamentalsResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const { code5, canonical } = normalizeHkSymbol(options.symbol)
  const unavailable: string[] = []
  try {
    const res = await fetchImpl(`${TENCENT_HK_QUOTE_BASE}${code5}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = new TextDecoder('gbk').decode(await res.arrayBuffer())
    const match = /="([^"]+)"/.exec(text)
    if (!match?.[1]) throw new Error(`no quote data returned for r_hk${code5}`)
    const fields = match[1].split('~')
    if (fields.length < 45) throw new Error(`incomplete quote data received for r_hk${code5} (fields: ${fields.length})`)

    const peDynamic = toFiniteNumber(fields[39])
    const totalMarketCapYi = toFiniteNumber(fields[44])
    const floatMarketCapYi = toFiniteNumber(fields[45])
    const dividendYield = toFiniteNumber(fields[47])
    return {
      data: {
        symbol: canonical,
        name: fields[1],
        marketCap: totalMarketCapYi ? totalMarketCapYi * 100_000_000 : undefined,
        floatMarketCap: floatMarketCapYi ? floatMarketCapYi * 100_000_000 : undefined,
        peTtm: toFiniteNumber(fields[57]) ?? peDynamic,
        peDynamic,
        pb: toFiniteNumber(fields[58]),
        dividendYield: dividendYield ? dividendYield / 100 : undefined,
        turnoverRate: toFiniteNumber(fields[59]),
        fiftyTwoWeekHigh: toFiniteNumber(fields[48]),
        fiftyTwoWeekLow: toFiniteNumber(fields[49]),
        timestamp: Date.now(),
      },
      amplitudePercent: toFiniteNumber(fields[43]),
      turnoverValueHkd: toFiniteNumber(fields[37]),
      nameEn: fields[46],
      unavailable,
    }
  } catch (err) {
    unavailable.push(`tencent-hk-quote: ${err instanceof Error ? err.message : String(err)}`)
    return { unavailable }
  }
}

export function formatHkReportPeriod(dateStr: string): string {
  if (!dateStr) return ''
  const m = /(\d{4})[-/](\d{2})[-/](\d{2})/.exec(dateStr)
  if (!m) return dateStr.slice(0, 7)
  const [, y, mo] = m
  return mo === '03' || mo === '3' ? `${y}/Q1` : mo === '06' || mo === '6' ? `${y}/H1` : mo === '09' || mo === '9' ? `${y}/Q3` : mo === '12' ? `${y}/FY` : `${y}/${mo}`
}

/** 东方财富港股分红派息（RPT_HKF10_MAIN_DIVBASIC）的一条记录。 */
export interface HkDividendRecord {
  /** 财年（派息归属的会计年度，如 "2026"） */
  readonly year: string
  /** 分配类型：年度分配 / 中期分配 / 一季度分配 / 二季度分配 / 三季度分配 / 四季度分配 / 特别分配 */
  readonly reportType: string
  readonly planText: string
  /** 每股派息（港元）；派人民币/美元时取上游给出的「相当于港币」等值 */
  readonly cashHkd?: number
  readonly noticeDate?: string
  readonly exDividendDate?: string
  readonly dividendDate?: string
}

const HK_DIVIDEND_REPORT = 'RPT_HKF10_MAIN_DIVBASIC'
const HK_DIVIDEND_PAGE_SIZE = 40

function normalizeDateText(raw: unknown): string | undefined {
  const s = String(raw ?? '').trim()
  const m = /^(\d{4})[-/](\d{2})[-/](\d{2})/.exec(s)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined
}

/**
 * 从派息说明文本里取「每股派息（港元）」。
 * 上游多种写法实测：每股派港币5.3元 / 每股派港元0.783194元 / 每股派人民币0.201元(相当于港币0.23575777元) /
 * 每股派美元0.13125元(相当于港币1.027545元(计算值))。
 */
export function parseHkDividendCashHkd(planText: string): number | undefined {
  const patterns = [
    /每股派(?:港币|港元)([0-9]+(?:\.[0-9]+)?)元/,
    /相当于港(?:币|元)([0-9]+(?:\.[0-9]+)?)元/,
  ]
  for (const re of patterns) {
    const m = re.exec(planText)
    const v = m?.[1] !== undefined ? Number(m[1]) : Number.NaN
    if (Number.isFinite(v) && v > 0) return v
  }
  return undefined
}

/** 取港股历史分红派息记录（按除净日/公告日倒序）。失败返回空数组，由调用方降级为 '--'。 */
export async function fetchHkDividendRecords(
  symbol: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<HkDividendRecord[]> {
  try {
    const { code5 } = normalizeHkSymbol(symbol)
    const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=${HK_DIVIDEND_REPORT}&columns=ALL&filter=(SECUCODE%3D%22${code5}.HK%22)&pageNumber=1&pageSize=${HK_DIVIDEND_PAGE_SIZE}`
    const rawRows = (await fetchJsonUpstream<{ result?: { data?: Array<Record<string, unknown>> } }>(url, fetchImpl))?.result?.data
    if (!Array.isArray(rawRows)) return []
    return rawRows
      .map((r): HkDividendRecord => {
        const planText = String(r.PLAN_EXPLAIN ?? '').trim()
        const cashHkd = planText.includes('未派发或宣派股息') ? undefined : parseHkDividendCashHkd(planText)
        const noticeDate = normalizeDateText(r.NOTICE_DATE)
        const exDividendDate = normalizeDateText(r.EX_DIVIDEND_DATE)
        const dividendDate = normalizeDateText(r.DIVIDEND_DATE)
        return {
          year: String(r.YEAR ?? '').trim(),
          reportType: String(r.REPORT_TYPE ?? '').trim(),
          planText,
          ...(cashHkd !== undefined ? { cashHkd } : {}),
          ...(noticeDate !== undefined ? { noticeDate } : {}),
          ...(exDividendDate !== undefined ? { exDividendDate } : {}),
          ...(dividendDate !== undefined ? { dividendDate } : {}),
        }
      })
      .filter(r => /^\d{4}$/.test(r.year))
      .sort((a, b) => (b.exDividendDate ?? b.noticeDate ?? '').localeCompare(a.exDividendDate ?? a.noticeDate ?? ''))
  } catch {
    return []
  }
}

/** 分配类型 → 财报矩阵列（FY 由调用方汇总该财年全部现金派息，其余按类型落列）。 */
function dividendSlotOf(reportType: string): 'FY' | 'H1' | 'Q1' | 'Q3' | undefined {
  if (reportType.includes('年度') || reportType.includes('四季度')) return 'FY'
  if (reportType.includes('中期') || reportType.includes('二季度')) return 'H1'
  if (reportType.includes('一季度')) return 'Q1'
  if (reportType.includes('三季度')) return 'Q3'
  return undefined
}

/**
 * 一期报表的财年 + 报告期槽位（优先用上游 REPORT_TYPE / DATE_TYPE_CODE，兼容非 12 月财年，
 * 如阿里 FY 截至 3-31：REPORT_TYPE="2026年年报" → 2026/FY，而不是按日历月份误标的 2026/Q1）。
 */
function hkReportPeriodOf(row: Record<string, unknown>): { year: string; slot: 'FY' | 'H1' | 'Q1' | 'Q3' } | undefined {
  const reportType = String(row.REPORT_TYPE ?? '')
  const yearMatch = /(\d{4})/.exec(reportType)
  const year = yearMatch?.[1] ?? String(row.REPORT_DATE ?? '').slice(0, 4)
  if (!/^\d{4}$/.test(year)) return undefined
  const dateType = String(row.DATE_TYPE_CODE ?? '')
  if (dateType === '001' || reportType.includes('年报')) return { year, slot: 'FY' }
  if (dateType === '002' || reportType.includes('中报')) return { year, slot: 'H1' }
  if (dateType === '003' || reportType.includes('一季报')) return { year, slot: 'Q1' }
  if (dateType === '004' || reportType.includes('三季报')) return { year, slot: 'Q3' }
  // 缺 REPORT_TYPE 时回落到报告日期月份
  const period = formatHkReportPeriod(String(row.REPORT_DATE ?? ''))
  const slot = period.split('/')[1]
  return slot === 'FY' || slot === 'H1' || slot === 'Q1' || slot === 'Q3' ? { year, slot } : undefined
}

function formatHkReportPeriodOfRow(row: Record<string, unknown>): string {
  const period = hkReportPeriodOf(row)
  return period !== undefined ? `${period.year}/${period.slot}` : formatHkReportPeriod(String(row.REPORT_DATE ?? ''))
}

export async function fetchHkFinancialMatrix(
  symbol: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  dividendRecords?: HkDividendRecord[],
): Promise<FinancialReportMatrix | undefined> {
  try {
    const { code5 } = normalizeHkSymbol(symbol)
    const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_HKF10_FN_MAININDICATOR&columns=ALL&filter=(SECUCODE%3D%22${code5}.HK%22)&pageNumber=1&pageSize=8&sortTypes=-1&sortColumns=REPORT_DATE`
    const rawRows = (await fetchJsonUpstream<{ result?: { data?: Array<Record<string, unknown>> } }>(url, fetchImpl))?.result?.data
    if (!Array.isArray(rawRows) || rawRows.length === 0) return undefined

    const list = [...rawRows].reverse()
    const periods = list.map(r => formatHkReportPeriodOfRow(r))
    const latestPeriod = periods[periods.length - 1] ?? ''
    // 每股股息按「已宣派的现金派息」逐期计算：MAININDICATOR 的 DPS_HKD 是滚动 12 个月快照（每期同一个数），
    // 不能当成分报告期派息，所以改用 RPT_HKF10_MAIN_DIVBASIC 的实际派息事件：
    // 中期/二季度 → H1 列；一季度 → Q1；三季度 → Q3；年报/年度分配列 → FY 列汇总该财年全部现金派息（含中期）。
    // 特别分配（实物/特殊股息）不计入该行，但仍出现在分红派息历史里。
    const dividendEvents = (dividendRecords ?? await fetchHkDividendRecords(symbol, fetchImpl))
      .filter(r => r.cashHkd !== undefined && !r.reportType.includes('特别'))
    const dividendTotalOf = (year: string, slot: 'FY' | 'H1' | 'Q1' | 'Q3'): number | undefined => {
      const matched = dividendEvents.filter(r => r.year === year && (slot === 'FY' || dividendSlotOf(r.reportType) === slot))
      const total = matched.reduce((sum, r) => sum + (r.cashHkd ?? 0), 0)
      return total > 0 ? total : undefined
    }
    // RPT_HKF10_FN_MAININDICATOR 没有 BPS_YOY / BASIC_EPS_YOY 字段，用「去年同期同报告期」自行做同比；
    // reportDate 形如 "2026-09-30 00:00:00"，取前 10 位做日期键。
    const dates = list.map(r => String(r.REPORT_DATE ?? '').slice(0, 10))
    const indexByDate = new Map<string, number>()
    dates.forEach((d, idx) => { if (d.length === 10) indexByDate.set(d, idx) })
    const numAt = (idx: number, key: string): number | undefined => {
      const raw = list[idx]?.[key]
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
    }
    const yoyFromPriorYear = (idx: number, valKey: string, value: number | undefined): number | undefined => {
      if (value === undefined) return undefined
      const d = dates[idx]
      if (d === undefined || d.length !== 10) return undefined
      const prevIdx = indexByDate.get(`${Number(d.slice(0, 4)) - 1}${d.slice(4)}`)
      if (prevIdx === undefined || prevIdx >= idx) return undefined
      const prev = numAt(prevIdx, valKey)
      return prev !== undefined && prev !== 0 ? ((value - prev) / Math.abs(prev)) * 100 : undefined
    }
    const makeRow = (
      id: string,
      name: string,
      valKey: string,
      unit?: string,
      yoy?: { key?: string; compute?: boolean },
    ): FinancialIndicatorRow => {
      const values: Record<string, FinancialCell> = {}
      list.forEach((_r, idx) => {
        const value = numAt(idx, valKey)
        let changePercent = yoy?.key !== undefined ? numAt(idx, yoy.key) : undefined
        if (changePercent === undefined && yoy?.compute === true) changePercent = yoyFromPriorYear(idx, valKey, value)
        values[periods[idx]!] = changePercent === undefined ? { value } : { value, changePercent }
      })
      return { id, name, unit, values }
    }
    const dividendRow: FinancialIndicatorRow = (() => {
      const values: Record<string, FinancialCell> = {}
      list.forEach((r, idx) => {
        const period = hkReportPeriodOf(r)
        const value = period !== undefined ? dividendTotalOf(period.year, period.slot) : undefined
        if (value === undefined || period === undefined) {
          values[periods[idx]!] = {}
          return
        }
        const prev = dividendTotalOf(String(Number(period.year) - 1), period.slot)
        values[periods[idx]!] = prev !== undefined && prev !== 0
          ? { value, changePercent: ((value - prev) / Math.abs(prev)) * 100 }
          : { value }
      })
      return { id: 'dividend_ps', name: '每股股息', unit: 'HKD', values }
    })()
    return {
      currency: 'HKD',
      latestReportTitle: latestPeriod ? `${latestPeriod.replace('/', '财年')} 财报` : undefined,
      periods,
      groups: [
        // 上游字段名（RPT_HKF10_FN_MAININDICATOR）：DPS_HKD（每股派息，港元，滚动口径）、ROE_AVG（报告期平均口径）、
        // ROE_YEARLY（年化）、OPERATE_INCOME(_YOY)、HOLDER_PROFIT(_YOY)。此前的 DPS/ROE/TOTAL_OPERATE_INCOME/PARENT_NETPROFIT 均不存在，
        // 导致对应行恒为 '--'。
        { id: 'per_share', title: '每股指标', rows: [makeRow('bps', '每股净资产', 'BPS', 'HKD', { compute: true }), makeRow('basic_eps', '基本每股收益', 'BASIC_EPS', 'HKD', { compute: true }), dividendRow] },
        { id: 'profitability', title: '盈利能力', rows: [makeRow('gross_margin', '销售毛利率', 'GROSS_PROFIT_RATIO', '%'), makeRow('net_margin', '销售净利率', 'NET_PROFIT_RATIO', '%'), makeRow('roe', '净资产收益率 (ROE)', 'ROE_AVG', '%'), makeRow('roa', '总资产收益率 (ROA)', 'ROA', '%')] },
        { id: 'growth', title: '收益与成长', rows: [makeRow('revenue', '营业总收入', 'OPERATE_INCOME', 'HKD', { key: 'OPERATE_INCOME_YOY', compute: true }), makeRow('net_profit', '股东应占溢利/净利润', 'HOLDER_PROFIT', 'HKD', { key: 'HOLDER_PROFIT_YOY', compute: true })] },
      ],
    }
  } catch {
    return undefined
  }
}

function toHkDividendItems(records: HkDividendRecord[]): DividendItem[] {
  return records
    .filter(r => !r.planText.includes('未派发或宣派股息'))
    .map(r => ({
      planYear: `${r.year} ${r.reportType}`.trim(),
      dividendPlan: r.planText || r.reportType,
      ...(r.cashHkd !== undefined ? { cashDividend: r.cashHkd } : {}),
      ...(r.exDividendDate !== undefined ? { exDividendDate: r.exDividendDate } : {}),
      ...(r.dividendDate !== undefined ? { dividendDate: r.dividendDate } : {}),
    }))
}

export async function fetchHkFundamentalsPackage(
  symbol: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<FundamentalsPackage> {
  const { canonical } = normalizeHkSymbol(symbol)
  const [quoteRes, dividendRecords] = await Promise.all([
    fetchHkFundamentals({ symbol, fetch: fetchImpl }),
    fetchHkDividendRecords(symbol, fetchImpl),
  ])
  const matrix = await fetchHkFinancialMatrix(symbol, fetchImpl, dividendRecords)
  const dividends = toHkDividendItems(dividendRecords)
  const stock = quoteRes.data ? { ...quoteRes.data, amplitudePercent: quoteRes.amplitudePercent } : undefined
  return {
    market: 'hk',
    symbol: canonical,
    stock,
    matrix,
    ...(dividends.length > 0 ? { dividends } : {}),
    profile: stock ? {
      symbol: canonical,
      name: stock.name ?? quoteRes.nameEn,
      description: `${stock.name ?? canonical}（港股上市公司），包含港股每股指标、盈利能力、历史多期财报与分红派息记录。`,
    } : undefined,
  }
}

export function renderHkFundamentals(result: HkFundamentalsResult, requestedSymbol: string): string {
  const { data, amplitudePercent, turnoverValueHkd, nameEn, unavailable = [] } = result
  if (!data) {
    return `hk_get_fundamentals ${requestedSymbol}: no fundamental data available.${unavailable.length > 0 ? ` (errors: ${unavailable.join('; ')})` : ''}`
  }
  const lines = [`hk_get_fundamentals ${data.symbol}${data.name ? ` (${data.name})` : ''}${nameEn ? ` [${nameEn}]` : ''}:`]
  if (data.marketCap !== undefined) lines.push(`- 总市值: ${(data.marketCap / 100_000_000).toFixed(2)} 亿港元 (HKD)`)
  if (data.floatMarketCap !== undefined) lines.push(`- 流通市值: ${(data.floatMarketCap / 100_000_000).toFixed(2)} 亿港元 (HKD)`)
  if (data.peTtm !== undefined) lines.push(`- 滚动市盈率 (PE TTM): ${data.peTtm.toFixed(2)}`)
  if (data.peDynamic !== undefined) lines.push(`- 动态市盈率: ${data.peDynamic.toFixed(2)}`)
  if (data.pb !== undefined) lines.push(`- 市净率 (PB): ${data.pb.toFixed(2)}`)
  if (data.dividendYield !== undefined) lines.push(`- 股息率 (Dividend Yield): ${(data.dividendYield * 100).toFixed(2)}%`)
  if (data.turnoverRate !== undefined) lines.push(`- 换手率: ${data.turnoverRate.toFixed(2)}%`)
  if (amplitudePercent !== undefined) lines.push(`- 振幅: ${amplitudePercent.toFixed(2)}%`)
  if (turnoverValueHkd !== undefined) lines.push(`- 今日成交额: ${(turnoverValueHkd / 100_000_000).toFixed(2)} 亿港元`)
  if (data.fiftyTwoWeekLow !== undefined && data.fiftyTwoWeekHigh !== undefined) {
    lines.push(`- 52 周最高/最低: HK$${data.fiftyTwoWeekLow.toFixed(3)} ~ HK$${data.fiftyTwoWeekHigh.toFixed(3)}`)
  }
  if (unavailable.length > 0) lines.push(`  (errors: ${unavailable.join('; ')})`)
  return lines.join('\n')
}
