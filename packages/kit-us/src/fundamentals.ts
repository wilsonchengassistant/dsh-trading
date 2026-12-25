/**
 * us_get_fundamentals 取数与聚合层（WS4 美股财务与估值基本面数据面）。
 *
 * Reads Yahoo Finance's server-rendered quote / analysis / holders pages for
 * embedded quoteSummary modules (no API crumb required), and builds the
 * multi-period quarterly financial matrix and operating-efficiency ratios from
 * official SEC EDGAR XBRL company facts. Each section degrades independently so
 * one missing upstream module never blanks the rest of the package.
 *
 * @module @dshtrading/kit-us/fundamentals
 */
import https from 'node:https'
import zlib from 'node:zlib'
import type {
  CompanyProfile,
  DividendItem,
  FinancialCell,
  FinancialIndicatorRow,
  FinancialReportGroup,
  FinancialReportMatrix,
  ForecastSummary,
  FundamentalsPackage,
  InsiderTradeItem,
  InstitutionalHoldingItem,
  OperatingEfficiency,
  ResearchReportItem,
  ShareholderItem,
  SplitItem,
  StockFundamentals,
} from '@dshtrading/api'

export interface UsFundamentalsOptions {
  symbol: string
  fetch?: typeof globalThis.fetch
}

export interface UsFundamentalsResult {
  data?: StockFundamentals
  beta?: number
  fiftyTwoWeekChangePercent?: number
  avgVolume3Month?: number
  currency?: string
  exchange?: string
  unavailable?: string[]
}

export interface UsMatrixResult {
  matrix?: FinancialReportMatrix
  profile?: CompanyProfile
  efficiency?: OperatingEfficiency
  upstreamNotes?: string[]
}

type YahooModules = Record<string, Record<string, unknown>>

interface SecFactRecord {
  start?: string
  end?: string
  val?: number
  filed?: string
  accn?: string
}

interface SecFactEntry {
  units?: Record<string, SecFactRecord[]>
}

export interface SecCompanyFacts {
  facts?: {
    'us-gaap'?: Record<string, SecFactEntry>
    'ifrs-full'?: Record<string, SecFactEntry>
  }
}

interface CacheEntry<T> { data: T; expiresAt: number }

const YAHOO_QUOTE_URL = 'https://query1.finance.yahoo.com/v7/finance/quote'
const YAHOO_CHART_URL = 'https://query2.finance.yahoo.com/v8/finance/chart'
const YAHOO_FINANCE_BASE = 'https://finance.yahoo.com/quote/'
const YAHOO_UA = 'Mozilla/5.0'
const YAHOO_PAGE_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
const UPSTREAM_TIMEOUT_MS = 10_000
const UPSTREAM_PAGE_TIMEOUT_MS = 20_000
const US_FUNDAMENTALS_TTL_MS = 5 * 60 * 1000
const US_MATRIX_TTL_MS = 24 * 60 * 60 * 1000
const US_PAGE_TTL_MS = 10 * 60 * 1000
const SEC_TTL_MS = 12 * 60 * 60 * 1000
const SEC_UA = 'dsh-trading/0.12.8 fundamentals research (contact: dsh-trading@example.com)'
const DAY_MS = 86_400_000

const US_YAHOO_PAGES = {
  main: '',
  analysis: 'analysis/',
  holders: 'holders/',
} as const
type UsYahooPage = keyof typeof US_YAHOO_PAGES

export function normalizeUsSymbol(input: string): string {
  const sym = input.trim().toUpperCase()
  if (!/^[A-Z0-9.\-^=]{1,12}$/.test(sym)) {
    throw new Error(`us_get_fundamentals: invalid US symbol ${JSON.stringify(input)} — expected e.g. AAPL, BRK.B, ^GSPC`)
  }
  return sym
}

const usFundamentalsCache = new Map<string, CacheEntry<UsFundamentalsResult>>()
const usMatrixCache = new Map<string, CacheEntry<UsMatrixResult>>()
const usYahooPageCache = new Map<string, { expiresAt: number; promise: Promise<YahooModules> }>()
const secTickerCache: { expiresAt: number; promise: Promise<Map<string, number>> | undefined } = {
  expiresAt: 0,
  promise: undefined,
}
const secFactsCache = new Map<string, { expiresAt: number; promise: Promise<SecCompanyFacts> }>()

const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const asRecord = (value: unknown): Record<string, unknown> => (
  value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
)

const num = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (value !== null && typeof value === 'object') {
    const raw = (value as { raw?: unknown }).raw
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
  }
  return undefined
}

const nonEmptyStr = (value: unknown): string | undefined => (
  typeof value === 'string' && value.length > 0 ? value : undefined
)

const isCustomFetch = (fetchImpl: typeof globalThis.fetch): boolean => fetchImpl !== globalThis.fetch

