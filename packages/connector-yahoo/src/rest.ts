/**
 * Yahoo Finance v8 chart API 客户端（dsh-trading us 切片）。
 * @module @dshtrading/connector-yahoo/rest
 */
import type { InstrumentRef, Interval, Kline, KlineCapability, Ticker } from '@dshtrading/api'
import { DEFAULT_CONNECTOR_TIMEOUT_MS, TradingServiceError, fetchTextWithTimeout, parseIntervalMs } from '@dshtrading/api/connector-kit'

export { TradingServiceError }

const YAHOO_SYMBOL_PATTERN = /^[A-Z0-9^][A-Z0-9.\-^]{0,15}$/

export function normalizeYahooSymbol(symbol: string): string {
  if (typeof symbol !== 'string' || !symbol.trim()) {
    throw new TradingServiceError('TRADING_UNSUPPORTED_SYMBOL', 'Symbol must be a non-empty string, e.g. AAPL or BRK-B')
  }
  const normalized = symbol.trim().toUpperCase()
  if (!YAHOO_SYMBOL_PATTERN.test(normalized)) {
    throw new TradingServiceError(
      'TRADING_UNSUPPORTED_SYMBOL',
      `Symbol ${JSON.stringify(symbol)} is not a valid Yahoo Finance symbol (expected like AAPL / BRK-B / 7203.T)`,
    )
  }
  return normalized
}

const INTERVAL_TO_YAHOO: ReadonlyMap<Interval, string> = new Map([
  ['1m', '1m'], ['5m', '5m'], ['15m', '15m'], ['30m', '30m'],
  ['1h', '60m'], ['1d', '1d'], ['1w', '1wk'], ['1M', '1mo'],
])

export const INTERVAL_VOCABULARY: readonly string[] = [...INTERVAL_TO_YAHOO.keys()]
export const isSupportedInterval = (value: Interval): boolean => INTERVAL_TO_YAHOO.has(value)
export const YAHOO_KLINE_MAX_BARS = 2500
export const YAHOO_ONE_MINUTE_MAX_BARS = 2730

export function yahooKlineCapabilities(): KlineCapability[] {
  return [...INTERVAL_TO_YAHOO].map(([interval]) => ({
    interval, maxBars: interval === '1m' ? YAHOO_ONE_MINUTE_MAX_BARS : YAHOO_KLINE_MAX_BARS,
  }))
}

const US_SYMBOL_DIRECTORY_URLS = {
  nasdaqListed: 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt',
  otherListed: 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt',
} as const
const US_SYMBOL_DIRECTORY_TTL_MS = 6 * 60 * 60 * 1000

/**
 * Parse one pipe-delimited Nasdaq Trader symbol directory.
 *
 * Keeps only common/class shares and ETFs that are not flagged as test issues;
 * preferred shares (`$`), units/warrants/rights (`U`/`W`/`R` suffixes) and other
 * non-common lines are dropped. Dot-class tickers such as BRK.B become BRK-B.
 */
export function parseUsSymbolDirectory(text: string, testIssueIndex: number): InstrumentRef[] {
  const out: InstrumentRef[] = []
  const lines = String(text).split(/\r?\n/)
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    if (!line || line.startsWith('File Creation Time')) continue
    const cells = line.split('|')
    if (cells.length <= testIssueIndex) continue
    const rawSymbol = (cells[0] ?? '').trim()
    const name = (cells[1] ?? '').trim()
    if (!rawSymbol || rawSymbol.includes('$') || cells[testIssueIndex]?.trim() !== 'N') continue
    if (!/^[A-Z]{1,5}(?:\.[A-Z])?$/.test(rawSymbol)) continue
    // Dotted OTC/listed suffixes U/W/R are units, warrants and rights, not common/class shares.
    if (rawSymbol.includes('.') && ['U', 'W', 'R'].includes(rawSymbol.split('.')[1] as string)) continue
    out.push({
      symbol: rawSymbol.replace('.', '-'),
      ...(name ? { name } : {}),
      assetClass: 'equity',
    })
  }
  return out
}

const RANGE_BY_INTERVAL: ReadonlyMap<Interval, string> = new Map([
  ['1m', '7d'], ['5m', '1mo'], ['15m', '1mo'], ['30m', '1mo'],
  ['1h', '3mo'], ['1d', '3y'], ['1w', '5y'], ['1M', '10y'],
])