async function fetchYahooJson(url: string, fetchImpl: typeof globalThis.fetch, ua = true): Promise<Response> {
  return fetchImpl(url, {
    headers: ua ? { accept: 'application/json', 'user-agent': YAHOO_UA } : { accept: 'application/json' },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
}

// ---------------------------------------------------------------------------
// Transport: Yahoo Finance HTML pages. Node's global fetch rejects these pages
// with UND_ERR_HEADERS_OVERFLOW (their Set-Cookie headers exceed the default
// 16 KiB), so use node:https with a larger header budget and decompression.
// ---------------------------------------------------------------------------
interface HttpsTextResponse {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

function httpsGetText(
  url: string,
  options: { headers?: Record<string, string>; timeoutMs?: number; redirects?: number } = {},
): Promise<HttpsTextResponse> {
  const { headers = {}, timeoutMs = UPSTREAM_PAGE_TIMEOUT_MS, redirects = 3 } = options
  return new Promise((resolve, reject) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch (err) {
      reject(err)
      return
    }
    if (parsed.protocol !== 'https:') {
      reject(new Error(`Yahoo page refused non-HTTPS redirect: ${parsed.protocol}`))
      return
    }
    const req = https.get(parsed, {
      headers: {
        'user-agent': YAHOO_PAGE_UA,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
        'accept-encoding': 'gzip, deflate, br',
        ...headers,
      },
      maxHeaderSize: 1_048_576,
    }, (res) => {
      const status = res.statusCode ?? 0
      const location = res.headers.location
      if ([301, 302, 303, 307, 308].includes(status) && location && redirects > 0) {
        res.resume()
        const next = new URL(location, parsed).toString()
        resolve(httpsGetText(next, { headers, timeoutMs, redirects: redirects - 1 }))
        return
      }
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        let buf = Buffer.concat(chunks)
        const enc = String(res.headers['content-encoding'] ?? '').toLowerCase()
        try {
          if (enc.includes('gzip')) buf = zlib.gunzipSync(buf)
          else if (enc.includes('br')) buf = zlib.brotliDecompressSync(buf)
          else if (enc.includes('deflate')) buf = zlib.inflateSync(buf)
        } catch (err) {
          reject(err)
          return
        }
        resolve({ status, headers: res.headers, body: buf.toString('utf8') })
      })
    })
    req.on('error', reject)
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Yahoo page timeout after ${timeoutMs}ms`)))
    req.end()
  })
}

export function parseYahooEmbeddedModules(html: string): YahooModules | undefined {
  const re = /<script\b[^>]*\bdata-sveltekit-fetched\b[^>]*>([\s\S]*?)<\/script>/g
  let match: RegExpExecArray | null
  while ((match = re.exec(html)) !== null) {
    let outer: { body?: unknown } | undefined
    try {
      outer = JSON.parse(match[1]!) as { body?: unknown }
    } catch {
      continue
    }
    const body = outer?.body
    if (typeof body !== 'string' || !body.includes('"quoteSummary"')) continue
    try {
      const parsed = JSON.parse(body) as { quoteSummary?: { result?: unknown[] } }
      const result = parsed?.quoteSummary?.result?.[0]
      if (result && typeof result === 'object') return result as YahooModules
    } catch {
      // keep scanning other embedded script blocks
    }
  }
  return undefined
}

async function fetchUsYahooPage(symbol: string, page: UsYahooPage): Promise<YahooModules> {
  const sym = normalizeUsSymbol(symbol)
  const key = `${sym}:${page}`
  const cached = usYahooPageCache.get(key)
  if (cached !== undefined && cached.expiresAt > Date.now()) return cached.promise
  const suffix = US_YAHOO_PAGES[page]
  const job = (async () => {
    const res = await httpsGetText(`${YAHOO_FINANCE_BASE}${encodeURIComponent(sym)}/${suffix}`)
    if (res.status !== 200) throw new Error(`yahoo-page-${page}: HTTP ${res.status}`)
    const modules = parseYahooEmbeddedModules(res.body)
    if (modules === undefined) throw new Error(`yahoo-page-${page}: embedded quoteSummary payload not found`)
    return modules
  })()
  usYahooPageCache.set(key, { expiresAt: Date.now() + US_PAGE_TTL_MS, promise: job })
  try {
    return await job
  } catch (err) {
    usYahooPageCache.delete(key)
    throw err
  }
}

async function loadUsYahooModules(
  symbol: string,
  pages: readonly UsYahooPage[] = ['main', 'analysis', 'holders'],
): Promise<{ modules: YahooModules; errors: string[] }> {
  const settled = await Promise.allSettled(pages.map(page => fetchUsYahooPage(symbol, page)))
  const modules: YahooModules = {}
  const errors: string[] = []
  for (const entry of settled) {
    if (entry.status === 'fulfilled') Object.assign(modules, entry.value)
    else errors.push(errMsg(entry.reason))
  }
  return { modules, errors }
}

// ---------------------------------------------------------------------------
// Quote / valuation snapshot derived from the embedded Yahoo modules.
// ---------------------------------------------------------------------------
function stockFromYahooModules(sym: string, modules: YahooModules): UsFundamentalsResult {
  const price = asRecord(modules.price)
  const sd = asRecord(modules.summaryDetail)
  const ks = asRecord(modules.defaultKeyStatistics)
  const fd = asRecord(modules.financialData)
  const qt = asRecord(modules.quoteType)

  const regular = num(price.regularMarketPrice) ?? num(fd.currentPrice) ?? num(sd.regularMarketPrice)
  const name = nonEmptyStr(price.longName) ?? nonEmptyStr(price.shortName) ?? nonEmptyStr(qt.longName)
  const shares = num(ks.sharesOutstanding) ?? num(price.sharesOutstanding)
  let marketCap = num(price.marketCap) ?? num(sd.marketCap) ?? num(ks.marketCap)
  if (marketCap === undefined && regular !== undefined && shares !== undefined) marketCap = regular * shares
  if (marketCap === undefined) marketCap = num(ks.totalAssets)
  const floatShares = num(ks.floatShares)

  const peTtm = num(sd.trailingPE) ?? num(ks.trailingPE) ?? num(fd.peRatio)
  const peDynamic = num(sd.forwardPE) ?? num(ks.forwardPE) ?? num(fd.forwardPE)
  const pb = num(ks.priceToBook) ?? num(fd.priceToBook)
  const eps = num(ks.trailingEps) ?? num(fd.epsTrailingTwelveMonths) ?? num(sd.trailingEps) ?? num(fd.epsCurrentYear)
  const ps = num(ks.priceToSalesTrailing12Months) ?? num(sd.priceToSalesTrailing12Months)
  const dividendYield = num(sd.dividendYield) ?? num(fd.dividendYield)
  const bps = num(ks.bookValue)
  const high = num(sd.fiftyTwoWeekHigh) ?? num(price.fiftyTwoWeekHigh) ?? num(ks.fiftyTwoWeekHigh)
  const low = num(sd.fiftyTwoWeekLow) ?? num(price.fiftyTwoWeekLow) ?? num(ks.fiftyTwoWeekLow)

  const data: StockFundamentals = {
    symbol: sym,
    timestamp: Date.now(),
    ...(name !== undefined ? { name } : {}),
    ...(marketCap !== undefined ? { marketCap } : {}),
    ...(peTtm !== undefined ? { peTtm } : {}),
    ...(peDynamic !== undefined ? { peDynamic } : {}),
    ...(pb !== undefined ? { pb } : {}),
    ...(eps !== undefined ? { eps } : {}),
    ...(ps !== undefined ? { ps } : {}),
    ...(dividendYield !== undefined ? { dividendYield } : {}),
    ...(bps !== undefined ? { bps } : {}),
    ...(regular !== undefined && floatShares !== undefined ? { floatMarketCap: regular * floatShares } : {}),
    ...(high !== undefined ? { fiftyTwoWeekHigh: high } : {}),
    ...(low !== undefined ? { fiftyTwoWeekLow: low } : {}),
  }

  const beta = num(sd.beta) ?? num(ks.beta)
  const fiftyTwoWeekChangePercent = num(ks['52WeekChange'])
  const avgVolume3Month = num(sd.averageVolume) ?? num(price.averageDailyVolume3Month) ?? num(sd.averageDailyVolume3Month) ?? num(price.averageDailyVolume10Day)
  const currency = typeof price.currency === 'string' ? price.currency : typeof sd.currency === 'string' ? sd.currency : undefined
  const exchange = nonEmptyStr(price.exchangeName) ?? nonEmptyStr(sd.exchangeName)

  return {
    data,
    ...(beta !== undefined ? { beta } : {}),
    ...(fiftyTwoWeekChangePercent !== undefined ? { fiftyTwoWeekChangePercent } : {}),
    ...(avgVolume3Month !== undefined ? { avgVolume3Month } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(exchange !== undefined ? { exchange } : {}),
    unavailable: [],
  }
}

export async function fetchUsFundamentals(options: UsFundamentalsOptions): Promise<UsFundamentalsResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const customFetch = isCustomFetch(fetchImpl)
  const symbol = normalizeUsSymbol(options.symbol)
  if (!customFetch) {
    const cached = usFundamentalsCache.get(symbol)
    if (cached && cached.expiresAt > Date.now()) return cached.data
  }

  const unavailable: string[] = []
  const fmpApiKey = process.env.FMP_API_KEY
  if (fmpApiKey) {
    try {
      const fmpRes = await fetchYahooJson(`https://financialmodelingprep.com/api/v3/profile/${encodeURIComponent(symbol)}?apikey=${fmpApiKey}`, fetchImpl, false)
      if (fmpRes.ok) {
        const p = ((await fmpRes.json()) as Array<{
          symbol?: string; companyName?: string; mktCap?: number; beta?: number; volAvg?: number
          range?: string; currency?: string; exchangeShortName?: string
        }>)?.[0]
        if (p) {
          const parts = p.range?.split('-')
          const fiftyTwoWeekLow = parts?.length === 2 ? Number(parts[0]) : undefined
          const fiftyTwoWeekHigh = parts?.length === 2 ? Number(parts[1]) : undefined
          const result: UsFundamentalsResult = {
            data: {
              symbol: p.symbol ?? symbol,
              ...(p.companyName ? { name: p.companyName } : {}),
              ...(p.mktCap !== undefined ? { marketCap: p.mktCap } : {}),
              ...(fiftyTwoWeekHigh !== undefined && Number.isFinite(fiftyTwoWeekHigh) ? { fiftyTwoWeekHigh } : {}),
              ...(fiftyTwoWeekLow !== undefined && Number.isFinite(fiftyTwoWeekLow) ? { fiftyTwoWeekLow } : {}),
              timestamp: Date.now(),
            },
            ...(p.beta !== undefined ? { beta: p.beta } : {}),
            ...(p.volAvg !== undefined ? { avgVolume3Month: p.volAvg } : {}),
            ...(p.currency ? { currency: p.currency } : {}),
            ...(p.exchangeShortName ? { exchange: p.exchangeShortName } : {}),
            unavailable: [],
          }
          if (!customFetch) usFundamentalsCache.set(symbol, { data: result, expiresAt: Date.now() + US_FUNDAMENTALS_TTL_MS })
          return result
        }
      }
    } catch {
      // optional paid source — fall through to the keyless path
    }
  }

  if (customFetch) {
    try {
      const url = new URL(YAHOO_QUOTE_URL)
      url.searchParams.set('symbols', symbol)
      const response = await fetchYahooJson(url.toString(), fetchImpl)
      if (response.ok) {
        const item = ((await response.json()) as {
          quoteResponse?: { result?: Array<Record<string, unknown>> }
        }).quoteResponse?.result?.[0]
        if (item) {
          const itemName = nonEmptyStr(item.longName) ?? nonEmptyStr(item.shortName)
          const itemMarketCap = num(item.marketCap)
          const itemPeTtm = num(item.trailingPE)
          const itemPeDynamic = num(item.forwardPE)
          const itemPb = num(item.priceToBook)
          const itemEps = num(item.epsTrailingTwelveMonths)
          const itemDividendYield = num(item.dividendYield)
          const high = num(item.fiftyTwoWeekHigh)
          const low = num(item.fiftyTwoWeekLow)
          const itemBeta = num(item.beta)
          const itemWeekChange = num(item.fiftyTwoWeekChangePercent)
          const itemAvgVol = num(item.averageDailyVolume3Month)
          const itemCurrency = nonEmptyStr(item.currency)
          const itemExchange = nonEmptyStr(item.fullExchangeName)
          const result: UsFundamentalsResult = {
            data: {
              symbol: nonEmptyStr(item.symbol) ?? symbol,
              ...(itemName !== undefined ? { name: itemName } : {}),
              ...(itemMarketCap !== undefined ? { marketCap: itemMarketCap } : {}),
              ...(itemPeTtm !== undefined ? { peTtm: itemPeTtm } : {}),
              ...(itemPeDynamic !== undefined ? { peDynamic: itemPeDynamic } : {}),
              ...(itemPb !== undefined ? { pb: itemPb } : {}),
              ...(itemEps !== undefined ? { eps: itemEps } : {}),
              ...(itemDividendYield !== undefined ? { dividendYield: itemDividendYield } : {}),
              ...(high !== undefined ? { fiftyTwoWeekHigh: high } : {}),
              ...(low !== undefined ? { fiftyTwoWeekLow: low } : {}),
              timestamp: Date.now(),
            },
            ...(itemBeta !== undefined ? { beta: itemBeta } : {}),
            ...(itemWeekChange !== undefined ? { fiftyTwoWeekChangePercent: itemWeekChange } : {}),
            ...(itemAvgVol !== undefined ? { avgVolume3Month: itemAvgVol } : {}),
            ...(itemCurrency !== undefined ? { currency: itemCurrency } : {}),
            ...(itemExchange !== undefined ? { exchange: itemExchange } : {}),
            unavailable,
          }
          return result
        }
        unavailable.push('yahoo-quote: empty result')
      } else {
        unavailable.push(`yahoo-quote: HTTP ${response.status}`)
      }
    } catch (err) {
      unavailable.push(`yahoo-quote: ${errMsg(err)}`)
    }
  } else {
    try {
      const modules = await fetchUsYahooPage(symbol, 'main')
      const mapped = stockFromYahooModules(symbol, modules)
      if (mapped.data?.name !== undefined || mapped.data?.marketCap !== undefined || mapped.data?.peTtm !== undefined) {
        mapped.unavailable = unavailable
        usFundamentalsCache.set(symbol, { data: mapped, expiresAt: Date.now() + US_FUNDAMENTALS_TTL_MS })
        return mapped
      }
      unavailable.push('yahoo-page: quote snapshot missing')
    } catch (err) {
      unavailable.push(errMsg(err))
    }
  }

  try {
    const chartRes = await fetchYahooJson(`${YAHOO_CHART_URL}/${encodeURIComponent(symbol)}?interval=1d`, fetchImpl)
    if (chartRes.ok) {
      const meta = ((await chartRes.json()) as { chart?: { result?: Array<{ meta?: Record<string, unknown> }> } }).chart?.result?.[0]?.meta
      if (meta) {
        const metaName = nonEmptyStr(meta.shortName) ?? nonEmptyStr(meta.longName)
        const metaHigh = num(meta.fiftyTwoWeekHigh)
        const metaLow = num(meta.fiftyTwoWeekLow)
        const metaVol = num(meta.regularMarketVolume)
        const metaCurrency = nonEmptyStr(meta.currency)
        const metaExchange = nonEmptyStr(meta.fullExchangeName)
        return {
          data: {
            symbol,
            ...(metaName !== undefined ? { name: metaName } : {}),
            ...(metaHigh !== undefined ? { fiftyTwoWeekHigh: metaHigh } : {}),
            ...(metaLow !== undefined ? { fiftyTwoWeekLow: metaLow } : {}),
            timestamp: Date.now(),
          },
          ...(metaVol !== undefined ? { avgVolume3Month: metaVol } : {}),
          ...(metaCurrency !== undefined ? { currency: metaCurrency } : {}),
          ...(metaExchange !== undefined ? { exchange: metaExchange } : {}),
          unavailable,
        }
      }
    }
    unavailable.push(`yahoo-chart-meta: HTTP ${chartRes.status}`)
  } catch (err) {
    unavailable.push(`yahoo-chart-meta: ${errMsg(err)}`)
  }
  return { unavailable }
}

// ---------------------------------------------------------------------------
// SEC EDGAR XBRL company facts -> multi-period quarterly matrix.
// ---------------------------------------------------------------------------
async function fetchSecJson(url: string, fetchImpl: typeof globalThis.fetch = globalThis.fetch): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: {
      'user-agent': SEC_UA,
      accept: 'application/json',
      'accept-encoding': 'gzip, deflate',
    },
    signal: AbortSignal.timeout(UPSTREAM_PAGE_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`SEC ${url}: HTTP ${res.status}`)
  return res.json()
}

async function loadSecTickerMap(fetchImpl: typeof globalThis.fetch = globalThis.fetch): Promise<Map<string, number>> {
  if (!isCustomFetch(fetchImpl) && secTickerCache.promise !== undefined && secTickerCache.expiresAt > Date.now()) {
    return secTickerCache.promise
  }
  const job = (async () => {
    const rows = (await fetchSecJson('https://www.sec.gov/files/company_tickers.json', fetchImpl)) as Record<string, { ticker?: unknown; cik_str?: unknown }>
    const map = new Map<string, number>()
    for (const row of Object.values(rows ?? {})) {
      if (!row || typeof row.ticker !== 'string' || typeof row.cik_str !== 'number') continue
      const key = row.ticker.toUpperCase()
      if (!map.has(key)) map.set(key, row.cik_str)
    }
    return map
  })()
  if (isCustomFetch(fetchImpl)) return job
  secTickerCache.promise = job
  secTickerCache.expiresAt = Date.now() + SEC_TTL_MS
  try {
    return await job
  } catch (err) {
    secTickerCache.promise = undefined
    secTickerCache.expiresAt = 0
    throw err
  }
}