export interface YahooChartResult {
  meta: {
    currency?: string; regularMarketPrice?: number; regularMarketTime?: number
    regularMarketDayHigh?: number; regularMarketDayLow?: number; regularMarketVolume?: number
    regularMarketChangePercent?: number; chartPreviousClose?: number; previousClose?: number
    exchangeTimezoneName?: string; shortName?: string; longName?: string
  }
  timestamp: number[]
  indicators: {
    quote: Array<{ open?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null>; volume?: Array<number | null> }>
  }
}

export interface YahooChartEnvelope {
  chart: { error?: { code?: string; description?: string } | null; result?: YahooChartResult[] | null }
}

export function parseChartBars(result: YahooChartResult, interval: Interval): Kline[] {
  const quote = result.indicators.quote[0] ?? {}
  const periodMs = INTERVAL_TO_YAHOO.has(interval) ? parseIntervalMs(interval, 'Yahoo') : 86_400_000
  const bars: Kline[] = []
  for (let i = 0; i < result.timestamp.length; i++) {
    const close = quote.close?.[i]
    if (close == null) continue
    const openTime = result.timestamp[i]! * 1000
    bars.push({
      openTime, open: quote.open?.[i] ?? close, high: quote.high?.[i] ?? close,
      low: quote.low?.[i] ?? close, close, volume: quote.volume?.[i] ?? 0, closeTime: openTime + periodMs - 1,
    })
  }
  return bars
}

export interface YahooRestOptions {
  readonly baseUrl?: string
  readonly timeoutMs?: number
  readonly fetchImpl?: typeof fetch
  readonly userAgent?: string
}

export class YahooRestClient {
  readonly #baseUrl: string
  readonly #timeoutMs: number
  readonly #fetchImpl: typeof fetch
  readonly #userAgent: string
  #instrumentsCache: { fetchedAt: number; items: InstrumentRef[] } | undefined

  constructor(options: YahooRestOptions = {}) {
    this.#baseUrl = options.baseUrl ?? 'https://query1.finance.yahoo.com'
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_CONNECTOR_TIMEOUT_MS
    this.#fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.#userAgent = options.userAgent ?? 'Mozilla/5.0'
  }

  async #requestChart(symbol: string, interval: Interval, rangeOverride?: string, includePrePost = false): Promise<YahooChartResult> {
    const sym = normalizeYahooSymbol(symbol)
    const yInterval = INTERVAL_TO_YAHOO.get(interval)
    if (yInterval === undefined) {
      throw new TradingServiceError('TRADING_UNSUPPORTED_INTERVAL', `Yahoo klines: unsupported interval ${String(interval)} — supported: ${INTERVAL_VOCABULARY.join('/')}`)
    }
    const query = new URLSearchParams({ interval: yInterval, range: rangeOverride ?? RANGE_BY_INTERVAL.get(interval) ?? '1y' })
    if (includePrePost && interval !== '1d' && interval !== '1w' && interval !== '1M') {
      query.set('includePrePost', 'true')
    }
    const text = await fetchTextWithTimeout(`${this.#baseUrl}/v8/finance/chart/${encodeURIComponent(sym)}?${query}`, {
      provider: `Yahoo chart ${sym}`,
      fetchImpl: this.#fetchImpl,
      timeoutMs: this.#timeoutMs,
      headers: { accept: 'application/json', 'user-agent': this.#userAgent },
      mapStatusError: (status) => new TradingServiceError(
        status === 429 ? 'TRADING_RATE_LIMITED' : 'TRADING_EXCHANGE_ERROR',
        `Yahoo chart ${sym}: HTTP ${status}`,
      ),
    })
    let envelope: YahooChartEnvelope
    try { envelope = JSON.parse(text) as YahooChartEnvelope } catch (cause) {
      throw new TradingServiceError('TRADING_EXCHANGE_ERROR', `Yahoo chart ${sym}: response is not valid JSON`, cause)
    }
    if (envelope.chart.error) {
      throw new TradingServiceError('TRADING_EXCHANGE_ERROR', `Yahoo chart ${sym}: upstream error ${envelope.chart.error.code ?? ''} ${envelope.chart.error.description ?? ''}`.trim())
    }
    const result = envelope.chart.result?.[0]
    if (!result || !Array.isArray(result.timestamp) || result.timestamp.length === 0) {
      throw new TradingServiceError('TRADING_UNSUPPORTED_SYMBOL', `Yahoo chart ${sym}: no data rows (unknown/delisted symbol?)`)
    }
    return result
  }

  klineCapabilities(): readonly KlineCapability[] { return yahooKlineCapabilities() }

  async getKlines(symbol: string, interval: Interval, limit?: number, opts?: { includeExtended?: boolean }): Promise<Kline[]> {
    const sym = normalizeYahooSymbol(symbol)
    const bars = parseChartBars(await this.#requestChart(sym, interval, undefined, opts?.includeExtended === true), interval)
    if (bars.length === 0) throw new TradingServiceError('TRADING_EXCHANGE_ERROR', `Yahoo klines for ${sym}: no non-null bars in range`)
    return typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? bars.slice(-limit) : bars
  }

  async getTicker(symbol: string): Promise<Ticker> {
    const sym = normalizeYahooSymbol(symbol)
    const result = await this.#requestChart(sym, '1d', '1d')
    const bars = parseChartBars(result, '1d')
    const last = bars[bars.length - 1]
    const price = result.meta.regularMarketPrice ?? last?.close
    if (price === undefined) throw new TradingServiceError('TRADING_EXCHANGE_ERROR', `Yahoo ticker for ${sym}: no price in meta and no bars`)
    const prevClose = result.meta.chartPreviousClose ?? result.meta.previousClose ?? (bars.length >= 2 ? bars[bars.length - 2]?.close : undefined)
    const changePercent = typeof result.meta.regularMarketChangePercent === 'number'
      ? result.meta.regularMarketChangePercent
      : (prevClose !== undefined && prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : undefined)
    const timestamp = result.meta.regularMarketTime != null ? result.meta.regularMarketTime * 1000 : last?.closeTime
    if (timestamp === undefined) throw new TradingServiceError('TRADING_EXCHANGE_ERROR', `Yahoo ticker for ${sym}: no timestamp in meta and no bars`)
    const name = result.meta.shortName ?? result.meta.longName
    const volume = result.meta.regularMarketVolume ?? last?.volume
    return {
      symbol: sym, ...(name ? { name } : {}), price, timestamp,
      ...(volume !== undefined ? { volume } : {}),
      ...(prevClose !== undefined ? { prevClose } : {}),
      ...(changePercent !== undefined ? { changePercent } : {}),
    }
  }

  /**
   * US-listed common/class shares and ETFs from Nasdaq Trader's public symbol
   * directories, cached for six hours. Used by instruments_search to supplement
   * the router's curated catalog (the Yahoo chart API itself has no listing endpoint).
   */
  async listInstruments(): Promise<InstrumentRef[]> {
    const now = Date.now()
    if (this.#instrumentsCache && now - this.#instrumentsCache.fetchedAt < US_SYMBOL_DIRECTORY_TTL_MS) return this.#instrumentsCache.items
    const load = async (url: string, label: string, testIssueIndex: number): Promise<InstrumentRef[]> => {
      const text = await fetchTextWithTimeout(url, {
        provider: `Yahoo/US instrument directory (${label})`,
        fetchImpl: this.#fetchImpl,
        timeoutMs: this.#timeoutMs,
        headers: {
          accept: 'text/plain',
          'user-agent': this.#userAgent,
        },
      })
      return parseUsSymbolDirectory(text, testIssueIndex)
    }
    const results = await Promise.allSettled([
      load(US_SYMBOL_DIRECTORY_URLS.nasdaqListed, 'nasdaqlisted', 3),
      load(US_SYMBOL_DIRECTORY_URLS.otherListed, 'otherlisted', 6),
    ])
    const lists = results.filter((r): r is PromiseFulfilledResult<InstrumentRef[]> => r.status === 'fulfilled').map(r => r.value)
    if (lists.length === 0) {
      const firstFailure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
      const reason = firstFailure?.reason instanceof Error ? firstFailure.reason.message : String(firstFailure?.reason ?? 'unknown error')
      throw new TradingServiceError('TRADING_EXCHANGE_ERROR', `Yahoo/US instrument directory unavailable: ${reason}`)
    }
    const bySymbol = new Map<string, InstrumentRef>()
    for (const item of lists.flat()) if (!bySymbol.has(item.symbol)) bySymbol.set(item.symbol, item)
    const items = [...bySymbol.values()].sort((a, b) => a.symbol.localeCompare(b.symbol))
    this.#instrumentsCache = { fetchedAt: now, items }
    return items
  }
}