async function fetchSecCompanyFacts(symbol: string, fetchImpl: typeof globalThis.fetch = globalThis.fetch): Promise<SecCompanyFacts | undefined> {
  let cik: number | undefined
  try {
    const map = await loadSecTickerMap(fetchImpl)
    const upper = symbol.toUpperCase()
    cik = map.get(upper) ?? map.get(upper.replace('.', '-')) ?? map.get(upper.replace('-', '.'))
  } catch {
    return undefined
  }
  if (cik === undefined) return undefined
  const key = String(cik)
  if (!isCustomFetch(fetchImpl)) {
    const cached = secFactsCache.get(key)
    if (cached !== undefined && cached.expiresAt > Date.now()) return cached.promise
  }
  const job = fetchSecJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${key.padStart(10, '0')}.json`, fetchImpl) as Promise<SecCompanyFacts>
  if (isCustomFetch(fetchImpl)) return job.catch(() => undefined)
  secFactsCache.set(key, { expiresAt: Date.now() + SEC_TTL_MS, promise: job })
  try {
    return await job
  } catch {
    secFactsCache.delete(key)
    return undefined
  }
}

function secUnits(facts: Record<string, SecFactEntry>, tag: string, preferredUnit: string): SecFactRecord[] | undefined {
  const fact = facts[tag]
  if (!fact?.units) return undefined
  if (Array.isArray(fact.units[preferredUnit])) return fact.units[preferredUnit]
  const alt = Object.keys(fact.units).find(k => k === preferredUnit || k.startsWith(preferredUnit))
  return alt ? fact.units[alt] : undefined
}

function pickLatestByEnd<T extends { end: string; filed?: string | undefined; accn?: string | undefined }>(records: readonly T[]): T[] {
  const map = new Map<string, T>()
  for (const r of records) {
    const prev = map.get(r.end)
    if (
      prev === undefined
      || String(r.filed ?? '') > String(prev.filed ?? '')
      || (String(r.filed ?? '') === String(prev.filed ?? '') && String(r.accn ?? '') >= String(prev.accn ?? ''))
    ) {
      map.set(r.end, r)
    }
  }
  return [...map.values()]
}

const daysBetween = (a: string, b: string): number => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS

/**
 * Discrete quarterly readings for a flow concept (revenue, EPS, cash flow ...).
 * Prefers direct 3-month facts; derives missing Q2/Q3/Q4 from consecutive YTD
 * cumulative filings sharing the same fiscal-year start date.
 */
function quarterlyFlow(records: readonly SecFactRecord[]): Map<string, number> {
  const parsed: Array<{ start: string; end: string; val: number; days: number; filed?: string | undefined; accn?: string | undefined }> = []
  for (const r of records) {
    const val = typeof r.val === 'number' && Number.isFinite(r.val) ? r.val : undefined
    const days = typeof r.start === 'string' && typeof r.end === 'string' ? daysBetween(r.start, r.end) : undefined
    if (val !== undefined && days !== undefined && days > 0) {
      parsed.push({ start: r.start!, end: r.end!, val, days, filed: r.filed, accn: r.accn })
    }
  }
  const out = new Map<string, number>()
  for (const r of pickLatestByEnd(parsed.filter(x => x.days >= 70 && x.days <= 110))) {
    out.set(r.end, r.val)
  }
  const byStart = new Map<string, typeof parsed>()
  for (const r of parsed) {
    const list = byStart.get(r.start) ?? []
    list.push(r)
    byStart.set(r.start, list)
  }
  for (const list of byStart.values()) {
    const cumulative = pickLatestByEnd(list).sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0))
    for (let i = 1; i < cumulative.length; i++) {
      const cur = cumulative[i]!
      const prev = cumulative[i - 1]!
      if (out.has(cur.end)) continue
      const gap = daysBetween(prev.end, cur.end)
      if (gap >= 60 && gap <= 115) out.set(cur.end, cur.val - prev.val)
    }
  }
  return out
}

function instantSeries(records: readonly SecFactRecord[]): Map<string, number> {
  const parsed: Array<{ end: string; val: number; filed?: string | undefined; accn?: string | undefined }> = []
  for (const r of records) {
    const val = typeof r.val === 'number' && Number.isFinite(r.val) ? r.val : undefined
    if (val !== undefined && typeof r.end === 'string') {
      parsed.push({ end: r.end, val, filed: r.filed, accn: r.accn })
    }
  }
  const out = new Map<string, number>()
  for (const r of pickLatestByEnd(parsed)) out.set(r.end, r.val)
  return out
}

function latestOf(series: Map<string, number> | undefined): number {
  if (!series || series.size === 0) return -Infinity
  let max = ''
  for (const end of series.keys()) if (end > max) max = end
  return Date.parse(`${max}T00:00:00Z`)
}

function bestSeries(
  facts: Record<string, SecFactEntry>,
  tags: readonly string[],
  kind: 'flow' | 'instant',
  unit: string,
): Map<string, number> | undefined {
  let best: { series: Map<string, number>; latest: number } | undefined
  for (const tag of tags) {
    const records = secUnits(facts, tag, unit)
    if (!records) continue
    const series = kind === 'flow' ? quarterlyFlow(records) : instantSeries(records)
    if (series.size === 0) continue
    const latest = latestOf(series)
    if (best === undefined || latest > best.latest) best = { series, latest }
  }
  return best?.series
}

function priorYearEnd(end: string, candidateEnds: Iterable<string>): string | undefined {
  const target = Date.parse(`${end}T00:00:00Z`)
  if (!Number.isFinite(target)) return undefined
  let best: { end: string; diff: number } | undefined
  for (const other of candidateEnds) {
    if (other === end) continue
    const diff = (target - Date.parse(`${other}T00:00:00Z`)) / DAY_MS
    if (diff >= 340 && diff <= 385 && (best === undefined || Math.abs(diff - 365) < Math.abs(best.diff - 365))) {
      best = { end: other, diff }
    }
  }
  return best?.end
}

export function buildSecMatrix(facts: SecCompanyFacts): { matrix: FinancialReportMatrix; efficiency?: OperatingEfficiency } | undefined {
  const usgaap = facts?.facts?.['us-gaap'] ?? facts?.facts?.['ifrs-full']
  if (!usgaap) return undefined

  const revenue = bestSeries(usgaap, ['RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'SalesRevenueGoodsNet', 'RevenueFromSaleOfGoods'], 'flow', 'USD')
  const netIncome = bestSeries(usgaap, ['NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAttributableToParent', 'NetIncomeLossAvailableToCommonStockholdersBasic'], 'flow', 'USD')
  let periods = revenue && revenue.size > 0 ? [...revenue.keys()] : netIncome ? [...netIncome.keys()] : []
  if (periods.length === 0) return undefined

  periods = periods
    .map(end => ({ end, ms: Date.parse(`${end}T00:00:00Z`) }))
    .filter(p => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms)
    .slice(-8)
    .map(p => p.end)

  const keyOf = (end: string): string => end.slice(0, 7).replace('-', '/')
  const labels = periods.map(keyOf)
  for (let i = 1; i < labels.length; i++) {
    if (labels[i] === labels[i - 1]) labels[i] = `${labels[i]}#${i}`
  }
  const periodByEnd = new Map<string, string>()
  periods.forEach((end, i) => periodByEnd.set(end, labels[i]!))

  const allFlowEnds = new Set<string>(periods)
  if (netIncome) for (const e of netIncome.keys()) allFlowEnds.add(e)

  const makeSeriesRow = (
    id: string,
    name: string,
    unit: string,
    series: Map<string, number>,
    candidateEnds: Iterable<string>,
  ): FinancialIndicatorRow => {
    const values: Record<string, FinancialCell> = {}
    for (const end of periods) {
      const label = periodByEnd.get(end)!
      const val = series.get(end)
      if (val === undefined) {
        values[label] = {}
        continue
      }
      const prevEnd = priorYearEnd(end, candidateEnds)
      const prev = prevEnd !== undefined ? series.get(prevEnd) : undefined
      values[label] = prev !== undefined && prev !== 0
        ? { value: val, changePercent: ((val - prev) / Math.abs(prev)) * 100 }
        : { value: val }
    }
    return { id, name, unit, values }
  }

  const makeComputedRow = (
    id: string,
    name: string,
    unit: string,
    fn: (end: string) => number | undefined,
  ): FinancialIndicatorRow => {
    const values: Record<string, FinancialCell> = {}
    for (const end of periods) {
      let val: number | undefined
      try {
        val = fn(end)
      } catch {
        val = undefined
      }
      values[periodByEnd.get(end)!] = val !== undefined && Number.isFinite(val) ? { value: val } : {}
    }
    return { id, name, unit, values }
  }

  const grossProfit = bestSeries(usgaap, ['GrossProfit'], 'flow', 'USD')
  const operatingIncome = bestSeries(usgaap, ['OperatingIncomeLoss'], 'flow', 'USD')
  const costOfRevenue = bestSeries(usgaap, ['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold'], 'flow', 'USD')
  const rdExpense = bestSeries(usgaap, ['ResearchAndDevelopmentExpense'], 'flow', 'USD')
  const sgAndA = bestSeries(usgaap, ['SellingGeneralAndAdministrativeExpense'], 'flow', 'USD')
  const dilutedEps = bestSeries(usgaap, ['EarningsPerShareDiluted'], 'flow', 'USD')
  const basicEps = bestSeries(usgaap, ['EarningsPerShareBasic'], 'flow', 'USD')
  const opCashFlow = bestSeries(usgaap, ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'], 'flow', 'USD')
  const capex = bestSeries(usgaap, ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets', 'PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets'], 'flow', 'USD')
  const investCashFlow = bestSeries(usgaap, ['NetCashProvidedByUsedInInvestingActivities', 'NetCashProvidedByUsedInInvestingActivitiesContinuingOperations'], 'flow', 'USD')
  const financeCashFlow = bestSeries(usgaap, ['NetCashProvidedByUsedInFinancingActivities', 'NetCashProvidedByUsedInFinancingActivitiesContinuingOperations'], 'flow', 'USD')

  const cash = bestSeries(usgaap, ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'Cash'], 'instant', 'USD')
  const receivables = bestSeries(usgaap, ['AccountsReceivableNetCurrent', 'ReceivablesNetCurrent', 'AccountsReceivableGrossCurrent'], 'instant', 'USD')
  const inventory = bestSeries(usgaap, ['InventoryNet', 'InventoryFinishedGoodsNetOfReserves'], 'instant', 'USD')
  const currentAssets = bestSeries(usgaap, ['AssetsCurrent'], 'instant', 'USD')
  const currentLiabs = bestSeries(usgaap, ['LiabilitiesCurrent'], 'instant', 'USD')
  const totalAssets = bestSeries(usgaap, ['Assets'], 'instant', 'USD')
  const totalLiabs = bestSeries(usgaap, ['Liabilities'], 'instant', 'USD')
  const equity = bestSeries(usgaap, ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquityAttributableToParent'], 'instant', 'USD')
  const longTermDebt = bestSeries(usgaap, ['LongTermDebt', 'LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations'], 'instant', 'USD')
  const sharesOutstanding = bestSeries(usgaap, ['CommonStockSharesOutstanding', 'EntityCommonStockSharesOutstanding'], 'instant', 'shares')

  const allInstantEnds = new Set<string>()
  for (const s of [cash, receivables, inventory, currentAssets, currentLiabs, totalAssets, totalLiabs, equity, longTermDebt]) {
    if (s) for (const e of s.keys()) allInstantEnds.add(e)
  }

  const grossMarginAt = (end: string): number | undefined => {
    const rev = revenue?.get(end)
    let gp = grossProfit?.get(end)
    if (gp === undefined) {
      const cogs = costOfRevenue?.get(end)
      if (rev !== undefined && cogs !== undefined) gp = rev - cogs
    }
    return rev !== undefined && rev !== 0 && gp !== undefined ? (gp / rev) * 100 : undefined
  }

  const growthRows: FinancialIndicatorRow[] = []
  if (revenue) growthRows.push(makeSeriesRow('revenue', 'Total Revenue', 'USD', revenue, allFlowEnds))
  if (grossProfit) growthRows.push(makeSeriesRow('gross_profit', 'Gross Profit', 'USD', grossProfit, allFlowEnds))
  if (operatingIncome) growthRows.push(makeSeriesRow('operating_income', 'Operating Income', 'USD', operatingIncome, allFlowEnds))
  if (netIncome) growthRows.push(makeSeriesRow('net_income', 'Net Income', 'USD', netIncome, allFlowEnds))
  if (rdExpense) growthRows.push(makeSeriesRow('research_development', 'Research & Development', 'USD', rdExpense, allFlowEnds))
  if (sgAndA) growthRows.push(makeSeriesRow('sg_and_a', 'Selling, General & Administrative', 'USD', sgAndA, allFlowEnds))

  const profitabilityRows: FinancialIndicatorRow[] = []
  if (revenue && (grossProfit || costOfRevenue)) {
    profitabilityRows.push(makeComputedRow('gross_margin', 'Gross Margin', '%', grossMarginAt))
  }
  if (revenue && operatingIncome) {
    profitabilityRows.push(makeComputedRow('operating_margin', 'Operating Margin', '%', (end) => {
      const rev = revenue.get(end)
      const op = operatingIncome.get(end)
      return rev !== undefined && rev !== 0 && op !== undefined ? (op / rev) * 100 : undefined
    }))
  }
  if (revenue && netIncome) {
    profitabilityRows.push(makeComputedRow('net_margin', 'Net Margin', '%', (end) => {
      const rev = revenue.get(end)
      const ni = netIncome.get(end)
      return rev !== undefined && rev !== 0 && ni !== undefined ? (ni / rev) * 100 : undefined
    }))
  }

  const cashDebtRows: FinancialIndicatorRow[] = []
  if (cash) cashDebtRows.push(makeSeriesRow('cash_and_equivalents', 'Cash & Cash Equivalents', 'USD', cash, allInstantEnds))
  if (receivables) cashDebtRows.push(makeSeriesRow('accounts_receivable', 'Accounts Receivable', 'USD', receivables, allInstantEnds))
  if (inventory) cashDebtRows.push(makeSeriesRow('inventory', 'Inventory', 'USD', inventory, allInstantEnds))
  if (currentAssets) cashDebtRows.push(makeSeriesRow('total_current_assets', 'Total Current Assets', 'USD', currentAssets, allInstantEnds))
  if (totalAssets) cashDebtRows.push(makeSeriesRow('total_assets', 'Total Assets', 'USD', totalAssets, allInstantEnds))
  if (currentLiabs) cashDebtRows.push(makeSeriesRow('total_current_liabilities', 'Total Current Liabilities', 'USD', currentLiabs, allInstantEnds))
  if (longTermDebt) cashDebtRows.push(makeSeriesRow('long_term_debt', 'Long-Term Debt', 'USD', longTermDebt, allInstantEnds))
  if (totalLiabs) cashDebtRows.push(makeSeriesRow('total_liabilities', 'Total Liabilities', 'USD', totalLiabs, allInstantEnds))
  if (equity) cashDebtRows.push(makeSeriesRow('stockholders_equity', "Stockholders' Equity", 'USD', equity, allInstantEnds))
  if (opCashFlow) cashDebtRows.push(makeSeriesRow('operating_cash_flow', 'Operating Cash Flow', 'USD', opCashFlow, allFlowEnds))
  if (capex) cashDebtRows.push(makeSeriesRow('capex_cash_outflow', 'Capital Expenditure', 'USD', capex, allFlowEnds))
  if (opCashFlow && capex) {
    cashDebtRows.push(makeComputedRow('free_cash_flow', 'Free Cash Flow', 'USD', (end) => {
      const ocf = opCashFlow.get(end)
      const cap = capex.get(end)
      return ocf !== undefined && cap !== undefined ? ocf - cap : undefined
    }))
  }
  if (investCashFlow) cashDebtRows.push(makeSeriesRow('investing_cash_flow', 'Investing Cash Flow', 'USD', investCashFlow, allFlowEnds))
  if (financeCashFlow) cashDebtRows.push(makeSeriesRow('financing_cash_flow', 'Financing Cash Flow', 'USD', financeCashFlow, allFlowEnds))

  const perShareRows: FinancialIndicatorRow[] = []
  if (basicEps) perShareRows.push(makeSeriesRow('basic_eps', 'Basic EPS', 'USD', basicEps, allFlowEnds))
  if (dilutedEps) perShareRows.push(makeSeriesRow('diluted_eps', 'Diluted EPS', 'USD', dilutedEps, allFlowEnds))
  if (equity && sharesOutstanding) {
    perShareRows.push(makeComputedRow('bps', 'Book Value per Share', 'USD', (end) => {
      const eq = equity.get(end)
      const sh = sharesOutstanding.get(end)
      return eq !== undefined && sh !== undefined && sh > 0 ? eq / sh : undefined
    }))
  }

  const groups: FinancialReportGroup[] = []
  if (growthRows.length > 0) groups.push({ id: 'growth', title: 'Revenue, profit & operating expenses', rows: growthRows })
  if (profitabilityRows.length > 0) groups.push({ id: 'profitability', title: 'Profitability & margins', rows: profitabilityRows })
  if (cashDebtRows.length > 0) groups.push({ id: 'cash_debt', title: 'Balance sheet & cash flow', rows: cashDebtRows })
  if (perShareRows.length > 0) groups.push({ id: 'per_share', title: 'Per-share metrics', rows: perShareRows })
  if (groups.length === 0) return undefined

  const latest = periods[periods.length - 1]!
  const matrix: FinancialReportMatrix = {
    currency: 'USD',
    latestReportTitle: `${keyOf(latest)} quarterly (SEC XBRL)`,
    periods: labels,
    groups,
  }

  let inventoryTurnoverDays: number | undefined
  let accountsReceivableTurnoverDays: number | undefined
  let operatingCycleDays: number | undefined
  let totalAssetTurnover: number | undefined
  let grossProfitMargin: number | undefined
  let netProfitMargin: number | undefined
  let currentRatio: number | undefined
  let quickRatio: number | undefined

  if (revenue && periods.length > 0) {
    const revQ = revenue.get(latest)
    const cogsQ = costOfRevenue?.get(latest)
    const average = (series: Map<string, number> | undefined, end: string): number | undefined => {
      const cur = series?.get(end)
      if (cur === undefined) return undefined
      const prevEnd = priorYearEnd(end, allInstantEnds)
      const prev = prevEnd !== undefined ? series?.get(prevEnd) : undefined
      return prev !== undefined ? (cur + prev) / 2 : cur
    }
    if (revQ !== undefined && revQ > 0 && cogsQ !== undefined && cogsQ > 0) {
      const avgInv = average(inventory, latest)
      if (avgInv !== undefined && avgInv > 0) inventoryTurnoverDays = (365 * avgInv) / (cogsQ * 4)
      const avgAr = average(receivables, latest)
      if (avgAr !== undefined && avgAr > 0) accountsReceivableTurnoverDays = (365 * avgAr) / (revQ * 4)
      if (inventoryTurnoverDays !== undefined && accountsReceivableTurnoverDays !== undefined) {
        operatingCycleDays = inventoryTurnoverDays + accountsReceivableTurnoverDays
      }
    }
    if (revQ !== undefined && revQ > 0) {
      const avgAssets = average(totalAssets, latest)
      if (avgAssets !== undefined && avgAssets > 0) totalAssetTurnover = (revQ * 4) / avgAssets
      grossProfitMargin = grossMarginAt(latest)
      const niQ = netIncome?.get(latest)
      if (niQ !== undefined) netProfitMargin = (niQ / revQ) * 100
    }
    const ca = currentAssets?.get(latest)
    const cl = currentLiabs?.get(latest)
    if (ca !== undefined && cl !== undefined && cl > 0) {
      currentRatio = ca / cl
      const inv = inventory?.get(latest)
      if (inv !== undefined) quickRatio = (ca - inv) / cl
    }
  }

  const efficiency: OperatingEfficiency = {
    ...(inventoryTurnoverDays !== undefined ? { inventoryTurnoverDays } : {}),
    ...(accountsReceivableTurnoverDays !== undefined ? { accountsReceivableTurnoverDays } : {}),
    ...(operatingCycleDays !== undefined ? { operatingCycleDays } : {}),
    ...(totalAssetTurnover !== undefined ? { totalAssetTurnover } : {}),
    ...(grossProfitMargin !== undefined ? { grossProfitMargin } : {}),
    ...(netProfitMargin !== undefined ? { netProfitMargin } : {}),
    ...(currentRatio !== undefined ? { currentRatio } : {}),
    ...(quickRatio !== undefined ? { quickRatio } : {}),
  }

  return {
    matrix,
    ...(Object.keys(efficiency).length > 0 ? { efficiency } : {}),
  }
}

// ---------------------------------------------------------------------------
// Profile and secondary sections from the embedded Yahoo modules.
// ---------------------------------------------------------------------------
function buildUsProfile(sym: string, modules: YahooModules): CompanyProfile | undefined {
  const p = asRecord(modules.summaryProfile ?? modules.assetProfile)
  const price = asRecord(modules.price)
  const quoteName = nonEmptyStr(price.longName) ?? nonEmptyStr(price.shortName)
  const hasAnything = quoteName !== undefined || typeof p.longBusinessSummary === 'string' || typeof p.industry === 'string' || typeof p.sector === 'string'
  if (!hasAnything) return undefined

  const name = quoteName ?? nonEmptyStr(p.companyName)
  const address = [p.address1, p.address2, p.city, p.state, p.zip, p.country]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .join(', ')
  const website = typeof p.website === 'string' && /^https?:\/\//i.test(p.website) ? p.website : undefined
  const description = typeof p.longBusinessSummary === 'string' && p.longBusinessSummary.trim() ? p.longBusinessSummary.trim() : undefined
  const employees = typeof p.fullTimeEmployees === 'number'
    ? p.fullTimeEmployees
    : typeof p.fullTimeEmployees === 'string' && Number(p.fullTimeEmployees) > 0
      ? Number(p.fullTimeEmployees)
      : undefined

  const executives: Array<{ name: string; title: string }> = []
  if (Array.isArray(p.companyOfficers)) {
    for (const raw of p.companyOfficers) {
      const officer = asRecord(raw)
      const officerName = nonEmptyStr(officer.name)
      if (!officerName || executives.some(e => e.name === officerName)) continue
      executives.push({ name: officerName, title: nonEmptyStr(officer.title) ?? 'Officer' })
    }
  }
  const insiderHolders = asRecord(modules.insiderHolders)
  if (executives.length === 0 && Array.isArray(insiderHolders.holders)) {
    for (const raw of insiderHolders.holders) {
      const holder = asRecord(raw)
      const holderName = nonEmptyStr(holder.name)
      if (!holderName || holder.relation !== 'Officer' || executives.some(e => e.name === holderName)) continue
      executives.push({ name: holderName, title: 'Officer' })
    }
  }

  const industry = nonEmptyStr(p.industry)
  const sector = nonEmptyStr(p.sector)
  return {
    symbol: sym,
    ...(name !== undefined ? { name, fullName: name } : {}),
    ...(industry !== undefined ? { industry } : {}),
    ...(sector !== undefined ? { sector } : {}),
    ...(address ? { address } : {}),
    ...(website ? { website } : {}),
    ...(description ? { description } : {}),
    ...(employees !== undefined ? { employeeCount: `${employees.toLocaleString('en-US')} employees` } : {}),
    ...(executives.length > 0 ? { executives: executives.slice(0, 12) } : {}),
  }
}

function signedPercent(fraction: number | undefined): string | undefined {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return undefined
  const pct = fraction * 100
  return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`
}

function buildForecast(modules: YahooModules): ForecastSummary | undefined {
  const trend = asRecord(modules.earningsTrend).trend
  if (!Array.isArray(trend) || trend.length === 0) return undefined
  const byPeriod = new Map<unknown, Record<string, unknown>>(trend.map(raw => {
    const t = asRecord(raw)
    return [t.period, t]
  }))
  const items: NonNullable<ForecastSummary['items']> = []
  let epsCurrentYear: number | undefined
  let epsNextYear: number | undefined
  for (const [period, isCurrent] of [['0y', true], ['+1y', false]] as const) {
    const t = byPeriod.get(period)
    if (!t) continue
    const earningsEstimate = asRecord(t.earningsEstimate)
    const revenueEstimate = asRecord(t.revenueEstimate)
    const eps = num(earningsEstimate.avg)
    const revenue = num(revenueEstimate.avg)
    if (isCurrent) epsCurrentYear = eps
    else epsNextYear = eps
    if (eps === undefined || revenue === undefined) continue
    const endDate = nonEmptyStr(t.endDate)
    const year = endDate && /^\d{4}/.test(endDate) ? `${endDate.slice(0, 4)}E` : `${period}E`
    const orgCount = num(earningsEstimate.numberOfAnalysts) || num(revenueEstimate.numberOfAnalysts)
    // The GUI renderer treats item.revenue as "hundreds of millions"; store USD / 1e8.
    items.push({
      year,
      eps,
      revenue: revenue / 1e8,
      netProfit: 0,
      ...(orgCount !== undefined ? { orgCount } : {}),
    })
  }
  if (items.length === 0) return undefined

  const fd = asRecord(modules.financialData)
  const recTrend = asRecord(modules.recommendationTrend).trend
  const recList = Array.isArray(recTrend) ? recTrend.map(asRecord) : []
  const rec = recList.find(t => t.period === '0m') ?? recList[0]
  const targetPriceAvg = num(fd.targetMeanPrice)
  const totalOrgs = num(fd.numberOfAnalystOpinions)

  return {
    items,
    ...(epsCurrentYear !== undefined ? { epsCurrentYear } : {}),
    ...(epsNextYear !== undefined ? { epsNextYear } : {}),
    ...(targetPriceAvg !== undefined ? { targetPriceAvg } : {}),
    ...(totalOrgs !== undefined ? { totalOrgs } : {}),
    ...(rec !== undefined ? {
      strongBuyRatingCount: num(rec.strongBuy) ?? 0,
      buyRatingCount: (num(rec.strongBuy) ?? 0) + (num(rec.buy) ?? 0),
      holdRatingCount: num(rec.hold) ?? 0,
      sellRatingCount: (num(rec.sell) ?? 0) + (num(rec.strongSell) ?? 0),
      strongSellRatingCount: num(rec.strongSell) ?? 0,
    } : {}),
  }
}

function buildReports(modules: YahooModules): ResearchReportItem[] | undefined {
  const history = asRecord(modules.upgradeDowngradeHistory).history ?? asRecord(modules.upgradeDowngradeHistoryLatest).history
  if (!Array.isArray(history) || history.length === 0) return undefined
  const out: ResearchReportItem[] = []
  for (const raw of history) {
    const h = asRecord(raw)
    const firm = nonEmptyStr(h.firm)
    const epoch = typeof h.epochGradeDate === 'number' ? h.epochGradeDate : undefined
    const to = nonEmptyStr(h.toGrade)
    if (!firm || epoch === undefined || !to) continue
    const from = nonEmptyStr(h.fromGrade)
    const ms = epoch > 1e12 ? epoch : epoch * 1000
    let title: string
    switch (h.action) {
      case 'up':
        title = `Upgrades to ${to}${from ? ` from ${from}` : ''}`
        break
      case 'down':
        title = `Downgrades to ${to}${from ? ` from ${from}` : ''}`
        break
      case 'init':
      case 'initiated':
        title = `Initiates coverage at ${to}`
        break
      case 'reit':
        title = `Reiterates ${to}`
        break
      default:
        title = from && from !== to ? `Changes rating to ${to} from ${from}` : `Maintains ${to}`
    }
    out.push({
      id: `${firm}-${epoch}-${to}`.replace(/\s+/g, '_'),
      title,
      orgName: firm,
      rating: to,
      publishDate: new Date(ms).toISOString().slice(0, 10),
    })
    if (out.length >= 30) break
  }
  return out.length > 0 ? out : undefined
}

function buildInsiderTrades(modules: YahooModules): InsiderTradeItem[] | undefined {
  const list = asRecord(modules.insiderTransactions).transactions
  if (!Array.isArray(list) || list.length === 0) return undefined
  const out: InsiderTradeItem[] = []
  for (const raw of list) {
    const tx = asRecord(raw)
    const filerName = nonEmptyStr(tx.filerName)
    if (!filerName) continue
    const text = nonEmptyStr(tx.transactionText) ?? nonEmptyStr(tx.transactionType) ?? 'Transaction'
    let label = text.split(/\s+at\s+/i)[0]!.trim()
    if (/^sale|^sold/i.test(text)) label = 'Sale'
    else if (/^purchase|^buy/i.test(text)) label = 'Purchase'
    if (!label) label = 'Transaction'
    const shares = Math.abs(num(tx.shares) ?? 0)
    const value = num(tx.value)
    const startDate = asRecord(tx.startDate)
    const date = typeof tx.startDate === 'string' ? tx.startDate : nonEmptyStr(startDate.fmt)
    out.push({
      holderName: filerName,
      changeType: label,
      changeShares: shares,
      ...(date !== undefined ? { date } : {}),
      ...(value !== undefined && shares > 0 && value > 0 ? { averagePrice: value / shares } : {}),
    })
    if (out.length >= 40) break
  }
  return out.length > 0 ? out : undefined
}

interface ParsedOwnershipRow {
  name: string
  shares?: number | undefined
  ratio?: number | undefined
  value?: number | undefined
  change?: string | undefined
  reportDate?: string | undefined
}

function ownershipRows(modules: YahooModules): ParsedOwnershipRow[] {
  const list = asRecord(modules.institutionOwnership).ownershipList
  if (!Array.isArray(list) || list.length === 0) return []
  return list.map((raw): ParsedOwnershipRow => {
    const o = asRecord(raw)
    const pctHeld = num(o.pctHeld)
    return {
      name: typeof o.organization === 'string' ? o.organization : 'Institution',
      shares: num(o.position),
      ratio: pctHeld !== undefined ? pctHeld * 100 : undefined,
      value: num(o.value),
      change: signedPercent(num(o.pctChange)),
      reportDate: nonEmptyStr(asRecord(o.reportDate).fmt),
    }
  }).filter(o => o.name !== 'Institution')
}

function buildInstitutionalHoldings(modules: YahooModules): InstitutionalHoldingItem[] | undefined {
  const rows = ownershipRows(modules).filter((o): o is ParsedOwnershipRow & { shares: number; ratio: number } => (
    o.shares !== undefined && o.ratio !== undefined
  ))
  if (rows.length === 0) return undefined
  return rows.map(o => ({
    orgName: o.name,
    orgType: o.reportDate ? `Institution · ${o.reportDate}` : 'Institution',
    holdingShares: o.shares,
    holdingRatio: o.ratio,
    ...(o.value !== undefined ? { marketCap: o.value } : {}),
    ...(o.change !== undefined ? { change: o.change } : {}),
  }))
}

function buildShareholders(modules: YahooModules): ShareholderItem[] | undefined {
  const rows = ownershipRows(modules)
  if (rows.length === 0) return undefined
  return rows.map(o => ({
    name: o.name,
    ...(o.shares !== undefined ? { shares: o.shares } : {}),
    ...(o.ratio !== undefined ? { ratio: o.ratio } : {}),
    ...(o.change !== undefined ? { change: o.change } : {}),
  }))
}

async function fetchUsCorporateEvents(
  symbol: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<{ dividends?: DividendItem[]; splits?: SplitItem[] }> {
  const sym = normalizeUsSymbol(symbol)
  const url = `${YAHOO_CHART_URL}/${encodeURIComponent(sym)}?range=5y&interval=1d&events=div%2Csplit`
  const res = await fetchImpl(url, {
    headers: { accept: 'application/json', 'user-agent': YAHOO_UA },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`yahoo-chart-events: HTTP ${res.status}`)
  const payload = (await res.json()) as { chart?: { result?: Array<{ events?: { dividends?: Record<string, unknown>; splits?: Record<string, unknown> } }> } }
  const events = payload.chart?.result?.[0]?.events ?? {}
  const isoDate = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(0, 10)

  const dividends: DividendItem[] = Object.values(events.dividends ?? {})
    .map(raw => {
      const d = asRecord(raw)
      return {
        amount: typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : undefined,
        date: typeof d.date === 'number' ? d.date : undefined,
      }
    })
    .filter((d): d is { amount: number; date: number } => d.amount !== undefined && d.date !== undefined)
    .sort((a, b) => b.date - a.date)
    .slice(0, 24)
    .map(d => ({
      planYear: String(new Date(d.date * 1000).getUTCFullYear()),
      dividendPlan: 'Cash dividend',
      cashDividend: d.amount,
      exDividendDate: isoDate(d.date),
    }))

  const splits: SplitItem[] = Object.values(events.splits ?? {})
    .map(raw => {
      const s = asRecord(raw)
      return {
        date: typeof s.date === 'number' ? s.date : undefined,
        numerator: typeof s.numerator === 'number' ? s.numerator : undefined,
        denominator: typeof s.denominator === 'number' ? s.denominator : undefined,
        ratioText: typeof s.splitRatio === 'string' ? s.splitRatio : undefined,
      }
    })
    .filter((s): s is { date: number; numerator: number | undefined; denominator: number | undefined; ratioText: string | undefined } => s.date !== undefined)
    .sort((a, b) => b.date - a.date)
    .slice(0, 24)
    .map(s => ({
      date: isoDate(s.date),
      ratio: s.numerator !== undefined && s.denominator !== undefined ? `${s.numerator}:${s.denominator}` : (s.ratioText ?? '--'),
      description: s.numerator !== undefined && s.denominator !== undefined
        ? `${s.numerator}-for-${s.denominator} stock split`
        : 'Stock split',
    }))

  return {
    ...(dividends.length > 0 ? { dividends } : {}),
    ...(splits.length > 0 ? { splits } : {}),
  }
}

export async function fetchUsFinancialMatrix(
  symbol: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<UsMatrixResult> {
  const sym = normalizeUsSymbol(symbol)
  if (isCustomFetch(fetchImpl)) {
    const facts = await fetchSecCompanyFacts(sym, fetchImpl)
    if (!facts) return {}
    const built = buildSecMatrix(facts)
    if (!built) return {}
    return {
      matrix: built.matrix,
      ...(built.efficiency ? { efficiency: built.efficiency } : {}),
    }
  }
  try {
    const cached = usMatrixCache.get(sym)
    if (cached && cached.expiresAt > Date.now()) return cached.data
    const [yahoo, facts] = await Promise.all([loadUsYahooModules(sym), fetchSecCompanyFacts(sym)])
    const result: UsMatrixResult = {}
    const profile = buildUsProfile(sym, yahoo.modules)
    if (profile !== undefined) result.profile = profile
    if (facts !== undefined) {
      const built = buildSecMatrix(facts)
      if (built?.matrix !== undefined) result.matrix = built.matrix
      if (built?.efficiency !== undefined) result.efficiency = built.efficiency
    }
    if (yahoo.errors.length > 0) result.upstreamNotes = yahoo.errors
    if (result.matrix !== undefined || profile?.description !== undefined) {
      usMatrixCache.set(sym, {
        data: result,
        expiresAt: Date.now() + (result.matrix !== undefined ? US_MATRIX_TTL_MS : US_FUNDAMENTALS_TTL_MS),
      })
    }
    return result
  } catch {
    return {}
  }
}

export async function fetchUsFundamentalsPackage(
  symbol: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<FundamentalsPackage> {
  const sym = normalizeUsSymbol(symbol)
  const customFetch = isCustomFetch(fetchImpl)
  const [quoteRes, matrixRes, eventsRes] = await Promise.all([
    fetchUsFundamentals({ symbol: sym, fetch: fetchImpl }),
    fetchUsFinancialMatrix(sym, fetchImpl),
    fetchUsCorporateEvents(sym, fetchImpl).catch(() => ({} as { dividends?: DividendItem[]; splits?: SplitItem[] })),
  ])
  const { matrix, profile, efficiency } = matrixRes

  let secondary: Partial<FundamentalsPackage> = {}
  if (!customFetch) {
    try {
      const { modules } = await loadUsYahooModules(sym)
      const forecast = buildForecast(modules)
      const reports = buildReports(modules)
      const insiderTrades = buildInsiderTrades(modules)
      const institutionalHoldings = buildInstitutionalHoldings(modules)
      const shareholders = buildShareholders(modules)
      secondary = {
        ...(forecast !== undefined ? { forecast } : {}),
        ...(reports !== undefined ? { reports } : {}),
        ...(insiderTrades !== undefined ? { insiderTrades } : {}),
        ...(institutionalHoldings !== undefined ? { institutionalHoldings } : {}),
        ...(shareholders !== undefined ? { shareholders } : {}),
      }
    } catch {
      // optional secondary sections
    }
  }

  return {
    market: 'us',
    symbol: sym,
    ...(quoteRes.data !== undefined ? { stock: quoteRes.data } : {}),
    profile: {
      ...(profile ?? { symbol: sym }),
      symbol: sym,
      name: quoteRes.data?.name ?? profile?.name ?? sym,
    },
    ...(matrix !== undefined ? { matrix } : {}),
    ...(efficiency !== undefined ? { efficiency } : {}),
    ...secondary,
    ...(eventsRes.dividends !== undefined ? { dividends: eventsRes.dividends } : {}),
    ...(eventsRes.splits !== undefined ? { splits: eventsRes.splits } : {}),
  }
}

export function renderUsFundamentals(result: UsFundamentalsResult, requestedSymbol: string): string {
  const { data, beta, fiftyTwoWeekChangePercent, avgVolume3Month, currency = 'USD', exchange, unavailable = [] } = result
  if (!data) {
    return `us_get_fundamentals ${requestedSymbol}: no fundamental data available.${unavailable.length > 0 ? ` (errors: ${unavailable.join('; ')})` : ''}`
  }
  const lines = [`us_get_fundamentals ${data.symbol}${data.name ? ` (${data.name})` : ''}${exchange ? ` [${exchange}]` : ''}:`]
  if (data.marketCap !== undefined) lines.push(`- Market Cap: $${data.marketCap.toLocaleString(undefined, { maximumFractionDigits: 0 })} ${currency}`)
  if (data.peTtm !== undefined) lines.push(`- Trailing PE (TTM): ${data.peTtm.toFixed(2)}`)
  if (data.peDynamic !== undefined) lines.push(`- Forward PE: ${data.peDynamic.toFixed(2)}`)
  if (data.pb !== undefined) lines.push(`- Price to Book (PB): ${data.pb.toFixed(2)}`)
  if (data.eps !== undefined) lines.push(`- Diluted EPS (TTM): $${data.eps.toFixed(2)}`)
  if (data.dividendYield !== undefined) lines.push(`- Dividend Yield: ${(data.dividendYield * (data.dividendYield < 1 ? 100 : 1)).toFixed(2)}%`)
  if (beta !== undefined) lines.push(`- Beta (5Y Monthly): ${beta.toFixed(2)}`)
  if (data.fiftyTwoWeekLow !== undefined && data.fiftyTwoWeekHigh !== undefined) lines.push(`- 52-Week Range: $${data.fiftyTwoWeekLow.toFixed(2)} - $${data.fiftyTwoWeekHigh.toFixed(2)}`)
  if (fiftyTwoWeekChangePercent !== undefined) {
    const pct = (fiftyTwoWeekChangePercent * (Math.abs(fiftyTwoWeekChangePercent) < 1 ? 100 : 1)).toFixed(2)
    lines.push(`- 52-Week Change: ${Number(pct) > 0 ? '+' : ''}${pct}%`)
  }
  if (avgVolume3Month !== undefined) lines.push(`- Volume / Avg Volume: ${avgVolume3Month.toLocaleString()} shares`)
  if (unavailable.length > 0) lines.push(`  (partially unavailable details: ${unavailable.join('; ')})`)
  return lines.join('\n')
}
