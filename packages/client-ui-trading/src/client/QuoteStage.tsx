/**
 * Single-symbol quote stage (middle pane quote view): header, stats, interval toolbar,
 * TvChart + indicator picker/editors, range stats, derivatives/fundamentals/news/announcements tabs,
 * orderbook/order sidebar, quick indicator bar, and market status bar.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react'
import {
  BridgeError, fetchKlines, fetchKlinesFrom, fetchTickers, fetchDerivatives, fetchDerivativesHistory, fetchOrderbook, fetchRecentTrades,
  fetchTradePositions, fetchTradeBalances, fetchTradeOpenOrders, fetchTradeFills, placeGuiOrder,
  fetchSouthboundHoldings, fetchActiveBuy, fetchEtfRescue, fetchFloatChipConcentration, fetchNews, fetchCustomStrategies, fetchStrategyTombstones, subscribeTradingEvents,
  type ClientNewsItem, type TradeRowsReason,
} from './api.ts'
import {
  applyStrategyManagement, strategyParadigms, validateCustomStrategy,
  type CustomStrategyRecord, type StrategyDefinition,
} from '@dshtrading/strategies'
import { setHoldingsPanelOpen } from './holdings-store.ts'
import { tradeModeStore, writeTradeMode } from './trade-mode-store.ts'
import { createOrderIntentTracker, submitGuiOrder, type GuiApprovalContextProps, type OrderIntentTracker } from './gui-approval.ts'
import { TvChart, toBar, type ChartKnowledgeMarkerInput, type ChartSignalMarkerInput, type MarkerHoverInfo, type TvBar } from './TvChart.tsx'
import { IndicatorHelpButton, buildIndicatorHelpContent, type IndicatorHelpContent } from './IndicatorHelpButton.tsx'
import { FundamentalsStage } from './FundamentalsStage.tsx'
import { DerivativesPane } from './DerivativesPane.tsx'
import { DerivativesStage } from './DerivativesStage.tsx'
import { OrderbookPane } from './OrderbookPane.tsx'
import { OrderPanel } from './OrderPanel.tsx'
import { paperTradingStore } from './paper-trading-store.ts'
import { computeRangeStats } from './range-stats.ts'
import { readoutItems } from './indicator-readout.ts'
import {
  KDAS_ID, KDAS_MENU_TARGET, formatKdasDay, kdasAnchorSourceDay, kdasOutputKey, kdasSlots, utcDayNum, openKdasContextMenu,
} from './kdas-menu.ts'
import { IconChevronDown, IconIndicators } from './icons.tsx'
import type { MarketLocaleKey } from './contract.ts'
import {
  INTRADAY_INTERVALS, changePercent, directionColor, fmtChange, fmtClock, fmtCompact, fmtPercent, fmtPrice, scaleLocaleOf,
} from './format.ts'
import { indicators, isCustomIndicator } from './indicator-registry.ts'
import { customIndicatorLoader, type IndicatorLoadFailure } from './indicator-load.ts'
import { isTradFiPerp, resolveAssetClass, rowForm } from './instrument-meta.ts'
import type { IndicatorDefinition, IndicatorInstance, IndicatorMarketScope } from '@dshtrading/indicators'
import { effectiveInstanceParams, effectiveMarketScope, isInstanceVisibleOn, symbolScopeKey } from '@dshtrading/indicators'
import { auxEmptyNoticeKey, requiredAuxKeys } from './aux-series.ts'
import { useAuxSeries } from './useAuxSeries.ts'
import { availableDefinitions, dispatchIndicatorGroups } from './indicator-dispatch.ts'
import { defaultScopeEntries } from './indicator-defaults.ts'
import { ensureMarketProviders, useMarketCapabilities, useMarketProviders } from './market-providers.ts'
import { useDarkTheme } from './theme-mode.ts'
import {
  FIVE_DAY_DEFAULT_DAYS, FIVE_DAY_INTERVAL, FIVE_DAY_KLINE_LIMIT, FIVE_DAY_LEGEND_TIERS, FIVE_DAY_RESYNC_MS,
  chartIntervals, clampFiveDayDays, fiveDayCapability, fiveDayTickerProvider, fiveDayVolumeColor,
  rememberableInterval, tickerBarMergeable, toFiveDayBars, type FiveDayTier,
} from './five-day-series.ts'
import { MARKET_TAB_KEY } from './market-vocab.ts'
import { SCOPE_MARKETS, normalizeMarketScope, selectApplicableInstances, supportedIntervals } from './indicator-scope.ts'
import type { SelectionState } from './store.ts'
import type { ChartState } from './chart-state.ts'
import type { AccountBalance, DerivativesData, DerivativesHistory, Kline, MarketId, Order, Orderbook, Position, Ticker, TradeFill, TradeTick } from './types.ts'
import { colorModeStore, type ColorMode } from './color-mode.ts'
import { MARKET_INDICES, getMarketSessionStatus, type MarketIndexDef } from './market-status.ts'
import { restoreFormingBar, withTickerBar, type TickerSnapshot } from './ticker-bar.ts'
import { usePoll } from './usePoll.ts'
import { residentPollMs } from './quote-budget.ts'
import { SignalSettings } from './SignalSettings.tsx'
import { evaluateSignalRules, isLastBarForming } from './signal-rules.ts'
import { signalRulesStore } from './signal-rules-store.ts'
import { signalConfigStore } from './signal-strategy-store.ts'
import { evaluateStrategySignals, evaluateStrategySignalsSync, type StrategySignalEvaluation } from './signal-strategy-eval.ts'
import { requestStageView } from './stage-navigation.ts'
import { readJson, writeJson } from './store.ts'
import { intradayCandidates, intradayRequest } from './intraday-series.ts'
import { MARKET_TIMEZONE, marketLocalDay } from './market-time.ts'
import {
  INTRADAY_VIEW_INTERVAL, buildIntradayWhitespace, computeIntradayVwap, intradaySessionBreaks, selectIntradayKlines,
} from './multi-quote-intraday.ts'
import { NewsFeedPane } from './NewsFeedPane.tsx'
import { MarkerTooltip } from './MarkerTooltip.tsx'
import { createMarkerStateStore } from './marker-state.ts'
import { isAnnouncementSource } from './news-source.ts'
import { INTERVAL_LOCALE_KEY, deriveFiveDaySlice, resolveDisplayName } from './chart-shared.ts'
import { indicatorOutputLabel, indicatorParamLabel, indicatorTitle, localizeIndicatorTooltip } from './indicator-locale.ts'
import { cx, readBoolFlag, useEscapeKey, writeBoolFlag } from './ui-kit.tsx'
import css from './quote-stage.module.css'

const INTERVAL_KEY_PREFIX = 'dshtrading.interval.'
const KDAS_LINE_FALLBACK = '#8e95a3'
const ORDERBOOK_OPEN_KEY = 'dshtrading.orderbook.open'
const TRADE_DESK_OPEN_KEY = 'dshtrading.tradeDesk.open'
const EXTENDED_HOURS_KEY = 'dshtrading.chart.extendedHours'
const TICKER_POLL_MS = 5000
const KLINE_RESYNC_MS = 30000
const DERIVATIVES_POLL_MS = 30000
const DERIVATIVES_HISTORY_POLL_MS = 300000
const ORDERBOOK_POLL_MS = 4000
const TRADE_DESK_POLL_MS = 15000
const NEWS_POLL_MS = 60000
const DAILY_LIMIT = 800
const STRATEGY_STORE_KEY = 'dshtrading.strategy.v1'
const SIGNAL_CONFIG_SYNC_EVENT = 'dshtrading:signal-config-sync'
const STRATEGY_VIEW_SYNC_EVENT = 'dshtrading:strategy-view-sync'
const STRATEGY_STAGE_VIEW_ID = 'strategy'
const klineLimit = (market: MarketId): number => (market === 'crypto' ? 300 : 500)
const TERMINAL_INTRADAY_CODES = new Set(['TRADING_SYMBOL_NOT_FOUND', 'TRADING_UNSUPPORTED_SYMBOL', 'TRADING_RATE_LIMITED'])
const isTerminalIntradayError = (error: unknown): boolean =>
  error instanceof BridgeError && (error.status === 401 || error.status === 403 || (error.code !== undefined && TERMINAL_INTRADAY_CODES.has(error.code)))

const RATIO_TIER_KEY: Record<FiveDayTier, MarketLocaleKey> = {
  lt1: 'volumeRatio.tier.lt1', lt2: 'volumeRatio.tier.lt2', lt3: 'volumeRatio.tier.lt3',
  gte3: 'volumeRatio.tier.gte3', baseline: 'volumeRatio.tier.baseline', noPrior: 'volumeRatio.tier.noPrior',
}
const VALID_MARKETS = new Set<string>(['crypto', 'us', 'cn', 'hk', 'futures', 'global'])
const TAB_WRAP_STYLE = { flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' as const }

export type Translate = (key: MarketLocaleKey, params?: Record<string, unknown>) => string
export type UseStoreState<TState> = <TSelected>(selector: (state: TState) => TSelected) => TSelected

export function resolveReadoutPrevClose(
  seriesKlines: readonly Kline[] | null,
  readoutIndex: number | null,
  officialPrevClose: number | undefined,
): number | undefined {
  if (seriesKlines === null || readoutIndex === null) return officialPrevClose
  if (readoutIndex <= 0) return undefined
  return readoutIndex >= seriesKlines.length - 1 ? officialPrevClose : seriesKlines[readoutIndex - 1]?.close
}

export function aggregateKnowledgeMarkers(
  newsItems: readonly ClientNewsItem[] | null | undefined,
  bars: readonly TvBar[],
  t: Translate,
): readonly ChartKnowledgeMarkerInput[] | undefined {
  if (!newsItems || newsItems.length === 0 || bars.length === 0) return undefined
  const announcements = newsItems.filter(it => isAnnouncementSource(it.source))
  if (announcements.length === 0) return undefined
  const barStep = bars.length > 1 ? Math.abs((bars[bars.length - 1]?.time ?? 0) - (bars[0]?.time ?? 0)) / (bars.length - 1) : 86400
  const tolerance = Math.max(barStep * 0.8, 43200)
  const barMap = new Map<number, { title: string; count: number; url: string }>()
  for (const item of announcements) {
    const ts = Math.floor(new Date(item.publishedAt).getTime() / 1000)
    if (Number.isNaN(ts)) continue
    let best: number | null = null
    let minDiff = Infinity
    for (const bar of bars) {
      const diff = Math.abs(bar.time - ts)
      if (diff < minDiff && diff <= tolerance) { minDiff = diff; best = bar.time }
    }
    if (best !== null) {
      const cur = barMap.get(best)
      if (cur) cur.count += 1
      else barMap.set(best, { title: item.title, count: 1, url: item.url })
    }
  }
  const markers = [...barMap.entries()].map(([time, info]) => ({
    time, cardId: info.url, credibility: 'high' as const,
    title: info.count > 1 ? t('marker.knowledge.batched', { title: info.title, count: String(info.count) }) : info.title,
  }))
  return markers.length > 0 ? markers : undefined
}

const subscribeIndicatorLoad = (listener: () => void): (() => void) => customIndicatorLoader.subscribe(listener)
const readIndicatorLoadFailure = (): IndicatorLoadFailure | null => customIndicatorLoader.failure()

export interface QuoteStageProps extends GuiApprovalContextProps {
  t: Translate
  useSelection: UseStoreState<SelectionState>
  useChart: UseStoreState<ChartState>
  toggleIndicator: (id: string) => void
  setIndicatorParams: (id: string, params: Record<string, number>, scopeKey?: string) => void
  clearIndicatorSymbolParams?: (id: string, scopeKey: string) => void
  setIndicatorVisible: (id: string, visible: boolean, scopeKey?: string) => void
  setIndicatorScope: (id: string, market: MarketId, scope: IndicatorMarketScope | undefined) => void
  removeIndicator: (id: string) => void
  deleteIndicator: (id: string) => Promise<boolean>
}

function inferMarketFromSymbol(symbol?: string): MarketId | undefined {
  if (!symbol) return undefined
  const s = symbol.toUpperCase()
  if (s.endsWith('.SH') || s.endsWith('.SZ') || /^\d{6}$/.test(s)) return 'cn'
  if (/^[A-Z]{1,3}\d{2,4}(\.(SHF|DCE|CZC|INE|GFE|CFE))?$/.test(s)) return 'futures'
  if (s.endsWith('.HK') || /^\d{5}$/.test(s)) return 'hk'
  if (s.includes('USDT') || s.includes('BTC') || s.includes('ETH')) return 'crypto'
  return 'us'
}

type StageTab = 'chart' | 'derivatives' | 'fundamentals' | 'news' | 'announcements'

export function QuoteStage({
  t, useSelection, useChart, toggleIndicator, setIndicatorParams, clearIndicatorSymbolParams,
  setIndicatorVisible, setIndicatorScope, removeIndicator, deleteIndicator, guiSessionId,
}: QuoteStageProps) {
  const instrument = useSelection(value => value.instrument)
  const market: MarketId | undefined = instrument?.market && VALID_MARKETS.has(instrument.market)
    ? (instrument.market as MarketId)
    : inferMarketFromSymbol(instrument?.symbol)
  const symbol = instrument?.symbol
  const activeMarket: MarketId = market ?? 'crypto'

  const colorMode = useSyncExternalStore(colorModeStore.subscribe, colorModeStore.getSnapshot)
  const dark = useDarkTheme()
  const providers = useMarketProviders()
  const capabilities = useMarketCapabilities()
  const fiveDayCap = fiveDayCapability(activeMarket, capabilities[activeMarket])
  useEffect(() => { void ensureMarketProviders() }, [])
  const numLocale = scaleLocaleOf(t)
  const formatOutputLabel = useCallback((k: string) => indicatorOutputLabel(k, t), [t])

  const instances = useChart(state => state.instances)
  const visibleInstances = useMemo(
    () => instances.filter(inst => isInstanceVisibleOn(inst, market, symbol)),
    [instances, market, symbol],
  )
  const toggleIndicatorVisible = (id: string): void => {
    const raw = instances.find(c => c.id === id)
    if (market === undefined || symbol === undefined) { toggleIndicator(id); return }
    const scopeKey = symbolScopeKey(market, symbol)
    if (raw !== undefined && isInstanceVisibleOn(raw, market, symbol)) setIndicatorVisible(id, false, scopeKey)
    else if (raw !== undefined) setIndicatorVisible(id, true, scopeKey)
    else {
      toggleIndicator(id)
      for (const entry of defaultScopeEntries(indicators.get(id))) setIndicatorScope(id, entry.market, entry.scope)
    }
  }
  const rosterVersion = useSyncExternalStore(indicators.subscribe, indicators.getVersion)
  const indicatorLoadFailure = useSyncExternalStore(subscribeIndicatorLoad, readIndicatorLoadFailure)

  const [chartInterval, setIntervalFor] = useState<string>(() => (market === undefined ? '1d' : readInterval(market)))
  const isIntradayView = chartInterval === INTRADAY_VIEW_INTERVAL
  const [daily, setDaily] = useState<Kline[] | null>(null)
  const [klines, setKlines] = useState<Kline[] | null>(null)
  const [klinesInterval, setKlinesInterval] = useState<string | null>(null)
  const [klinesProvider, setKlinesProvider] = useState<string | undefined>(undefined)
  const [intradayStepMin, setIntradayStepMin] = useState<1 | 5>(1)
  const intradayGranularityRef = useRef<'1m' | '5m' | undefined>(undefined)
  const [kError, setKError] = useState<string | null>(null)
  const [ticker, setTicker] = useState<Ticker | null>(null)
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editingIndicator, setEditingIndicator] = useState<string | null>(null)
  const applicableInstances = useMemo(() => {
    const selected = selectApplicableInstances(visibleInstances, market, chartInterval)
    // Intraday mode mirrors Multi-Chart: the price pane is a clean area chart with
    // VWAP only; candle-oriented main-pane overlays are suppressed, sub-pane
    // indicators remain available.
    return isIntradayView ? selected.filter(inst => indicators.get(inst.id)?.pane !== 'main') : selected
  }, [visibleInstances, market, chartInterval, isIntradayView])
  const chartBoxRef = useRef<HTMLDivElement | null>(null)
  const [stageTab, setStageTab] = useState<StageTab>('chart')
  const viewTab: StageTab = (stageTab === 'derivatives' && market !== 'crypto') || (stageTab === 'fundamentals' && market === 'crypto') ? 'chart' : stageTab
  const [derivatives, setDerivatives] = useState<DerivativesData | null>(null)
  const [derivativesHistory, setDerivativesHistory] = useState<DerivativesHistory | null>(null)
  const [derivativesHistoryLoaded, setDerivativesHistoryLoaded] = useState(false)
  const [orderbookOpen, setOrderbookOpen] = useState<boolean>(() => readBoolFlag(ORDERBOOK_OPEN_KEY))
  const [extendedHours, setExtendedHours] = useState<boolean>(() => readBoolFlag(EXTENDED_HOURS_KEY))
  const extendedHoursRef = useRef<boolean>(extendedHours)
  extendedHoursRef.current = extendedHours
  const [orderbook, setOrderbook] = useState<Orderbook | null>(null)
  const [orderbookLoading, setOrderbookLoading] = useState(false)
  const [trades, setTrades] = useState<TradeTick[] | null>(null)
  const [tradeDeskOpen, setTradeDeskOpen] = useState<boolean>(() => readBoolFlag(TRADE_DESK_OPEN_KEY))
  const [tradePositions, setTradePositions] = useState<Position[] | null>(null)
  const [tradeBalances, setTradeBalances] = useState<AccountBalance[] | null>(null)
  const [, setTradeOrders] = useState<Order[] | null>(null)
  const [, setTradeFills] = useState<TradeFill[] | null>(null)
  const [, setTradeDataReason] = useState<TradeRowsReason>('unavailable')
  const [, setBalancesDataReason] = useState<TradeRowsReason>('unavailable')
  const tradeMode = useSyncExternalStore(tradeModeStore.subscribe, tradeModeStore.getSnapshot)

  const [paperTick, setPaperTick] = useState(0)
  useEffect(() => paperTradingStore.subscribe(() => setPaperTick(n => n + 1)), [])
  void paperTick

  const handleToggleTradeMode = (mode: 'live' | 'paper') => {
    writeTradeMode(mode)
    if (mode === 'paper' && !tradeDeskOpen) { setTradeDeskOpen(true); writeBoolFlag(TRADE_DESK_OPEN_KEY, true) }
  }

  useEffect(() => {
    if (ticker?.price && symbol) paperTradingStore.updatePrices({ [symbol]: ticker.price })
  }, [ticker?.price, symbol])

  const activePositions = tradeMode === 'paper' ? paperTradingStore.getPositions() : tradePositions
  const activeBalances = tradeMode === 'paper' ? paperTradingStore.getBalances() : tradeBalances
  const paperCash = paperTradingStore.getAccount().cash
  const currentPositionSize = useMemo(
    () => (symbol ? (activePositions ?? []).find(p => p.symbol.toUpperCase() === symbol.toUpperCase() && p.side === 'long')?.size ?? 0 : 0),
    [symbol, activePositions],
  )
  const availableCash = useMemo(() => {
    if (tradeMode === 'paper') return paperCash
    if (!activeBalances || activeBalances.length === 0) return 0
    const targetAsset = activeMarket === 'crypto' ? 'USDT' : activeMarket === 'us' ? 'USD' : activeMarket === 'hk' ? 'HKD' : 'CNY'
    const found = activeBalances.find(b => b.asset.toUpperCase() === targetAsset)
      ?? activeBalances.find(b => /USD|USDT|CNY|HKD|CASH/i.test(b.asset))
      ?? activeBalances[0]
    return found ? found.free : 0
  }, [tradeMode, paperCash, activeBalances, activeMarket])

  const [rangeMode, setRangeMode] = useState(false)
  const [rangeSelection, setRangeSelection] = useState<{ start: number; end: number } | null>(null)
  const markerTexts = useMemo(() => ({ entry: t('trade.buy'), exit: t('trade.sell') }), [t])
  const [newsItems, setNewsItems] = useState<ClientNewsItem[] | null>(null)
  const [newsUnavailable, setNewsUnavailable] = useState<string[]>([])
  const [markerStore] = useState(() => createMarkerStateStore())
  const markerState = useSyncExternalStore(markerStore.subscribe, markerStore.getSnapshot)
  const [signalStore] = useState(() => signalRulesStore())
  const signalRules = useSyncExternalStore(signalStore.subscribe, signalStore.getSnapshot)
  const [signalModeStore] = useState(() => signalConfigStore())
  const signalConfig = useSyncExternalStore(signalModeStore.subscribe, signalModeStore.getSnapshot)
  const [strategyRoster, setStrategyRoster] = useState<{
    readonly list: readonly StrategyDefinition[]
    readonly recordById: ReadonlyMap<string, CustomStrategyRecord>
  }>(() => ({ list: [...strategyParadigms], recordById: new Map() }))
  const [strategyEvalState, setStrategyEvalState] = useState<StrategySignalEvaluation | null>(null)
  const [signalPanelOpen, setSignalPanelOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    let generation = 0
    const loadStrategies = async (): Promise<void> => {
      const gen = ++generation
      try {
        const [raw, deleted] = await Promise.all([fetchCustomStrategies(), fetchStrategyTombstones()])
        if (cancelled || gen !== generation) return
        const records = Array.isArray(raw) ? raw : []
        const tombstones = Array.isArray(deleted) ? deleted : []
        // validateCustomStrategy is async (it trial-runs each custom strategy via workerComputeRunner).
        const validated = await Promise.all(records.map(rec => validateCustomStrategy(rec).catch(() => ({ ok: false as const, reason: 'validation error' }))))
        if (cancelled || gen !== generation) return
        const customDefs: StrategyDefinition[] = []
        const recordById = new Map<string, CustomStrategyRecord>()
        for (const checked of validated) {
          if (checked.ok) {
            customDefs.push(checked.definition)
            recordById.set(checked.definition.id, checked.record)
          }
        }
        setStrategyRoster({
          list: applyStrategyManagement(strategyParadigms, customDefs, tombstones),
          recordById,
        })
      } catch {
        // Built-in strategies remain selectable even when custom roster cannot load.
      }
    }
    void loadStrategies()
    const unsub = subscribeTradingEvents({ strategies: () => { void loadStrategies() } })
    return () => { cancelled = true; unsub() }
  }, [])

  useEffect(() => {
    // Re-sync from localStorage on every mount in case StrategyView wrote a
    // newer strategy selection while QuoteStage was unmounted.
    signalModeStore.reload()
    if (typeof window === 'undefined') return
    const onSignalSync = (event: Event): void => {
      const detail = (event as CustomEvent<{ strategyId?: string; params?: Record<string, number> }>).detail
      if (!detail || typeof detail.strategyId !== 'string' || !detail.strategyId) return
      signalModeStore.applyStrategy(detail.strategyId, detail.params ?? {})
      if (!markerStore.getSnapshot().showSignals) markerStore.toggleSignals()
    }
    window.addEventListener(SIGNAL_CONFIG_SYNC_EVENT, onSignalSync)
    return () => { window.removeEventListener(SIGNAL_CONFIG_SYNC_EVENT, onSignalSync) }
  }, [signalModeStore, markerStore])
  const [markerHover, setMarkerHover] = useState<MarkerHoverInfo | null>(null)
  const [indexTickers, setIndexTickers] = useState<Record<string, Ticker>>({})
  const indexDefs = MARKET_INDICES[activeMarket] ?? []

  usePoll(async () => {
    if (indexDefs.length === 0) return
    try {
      const symbols = indexDefs.map(d => d.symbol)
      const outcome = await fetchTickers(activeMarket, symbols)
      const next: Record<string, Ticker> = {}
      for (const sym of symbols) { const r = outcome[sym]; if (r?.ok) next[sym] = r.ticker }
      setIndexTickers(next)
    } catch { /* retry next tick */ }
  }, residentPollMs(activeMarket, TICKER_POLL_MS), [activeMarket])

  useEffect(() => { if (market !== undefined) setIntervalFor(readInterval(market)) }, [market])
  useEffect(() => { intradayGranularityRef.current = undefined }, [market, symbol, chartInterval])
  useEffect(() => {
    if (chartInterval === FIVE_DAY_INTERVAL && fiveDayCap === 'no') {
      setIntervalFor('1d')
      writeInterval(activeMarket, '1d')
    }
  }, [chartInterval, fiveDayCap, activeMarket])

  const barSourceRef = useRef<string | undefined>(undefined)
  const barIntervalRef = useRef<string | null>(null)
  const lastTickerRef = useRef<TickerSnapshot | null>(null)
  const requestRef = useRef('')

  usePoll(async () => {
    if (!market || !symbol) return
    if (chartInterval === FIVE_DAY_INTERVAL && fiveDayCap !== 'yes') return
    const request = `${market}:${symbol}:${chartInterval}`
    requestRef.current = request
    const useExtended = market === 'us' && extendedHours
    try {
      if (chartInterval === INTRADAY_VIEW_INTERVAL) {
        // Single-session view, same contract as a Multi-Chart cell: try 1m first,
        // fall back to 5m when the routed connector cannot serve 1m, then keep only
        // the bars belonging to the latest trading day in the market's timezone.
        const preferred = intradayGranularityRef.current
        const allCandidates = intradayCandidates(market)
        const order = preferred !== undefined ? [preferred, ...allCandidates.filter(iv => iv !== preferred)] : [...allCandidates]
        let fetched: Kline[] | null = null
        let usedInterval: '1m' | '5m' = order[0] ?? '1m'
        let lastErr: unknown = null
        for (const iv of order) {
          try {
            const req = intradayRequest(market, iv)
            const reqLimit = useExtended ? (iv === '1m' ? 1000 : 400) : req.limit
            const raw = await fetchKlines(market, symbol, req.interval, reqLimit, useExtended)
            if (requestRef.current !== request) return
            fetched = selectIntradayKlines(market, raw)
            usedInterval = iv
            intradayGranularityRef.current = iv
            break
          } catch (error) {
            if (requestRef.current !== request) return
            if (isTerminalIntradayError(error)) throw error
            lastErr = error
          }
        }
        if (requestRef.current !== request) return
        if (fetched === null && lastErr !== null) throw lastErr
        setKlines(fetched ?? [])
        setIntradayStepMin(usedInterval === '5m' ? 5 : 1)
        setKlinesInterval(INTRADAY_VIEW_INTERVAL)
        setKlinesProvider(undefined)
        setKError(null)
        return
      }
      const page = chartInterval === FIVE_DAY_INTERVAL ? await fetchKlinesFrom(market, symbol, '1m', FIVE_DAY_KLINE_LIMIT, useExtended) : undefined
      const rows = page !== undefined
        ? toFiveDayBars(market, page.klines).map(b => b.kline)
        : await fetchKlines(market, symbol, chartInterval, chartInterval === '1d' ? DAILY_LIMIT : klineLimit(market), useExtended)
      if (requestRef.current !== request) return
      const lastRow = rows[rows.length - 1]
      const staleTickerForExtended = useExtended && lastRow !== undefined && lastTickerRef.current !== null
        && lastTickerRef.current.ticker.timestamp > 0 && lastTickerRef.current.ticker.timestamp < lastRow.openTime
      setKlines(prev => (staleTickerForExtended
        ? rows
        : restoreFormingBar(rows, prev ?? [], lastTickerRef.current, barSourceRef.current, { market, interval: chartInterval })))
      if (chartInterval === '1d') setDaily(rows)
      setKlinesInterval(chartInterval)
      setKlinesProvider(page?.provider)
      setKError(null)
    } catch (error) {
      if (requestRef.current !== request) return
      setKError(String((error as { message?: string })?.message ?? error))
    }
  }, residentPollMs(market, chartInterval === FIVE_DAY_INTERVAL ? FIVE_DAY_RESYNC_MS : KLINE_RESYNC_MS), [market, symbol, chartInterval, fiveDayCap, extendedHours])

  useEffect(() => {
    if (!market || !symbol || chartInterval === '1d') return
    let cancelled = false
    fetchKlines(market, symbol, '1d', DAILY_LIMIT).then(rows => { if (!cancelled) setDaily(rows) }).catch(() => {})
    return () => { cancelled = true }
  }, [market, symbol, chartInterval])

  const auxKeys = requiredAuxKeys(applicableInstances, market, id => indicators.get(id))
  const auxState = useAuxSeries(market, symbol, auxKeys, fetchSouthboundHoldings, fetchActiveBuy, fetchEtfRescue, fetchFloatChipConcentration)

  const derivativesRequestRef = useRef('')
  usePoll(async () => {
    if (market !== 'crypto' || symbol === undefined) return
    const req = `${market}:${symbol}`
    derivativesRequestRef.current = req
    const data = await fetchDerivatives(market, symbol)
    if (derivativesRequestRef.current === req) setDerivatives(data)
  }, DERIVATIVES_POLL_MS, [market, symbol])

  const derivativesHistoryRequestRef = useRef('')
  usePoll(async () => {
    if (stageTab !== 'derivatives' || market !== 'crypto' || symbol === undefined) return
    const req = `${market}:${symbol}`
    derivativesHistoryRequestRef.current = req
    const history = await fetchDerivativesHistory(market, symbol)
    if (derivativesHistoryRequestRef.current !== req) return
    setDerivativesHistory(history)
    setDerivativesHistoryLoaded(true)
  }, DERIVATIVES_HISTORY_POLL_MS, [stageTab, market, symbol])

  usePoll(async () => {
    if (!orderbookOpen || stageTab !== 'chart' || market === undefined || symbol === undefined) return
    setOrderbookLoading(true)
    try {
      const [book, recentTrades] = await Promise.all([fetchOrderbook(market, symbol), fetchRecentTrades(market, symbol, 50)])
      setOrderbook(book)
      setTrades(recentTrades)
    } finally { setOrderbookLoading(false) }
  }, ORDERBOOK_POLL_MS, [orderbookOpen, stageTab, market, symbol])

  const refreshTradeDesk = async (m: MarketId = activeMarket) => {
    const [pos, bal, ord, fil] = await Promise.all([
      fetchTradePositions(m), fetchTradeBalances(m), fetchTradeOpenOrders(m), fetchTradeFills(m),
    ])
    setTradePositions(pos.rows); setTradeDataReason(pos.reason)
    setTradeBalances(bal.rows); setBalancesDataReason(bal.reason)
    setTradeOrders(ord.rows); setTradeFills(fil.rows)
  }
  usePoll(async () => {
    if (stageTab !== 'chart' || (!tradeDeskOpen && tradeMode !== 'live')) return
    await refreshTradeDesk(activeMarket)
  }, TRADE_DESK_POLL_MS, [stageTab, activeMarket, tradeDeskOpen, tradeMode])

  const orderIntentRef = useRef<OrderIntentTracker | null>(null)
  const onSubmitGuiOrder = async (input: Parameters<typeof placeGuiOrder>[1]): Promise<Awaited<ReturnType<typeof placeGuiOrder>>> => {
    if (tradeMode === 'paper') {
      try {
        const order = paperTradingStore.placeOrder({
          symbol: input.symbol, side: input.side, type: input.type, quantity: input.quantity,
          ...(input.price !== undefined ? { price: input.price } : {}),
          currentPrice: ticker?.price ?? 0, market: activeMarket,
        })
        setHoldingsPanelOpen(true)
        return { order }
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) }
      }
    }
    orderIntentRef.current ??= createOrderIntentTracker()
    const res = await submitGuiOrder({
      market: activeMarket, input, sessionId: guiSessionId?.(), tracker: orderIntentRef.current, place: placeGuiOrder,
    })
    if (res.order) { setHoldingsPanelOpen(true); void refreshTradeDesk(activeMarket) }
    return res
  }

  useEffect(() => {
    if ((stageTab === 'derivatives' && market !== 'crypto') || (stageTab === 'fundamentals' && market === 'crypto')) setStageTab('chart')
  }, [stageTab, market])

  useEffect(() => {
    setKlines(null); setKlinesInterval(null); setKlinesProvider(undefined); lastTickerRef.current = null
    setDaily(null); setTicker(null); setHoverIndex(null); setKError(null)
    setDerivatives(null); setDerivativesHistory(null); setDerivativesHistoryLoaded(false)
    setOrderbook(null); setTrades(null); setNewsItems(null); setNewsUnavailable([]); setMarkerHover(null)
  }, [market, symbol])

  const activeProvider = market === undefined ? undefined : providers[market]
  barSourceRef.current = klinesInterval === FIVE_DAY_INTERVAL ? (klinesProvider ?? activeProvider) : activeProvider
  barIntervalRef.current = isIntradayView ? (intradayStepMin === 5 ? '5m' : '1m') : klinesInterval

  usePoll(async () => {
    if (market === undefined || symbol === undefined) return
    const active = providers[market]
    const requestProvider = fiveDayTickerProvider(klinesInterval === FIVE_DAY_INTERVAL ? klinesProvider : undefined, active)
    try {
      const result = (await fetchTickers(market, [symbol], requestProvider))[symbol]
      if (result?.ok) {
        const tickerSource = requestProvider ?? active
        lastTickerRef.current = { ticker: result.ticker, source: tickerSource }
        setTicker(result.ticker)
        if (!tickerBarMergeable(barSourceRef.current, tickerSource)) return
        setKlines(prev => {
          if (prev === null) return prev
          const last = prev[prev.length - 1]
          if (market === 'us' && extendedHoursRef.current && last !== undefined
            && barIntervalRef.current !== '1d' && barIntervalRef.current !== '1w' && barIntervalRef.current !== '1M'
            && result.ticker.timestamp > 0 && result.ticker.timestamp < last.openTime) return prev
          if (isIntradayView) {
            const tz = MARKET_TIMEZONE[market]
            // Never push a new session's (or weekend's) ticker into the last
            // completed session's intraday line before the next resync.
            if (tz !== null && result.ticker.timestamp > 0 && last !== undefined
              && marketLocalDay(tz, result.ticker.timestamp) !== marketLocalDay(tz, last.openTime)) return prev
          }
          return withTickerBar(prev, result.ticker, { market, interval: barIntervalRef.current })
        })
      }
    } catch { /* retry next tick */ }
  }, residentPollMs(market, TICKER_POLL_MS), [market, symbol])

  const newsRequestRef = useRef('')
  usePoll(async () => {
    if ((stageTab !== 'news' && stageTab !== 'announcements' && !markerState.showKnowledgeEvents) || market === undefined || symbol === undefined) return
    const req = `${market}:${symbol}`
    newsRequestRef.current = req
    try {
      const result = await fetchNews(market, symbol, 50)
      if (newsRequestRef.current !== req || result === null) return
      setNewsItems(result.items)
      setNewsUnavailable(result.unavailable)
    } catch { /* retry next tick */ }
  }, NEWS_POLL_MS, [market, symbol, stageTab, markerState.showKnowledgeEvents])

  const stats = useMemo(() => {
    const klinePrevClose = daily !== null && daily.length >= 2 ? daily[daily.length - 2]?.close : undefined
    const prevClose = ticker?.prevClose ?? klinePrevClose
    const price = ticker?.price ?? klines?.[klines.length - 1]?.close
    return {
      prevClose,
      price,
      change: price !== undefined && prevClose !== undefined ? price - prevClose : undefined,
      pct: ticker?.changePercent ?? changePercent(price, prevClose),
    }
  }, [daily, ticker, klines])

  const closeRangeMode = useCallback(() => { setRangeMode(false); setRangeSelection(null) }, [])
  useEscapeKey(rangeMode, closeRangeMode)
  useEscapeKey(signalPanelOpen, () => { setSignalPanelOpen(false) })
  const [quickParamTarget, setQuickParamTarget] = useState<{ id: string; left: number; bottom: number } | null>(null)
  const quickParamRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(quickParamTarget !== null, () => { setQuickParamTarget(null) })
  useEffect(() => {
    if (quickParamTarget === null) return
    const onPointerDown = (e: PointerEvent): void => {
      if (quickParamRef.current?.contains(e.target as Node)) return
      setQuickParamTarget(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => { document.removeEventListener('pointerdown', onPointerDown) }
  }, [quickParamTarget])
  useEffect(() => { setQuickParamTarget(null) }, [market, symbol, stageTab])

  const [fiveDayDays, setFiveDayDays] = useState<number>(FIVE_DAY_DEFAULT_DAYS)
  const stepFiveDayDays = useCallback((delta: -1 | 1): void => { setFiveDayDays(c => clampFiveDayDays(c + delta)) }, [])

  // Only feed bars fetched for the active interval into the chart. This keeps a
  // previous daily/minute series from flashing under the synthetic intraday
  // view while its first single-session fetch is in flight.
  const seriesSourceKlines = klinesInterval === chartInterval ? klines : null
  const { seriesKlines, fiveDayProps, fiveDayBarAux } = useMemo(
    () => deriveFiveDaySlice(seriesSourceKlines, klinesInterval, chartInterval, activeMarket, fiveDayDays),
    [seriesSourceKlines, klinesInterval, chartInterval, activeMarket, fiveDayDays],
  )
  const intradayVwap = useMemo(
    () => (isIntradayView && seriesKlines !== null ? computeIntradayVwap(seriesKlines) : []),
    [isIntradayView, seriesKlines],
  )
  const intradayWhitespaceTimes = useMemo(
    () => (isIntradayView && !(activeMarket === 'us' && extendedHours) ? buildIntradayWhitespace(activeMarket, seriesKlines ?? [], intradayStepMin) : []),
    [isIntradayView, activeMarket, extendedHours, seriesKlines, intradayStepMin],
  )
  const intradayBreakTimes = useMemo(
    () => (isIntradayView ? intradaySessionBreaks(activeMarket, seriesKlines ?? [], intradayWhitespaceTimes) : []),
    [isIntradayView, activeMarket, seriesKlines, intradayWhitespaceTimes],
  )
  // Idle stats on the single-session view summarize the whole day rather than
  // the last one-minute bar; hovering still switches them to that bar's OHLCV.
  const intradaySummary = useMemo(() => {
    if (!isIntradayView || seriesKlines === null || seriesKlines.length === 0) return null
    let high = Number.NEGATIVE_INFINITY
    let low = Number.POSITIVE_INFINITY
    let volume = 0
    for (const bar of seriesKlines) {
      if (Number.isFinite(bar.high)) high = Math.max(high, bar.high)
      if (Number.isFinite(bar.low)) low = Math.min(low, bar.low)
      if (Number.isFinite(bar.volume)) volume += bar.volume
    }
    return {
      open: seriesKlines[0]?.open,
      high,
      low,
      close: seriesKlines[seriesKlines.length - 1]?.close,
      volume,
    }
  }, [isIntradayView, seriesKlines])
  const latestDailyBar = daily !== null && daily.length > 0 ? daily[daily.length - 1] : undefined
  const intradaySessionSummary = useMemo(() => {
    if (!isIntradayView || intradaySummary === null) return null
    const tz = MARKET_TIMEZONE[activeMarket]
    const lastKline = seriesKlines !== null && seriesKlines.length > 0 ? seriesKlines[seriesKlines.length - 1] : undefined
    const sameDayAsDaily = latestDailyBar !== undefined && lastKline !== undefined
      && (tz === null || marketLocalDay(tz, latestDailyBar.openTime) === marketLocalDay(tz, lastKline.openTime))
    const useOfficialDaily = sameDayAsDaily && !(activeMarket === 'us' && extendedHours)
    const todayLocal = tz !== null && lastKline !== undefined ? marketLocalDay(tz, Date.now()) : null
    const sessionLocal = tz !== null && lastKline !== undefined ? marketLocalDay(tz, lastKline.openTime) : null
    const status = getMarketSessionStatus(activeMarket, Date.now())
    const sessionInProgress = (status.isOpen || status.statusKey === 'status.midday')
      && (todayLocal === null || sessionLocal === null || todayLocal === sessionLocal)
    return {
      open: useOfficialDaily ? latestDailyBar.open : intradaySummary.open,
      high: useOfficialDaily ? latestDailyBar.high : intradaySummary.high,
      low: useOfficialDaily ? latestDailyBar.low : intradaySummary.low,
      close: sessionInProgress ? undefined : (useOfficialDaily ? latestDailyBar.close : intradaySummary.close),
      volume: useOfficialDaily ? latestDailyBar.volume : intradaySummary.volume,
    }
  }, [isIntradayView, intradaySummary, activeMarket, seriesKlines, latestDailyBar, extendedHours, ticker?.timestamp])
  const fiveDayWheel = chartInterval === FIVE_DAY_INTERVAL && fiveDayCap === 'yes' ? stepFiveDayDays : undefined
  const rangeStats = useMemo(
    () => (rangeSelection !== null && seriesKlines !== null ? computeRangeStats(seriesKlines, rangeSelection.start, rangeSelection.end) : null),
    [rangeSelection, seriesKlines],
  )

  const kdasInstance = applicableInstances.find(inst => inst.id === KDAS_ID)
  const kdasMenuEnabled = market !== undefined && symbol !== undefined && !INTRADAY_INTERVALS.has(chartInterval) && !isIntradayView && kdasInstance !== undefined
  const kdasScopeParams = kdasInstance !== undefined && market !== undefined && symbol !== undefined
    ? effectiveInstanceParams(kdasInstance, market, symbol)
    : undefined

  const indicatorGroups = useMemo(() => {
    if (seriesKlines === null) return []
    return dispatchIndicatorGroups({
      klines: seriesKlines, instances: applicableInstances, market, symbol, aux: auxState.series,
      ...(fiveDayBarAux !== undefined ? { barAux: fiveDayBarAux } : {}),
      liveKeys: auxState.liveKeys,
      deps: {
        getDefinition: id => indicators.get(id),
        clampParams: (def, params) => indicators.clampParams(def, params),
        instanceKey: inst => indicators.instanceKey(inst),
      },
    })
  }, [seriesKlines, applicableInstances, rosterVersion, market, symbol, auxState.series, auxState.liveKeys, fiveDayBarAux])

  const mainOverlays = useMemo(() => {
    if (isIntradayView) {
      if (!intradayVwap.some(v => v !== undefined)) return []
      // Same single-session VWAP overlay used by Multi-Chart intraday cells.
      return [{
        key: 'vwap',
        id: 'vwap',
        title: t('multiQuote.readout.avg'),
        outputs: [{ key: 'VWAP', kind: 'line' as const, color: '#d97706', darkColor: '#fbbf24', lineWidth: 1.2, values: intradayVwap }],
      }]
    }
    return indicatorGroups.filter(g => g.pane === 'main').map(g => ({ ...g, title: indicatorTitle(g, t) }))
  }, [isIntradayView, intradayVwap, indicatorGroups, t])
  const kdasLineColor = useCallback(
    (kd: number): string => mainOverlays.find(g => g.id === KDAS_ID)?.outputs.find(o => o.key === kdasOutputKey(kd))?.color ?? KDAS_LINE_FALLBACK,
    [mainOverlays],
  )

  const openKdasMenu = useCallback((info: { index: number; x: number; y: number }): boolean => {
    const box = chartBoxRef.current
    const bar = seriesKlines?.[info.index]
    if (!kdasMenuEnabled || box === null || bar === undefined || market === undefined || symbol === undefined) return false
    const params = kdasScopeParams ?? {}
    const barDay = utcDayNum(bar.openTime)
    const rect = box.getBoundingClientRect()
    return openKdasContextMenu({
      kind: KDAS_MENU_TARGET,
      value: {
        market, symbol, barDay,
        anchorDay: kdasAnchorSourceDay(params, seriesKlines ?? [], barDay),
        mounted: kdasInstance !== undefined,
        days: kdasSlots(params).map(({ kd }) => ({ kd, color: kdasLineColor(kd) })),
      },
    }, { x: rect.left + info.x, y: rect.top + info.y })
  }, [kdasMenuEnabled, seriesKlines, kdasScopeParams, kdasInstance, market, symbol, kdasLineColor])

  const groupHelpMap = useMemo<ReadonlyMap<string, IndicatorHelpContent>>(() => {
    const map = new Map<string, IndicatorHelpContent>()
    const labels = {
      button: t('indicator.helpButton'),
      heading: t('indicator.helpHeading'),
      params: t('indicator.helpParams'),
      defaultWord: t('indicator.helpDefaultValue'),
      rangeWord: t('indicator.helpRange'),
      close: t('manager.close'),
    }
    const fallbackUsage = t('indicator.helpNoDescription')
    for (const group of indicatorGroups) {
      const def = indicators.get(group.id)
      if (def === undefined) continue
      const inst = applicableInstances.find(i => indicators.instanceKey(i) === group.key)
      const currentParams = inst !== undefined
        ? indicators.clampParams(def, effectiveInstanceParams(inst, market, symbol))
        : {}
      map.set(group.key, buildIndicatorHelpContent({
        title: indicatorTitle(def, t),
        description: def.description,
        fallbackUsage,
        paramSpecs: def.params,
        currentParams,
        labels,
      }))
    }
    return map
  }, [indicatorGroups, applicableInstances, market, symbol, t, rosterVersion])

  const subIndicators = useMemo(() => indicatorGroups
    .filter(g => g.pane === 'sub')
    .map(g => {
      const emptyNoticeKey = g.auxEmptyKey !== undefined
        ? (auxState.emptyNoticeKeys?.[g.auxEmptyKey] ?? auxEmptyNoticeKey(g.auxEmptyKey))
        : undefined
      const help = groupHelpMap.get(g.key)
      return {
        key: g.key, title: indicatorTitle(g, t), outputs: g.outputs,
        ...(g.live !== undefined ? { live: g.live } : {}),
        ...(emptyNoticeKey !== undefined ? { emptyNotice: t(emptyNoticeKey) } : {}),
        ...(help !== undefined ? { help } : {}),
      }
    }), [indicatorGroups, groupHelpMap, t, auxState.emptyNoticeKeys])

  const bars = useMemo(() => seriesKlines?.map(toBar) ?? [], [seriesKlines])
  const readoutIndex = hoverIndex ?? (seriesKlines !== null && seriesKlines.length > 0 ? seriesKlines.length - 1 : null)
  const readoutCandle = seriesKlines !== null && readoutIndex !== null ? seriesKlines[readoutIndex] : undefined
  const readoutPrevClose = resolveReadoutPrevClose(seriesKlines, readoutIndex, stats.prevClose)

  const allDefinitions = useMemo(() => {
    const defs = availableDefinitions(indicators.list(), market)
    return isIntradayView ? defs.filter(def => def.pane !== 'main') : defs
  }, [rosterVersion, market, isIntradayView])

  const activeStrategy = useMemo(
    () => strategyRoster.list.find(s => s.id === signalConfig.strategyId) ?? strategyRoster.list[0] ?? null,
    [strategyRoster.list, signalConfig.strategyId],
  )
  const activeCustomRecord = activeStrategy !== null ? strategyRoster.recordById.get(activeStrategy.id) : undefined
  const activeStrategyParams = activeStrategy !== null ? (signalConfig.paramsMap[activeStrategy.id] ?? {}) : {}

  // Built-in strategies run synchronously inside useMemo (zero flicker); custom
  // strategies execute asynchronously in the sandboxed worker runner.
  const builtinStrategyEval = useMemo<StrategySignalEvaluation | null>(() => {
    if (signalConfig.mode !== 'strategy' || activeStrategy === null || activeCustomRecord !== undefined || seriesKlines === null || seriesKlines.length === 0) {
      return null
    }
    try {
      return evaluateStrategySignalsSync({ bars: seriesKlines, strategy: activeStrategy, params: activeStrategyParams, t })
    } catch (err) {
      return {
        markers: [],
        metrics: { totalReturn: 0, cagr: 0, maxDrawdown: 0, sharpe: 0, winRate: 0, profitFactor: 0, tradeCount: 0, exposure: 0 },
        tradeCount: 0,
        hasOpenEntry: false,
        barCount: seriesKlines.length,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }, [signalConfig.mode, activeStrategy, activeCustomRecord, activeStrategyParams, seriesKlines, t])

  useEffect(() => {
    if (signalConfig.mode !== 'strategy' || activeStrategy === null || activeCustomRecord === undefined || seriesKlines === null || seriesKlines.length === 0) {
      setStrategyEvalState(null)
      return
    }
    let cancelled = false
    evaluateStrategySignals({
      bars: seriesKlines,
      strategy: activeStrategy,
      customRecord: activeCustomRecord,
      params: activeStrategyParams,
      t,
    }).then(evalRes => {
      if (!cancelled) setStrategyEvalState(evalRes)
    }).catch(err => {
      if (cancelled) return
      setStrategyEvalState({
        markers: [],
        metrics: { totalReturn: 0, cagr: 0, maxDrawdown: 0, sharpe: 0, winRate: 0, profitFactor: 0, tradeCount: 0, exposure: 0 },
        tradeCount: 0,
        hasOpenEntry: false,
        barCount: seriesKlines.length,
        error: err instanceof Error ? err.message : String(err),
      })
    })
    return () => { cancelled = true }
  }, [signalConfig.mode, activeStrategy, activeCustomRecord, activeStrategyParams, seriesKlines, t])

  const effectiveStrategyEval = activeCustomRecord !== undefined ? strategyEvalState : builtinStrategyEval

  const signalMarkers = useMemo<readonly ChartSignalMarkerInput[] | undefined>(() => {
    if (!markerState.showSignals || seriesKlines === null || seriesKlines.length === 0) return undefined
    if (signalConfig.mode === 'strategy') {
      const m = effectiveStrategyEval?.markers
      return m && m.length > 0 ? m : undefined
    }
    if (signalRules.length === 0) return undefined
    const events = evaluateSignalRules({
      bars: seriesKlines,
      rules: signalRules,
      registry: indicators,
      t,
      market,
      symbol,
      formingLastBar: isLastBarForming(seriesKlines, Date.now()),
    })
    if (events.length === 0) return undefined
    return events.map(event => ({ time: event.time, action: event.action, price: event.price, reason: event.reason, color: event.color }))
  }, [markerState.showSignals, signalConfig.mode, effectiveStrategyEval, seriesKlines, signalRules, rosterVersion, market, symbol, t])

  const knowledgeMarkers = useMemo(() => aggregateKnowledgeMarkers(newsItems, bars, t), [newsItems, bars, t])

  if (market === undefined || symbol === undefined) {
    return (
      <div className={css.root}>
        <div className={css.empty}>
          <div className={css.emptyMain}>{t('quote.empty')}</div>
          <div>{t('quote.emptyHint')}</div>
        </div>
      </div>
    )
  }

  const intervals = [INTRADAY_VIEW_INTERVAL, ...chartIntervals(market, capabilities[market])]
  const color = directionColor(stats.pct ?? 0, colorMode)
  const tradFiPerp = isTradFiPerp(rowForm({ symbol }), resolveAssetClass(market, {
    symbol, ...(instrument?.assetClass !== undefined ? { assetClass: instrument.assetClass } : {}),
  }))
  const displayName = resolveDisplayName(instrument, ticker, symbol, numLocale)

  const stageTabDefs: Array<{ id: StageTab; label: MarketLocaleKey; show: boolean }> = [
    { id: 'chart', label: 'quote.tab.chart', show: true },
    { id: 'derivatives', label: 'quote.tab.derivatives', show: market === 'crypto' },
    { id: 'fundamentals', label: 'quote.tab.fundamentals', show: market !== 'crypto' },
    { id: 'news', label: 'quote.tab.news', show: true },
    { id: 'announcements', label: 'quote.tab.announcements', show: true },
  ]
  const idleSessionStats = isIntradayView && hoverIndex === null && intradaySessionSummary !== null
  const statCells: Array<[MarketLocaleKey, MarketLocaleKey, string]> = [
    ['quote.prevClose', 'quote.prevCloseShort', fmtPrice(readoutPrevClose)],
    ['quote.open', 'quote.openShort', fmtPrice(idleSessionStats ? intradaySessionSummary.open : readoutCandle?.open)],
    ['quote.high', 'quote.highShort', fmtPrice(idleSessionStats ? intradaySessionSummary.high : readoutCandle?.high)],
    ['quote.low', 'quote.lowShort', fmtPrice(idleSessionStats ? intradaySessionSummary.low : readoutCandle?.low)],
    ['quote.close', 'quote.closeShort', idleSessionStats && intradaySessionSummary.close === undefined ? '—' : fmtPrice(idleSessionStats ? intradaySessionSummary.close : readoutCandle?.close)],
    ['quote.volume', 'quote.volumeShort', fmtCompact(idleSessionStats ? intradaySessionSummary.volume : readoutCandle?.volume, numLocale)],
  ]
  const toolbarToggles: Array<{ key: MarketLocaleKey; active: boolean; title?: MarketLocaleKey; onClick: () => void }> = [
    { key: 'trade.toggle', active: tradeDeskOpen, onClick: () => setTradeDeskOpen(o => { writeBoolFlag(TRADE_DESK_OPEN_KEY, !o); return !o }) },
    { key: 'orderbook.toggle', active: orderbookOpen, onClick: () => setOrderbookOpen(o => { writeBoolFlag(ORDERBOOK_OPEN_KEY, !o); return !o }) },
    { key: 'marker.knowledge.toggle', active: markerState.showKnowledgeEvents, title: 'marker.knowledge.toggleTitle', onClick: () => markerStore.toggleKnowledgeEvents() },
    { key: 'quote.rangeStats', active: rangeMode, title: 'quote.rangeStatsHint', onClick: () => setRangeMode(o => { if (o) setRangeSelection(null); return !o }) },
  ]

  return (
    <div className={css.root} data-dshtrading-quote-stage="">
      <div className={css.header}>
        <div className={css.ident}>
          <span className={css.name}>{displayName}</span>
          <span className={css.code}>{symbol}</span>
          <span className={css.marketTag}>{t(MARKET_TAB_KEY[market])}</span>
        </div>
        <span className={css.price} style={{ color }}>{fmtPrice(stats.price)}</span>
        <span className={css.changes} style={{ color }}>
          <span>{fmtChange(stats.change)}</span>
          <span>{fmtPercent(stats.pct)}</span>
        </span>
        <div className={css.stageTabs} role="tablist" aria-label="quote section">
          {stageTabDefs.filter(d => d.show).map(tab => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={stageTab === tab.id}
              className={css.stageTab}
              data-active={stageTab === tab.id ? 'true' : undefined}
              onClick={() => setStageTab(tab.id)}
            >
              {t(tab.label)}
            </button>
          ))}
        </div>
        <span className={css.meta}>
          {ticker !== null && <span>{t('quote.updated')} {fmtClock(ticker.timestamp)}</span>}
        </span>
      </div>

      {viewTab === 'chart' && tradFiPerp && (
        <div className={css.tradfiNotice} role="note" data-dshtrading-tradfi-notice="">
          <span className={css.tradfiNoticeTitle}>{t('tradfi.notice.title')}</span>
          <span className={css.tradfiNoticeDetail}>{t('tradfi.notice.detail')}</span>
        </div>
      )}

      {viewTab === 'chart' && (
        <div className={css.stats}>
          {statCells.map(([key, shortKey, val]) => (
            <span key={key} className={css.stat}>
              <label>
                <span className={css.statLabelFull}>{t(key)}</span>
                <span className={css.statLabelShort}>{t(shortKey)}</span>
              </label>
              {val}
            </span>
          ))}
          {market === 'crypto' && derivatives !== null && (
            <DerivativesPane t={t} derivatives={derivatives} colorMode={colorMode} onOpenStage={() => setStageTab('derivatives')} />
          )}
        </div>
      )}

      {viewTab === 'chart' && (
        <div className={css.toolbar}>
          <div className={css.intervalTabs} role="tablist" aria-label="interval">
            {intervals.map(entry => (
              <button
                key={entry}
                type="button"
                role="tab"
                aria-selected={entry === chartInterval}
                className={css.intervalTab}
                data-active={entry === chartInterval ? 'true' : undefined}
                onClick={() => { setIntervalFor(entry); writeInterval(market, entry) }}
              >
                {t(INTERVAL_LOCALE_KEY[entry] ?? 'interval.1d')}
              </button>
            ))}
          </div>
          <div className={css.toolbarActions}>
            {activeMarket === 'us' && (
              <label className={css.extendedToggle} title={t('quote.extendedHoursTitle')} data-dshtrading-extended-toggle="">
                <input
                  type="checkbox"
                  checked={extendedHours}
                  onChange={e => {
                    const next = e.target.checked
                    setExtendedHours(next)
                    writeBoolFlag(EXTENDED_HOURS_KEY, next)
                  }}
                />
                <span>{t('quote.extendedHours')}</span>
              </label>
            )}
            {toolbarToggles.slice(0, 2).map(btn => (
              <button
                key={btn.key}
                type="button"
                className={css.pickerButton}
                data-active={btn.active ? 'true' : undefined}
                aria-pressed={btn.active}
                title={btn.title ? t(btn.title) : undefined}
                onClick={btn.onClick}
              >
                {t(btn.key)}
              </button>
            ))}
            <div className={css.signalAnchor}>
              <button
                type="button"
                className={cx(css.pickerButton, css.signalToggle)}
                data-active={markerState.showSignals ? 'true' : undefined}
                aria-pressed={markerState.showSignals}
                title={t('marker.signal.toggleTitle')}
                data-dshtrading-signals-toggle=""
                onClick={() => { markerStore.toggleSignals() }}
              >
                {t('marker.signal.toggle')}
              </button>
              <button
                type="button"
                className={cx(css.pickerButton, css.signalChevron)}
                aria-label={t('signal.configure')}
                title={t('signal.configure')}
                aria-expanded={signalPanelOpen}
                aria-haspopup="dialog"
                data-dshtrading-signals-config=""
                onClick={() => { setSignalPanelOpen(o => { const next = !o; if (next) setPickerOpen(false); return next }) }}
              >
                <IconChevronDown size={10} />
              </button>
              {signalPanelOpen && (
                <SignalSettings
                  t={t}
                  mode={signalConfig.mode}
                  onModeChange={nextMode => { signalModeStore.setMode(nextMode) }}
                  rules={signalRules}
                  showSignals={markerState.showSignals}
                  onToggleSignals={() => { markerStore.toggleSignals() }}
                  onAdd={type => { signalStore.add(type) }}
                  onEdit={(id, patch) => { signalStore.edit(id, patch) }}
                  onRemove={id => { signalStore.remove(id) }}
                  strategies={strategyRoster.list}
                  strategyConfig={signalConfig}
                  strategyEval={effectiveStrategyEval}
                  chartInterval={chartInterval}
                  barCount={seriesKlines?.length ?? 0}
                  onApplyStrategy={(strategyId, params) => { signalModeStore.applyStrategy(strategyId, params) }}
                  onOpenInStrategies={(strategy, params) => {
                    const cleanParams: Record<string, number> = {}
                    for (const [k, v] of Object.entries(params)) {
                      if (typeof v === 'number' && Number.isFinite(v)) cleanParams[k] = v
                    }
                    const prev = readJson<{ strategyId?: string; horizon?: string; paramsMap?: Record<string, Record<string, number>> } | null>(STRATEGY_STORE_KEY, null)
                    writeJson(STRATEGY_STORE_KEY, {
                      section: 'quant',
                      horizon: strategy.horizon,
                      strategyId: strategy.id,
                      paramsMap: { ...(prev?.paramsMap ?? {}), [strategy.id]: cleanParams },
                    })
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(new CustomEvent(STRATEGY_VIEW_SYNC_EVENT, {
                        detail: { strategyId: strategy.id, horizon: strategy.horizon, params: cleanParams },
                      }))
                    }
                    requestStageView(STRATEGY_STAGE_VIEW_ID)
                  }}
                  onClose={() => { setSignalPanelOpen(false) }}
                />
              )}
            </div>
            {toolbarToggles.slice(2).map(btn => (
              <button
                key={btn.key}
                type="button"
                className={css.pickerButton}
                data-active={btn.active ? 'true' : undefined}
                aria-pressed={btn.active}
                title={btn.title ? t(btn.title) : undefined}
                onClick={btn.onClick}
              >
                {t(btn.key)}
              </button>
            ))}
            <div className={css.indicatorAnchor}>
              <button
                type="button"
                className={css.pickerButton}
                aria-expanded={pickerOpen}
                aria-haspopup="dialog"
                onClick={() => { setPickerOpen(o => { const next = !o; if (next) setSignalPanelOpen(false); return next }) }}
              >
                <IconIndicators size={13} />
                {t('indicator.picker')}
              </button>
              {pickerOpen && (
                <IndicatorPicker
                  t={t}
                  market={market}
                  hideMain={isIntradayView}
                  instances={visibleInstances}
                  activeInstances={instances}
                  editingIndicator={editingIndicator}
                  scopeKey={symbolScopeKey(market, symbol)}
                  symbolLabel={symbol}
                  loadFailure={indicatorLoadFailure}
                  onRetryLoad={() => customIndicatorLoader.reload()}
                  onToggle={id => { toggleIndicatorVisible(id); setEditingIndicator(null) }}
                  onEdit={id => setEditingIndicator(c => (c === id ? null : id))}
                  onSetScope={setIndicatorScope}
                  onApply={(id, params, onlyCurrentSymbol) => {
                    const sk = symbolScopeKey(market, symbol)
                    if (onlyCurrentSymbol) setIndicatorParams(id, params, sk)
                    else {
                      setIndicatorParams(id, params, undefined)
                      if (visibleInstances.find(c => c.id === id)?.symbolParams?.[sk] !== undefined) clearIndicatorSymbolParams?.(id, sk)
                    }
                    setEditingIndicator(null)
                  }}
                  onResetSymbol={id => { clearIndicatorSymbolParams?.(id, symbolScopeKey(market, symbol)); setEditingIndicator(null) }}
                  onRemoveGlobal={id => { removeIndicator(id); setEditingIndicator(null) }}
                  onDelete={id => { void deleteIndicator(id) }}
                  onClose={() => { setPickerOpen(false); setEditingIndicator(null) }}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {viewTab === 'chart' && mainOverlays.length > 0 && (
        <div className={css.indicatorReadout}>
          {mainOverlays.map(group => {
            const items = readoutItems([group], readoutIndex)
            if (items.length === 0) return null
            const help = groupHelpMap.get(group.key)
            return (
              <Fragment key={group.key}>
                {items.map(item => (
                  <span key={item.key} style={{ color: item.color, fontWeight: 500 }}>
                    {item.title} {item.label}:{' '}
                    <span className={css.readoutValue} style={{ minWidth: `${item.width}ch` }}>{item.text}</span>
                  </span>
                ))}
                {help !== undefined && <IndicatorHelpButton help={help} />}
              </Fragment>
            )
          })}
        </div>
      )}

      {viewTab === 'chart' && kError !== null && <div className={css.error}>{t('quote.loadFailedColon', { error: kError })}</div>}

      {viewTab === 'chart' ? (
        <div className={css.chartRow}>
          <div className={css.chartColumn}>
            <div className={css.chartBox} ref={chartBoxRef}>
              {klines !== null && bars.length > 0 && (
                <TvChart
                  bars={bars}
                  dataKey={`${market}:${symbol}:${chartInterval}`}
                  intraday={isIntradayView || INTRADAY_INTERVALS.has(chartInterval)}
                  extendedSession={activeMarket === 'us' && extendedHours && (isIntradayView || INTRADAY_INTERVALS.has(chartInterval))}
                  chartType={isIntradayView ? 'intraday' : 'candles'}
                  {...(isIntradayView ? { whitespaceTimes: intradayWhitespaceTimes, sessionBreakTimes: intradayBreakTimes } : {})}
                  {...(fiveDayProps !== undefined ? { fiveDay: fiveDayProps } : {})}
                  {...((isIntradayView || fiveDayProps !== undefined) && stats.prevClose !== undefined ? { percentRef: stats.prevClose } : {})}
                  onFiveDayWheel={fiveDayWheel}
                  colorMode={colorMode}
                  mainOverlays={mainOverlays}
                  subIndicators={subIndicators}
                  readoutIndex={readoutIndex}
                  onHoverIndex={setHoverIndex}
                  rangeSelectionMode={rangeMode}
                  selection={rangeSelection}
                  onRangeSelect={setRangeSelection}
                  signalMarkers={markerState.showSignals ? signalMarkers : undefined}
                  knowledgeMarkers={markerState.showKnowledgeEvents ? knowledgeMarkers : undefined}
                  onMarkerHover={setMarkerHover}
                  markerTexts={markerTexts}
                  liveText={t('indicator.live')}
                  outputLabel={formatOutputLabel}
                  onBarContextMenu={openKdasMenu}
                />
              )}
              {rangeMode && rangeStats !== null && (
                <div className={css.rangePanel} role="dialog" aria-label={t('quote.rangeStats')}>
                  <div className={css.rangePanelHead}>
                    <span>{t('quote.rangeStats')}</span>
                    <button type="button" className={css.rangePanelClose} aria-label={t('range.closePanel')} onClick={() => setRangeSelection(null)}>×</button>
                  </div>
                  <div className={css.rangePanelSpan}>{fmtDay(rangeStats.startTime)} ~ {fmtDay(rangeStats.endTime)}</div>
                  {([
                    ['range.change', fmtPercent(rangeStats.changePercent), directionColor(rangeStats.changePercent, colorMode)],
                    ['range.changeAbs', fmtChange(rangeStats.change), directionColor(rangeStats.change, colorMode)],
                    ['range.high', fmtPrice(rangeStats.rangeHigh)],
                    ['range.low', fmtPrice(rangeStats.rangeLow)],
                    ['range.amplitude', fmtPercent(rangeStats.amplitudePercent)],
                    ['range.volume', fmtCompact(rangeStats.volume, numLocale)],
                    ['range.bars', String(rangeStats.bars)],
                    ['range.upDays', String(rangeStats.upBars)],
                    ['range.downDays', String(rangeStats.downBars)],
                  ] as Array<[MarketLocaleKey, string, string?]>).map(([key, val, col]) => (
                    <div key={key} className={css.rangePanelRow}>
                      <span>{t(key)}</span>
                      <span style={col ? { color: col } : undefined}>{val}</span>
                    </div>
                  ))}
                </div>
              )}
              {markerHover !== null && (
                <MarkerTooltip
                  x={markerHover.x}
                  y={markerHover.y}
                  containerWidth={markerHover.containerWidth}
                  containerHeight={markerHover.containerHeight}
                  t={t}
                  signal={markerHover.signal}
                  indicator={markerHover.indicator !== undefined ? localizeIndicatorTooltip(markerHover.indicator, numLocale) : undefined}
                  knowledge={markerHover.knowledge}
                />
              )}
            </div>
            {chartInterval === FIVE_DAY_INTERVAL && (
              <div className={css.ratioLegend} data-dshtrading-ratio-legend="">
                <span className={css.ratioLegendTitle}>{t('volumeRatio.legend.title')}</span>
                {FIVE_DAY_LEGEND_TIERS.map(tier => (
                  <span key={tier} className={css.ratioLegendItem} data-dshtrading-ratio-tier={tier}>
                    <span className={css.ratioLegendSwatch} style={{ background: fiveDayVolumeColor(tier, dark) }} />
                    <span>{t(RATIO_TIER_KEY[tier])}</span>
                  </span>
                ))}
                <span className={css.ratioLegendNote}>{t('volumeRatio.legend.note')}</span>
              </div>
            )}
          </div>
          {(orderbookOpen || tradeDeskOpen) && (
            <div className={css.rightSidebar}>
              {orderbookOpen && (
                <OrderbookPane
                  t={t} orderbook={orderbook} trades={trades} orderbookLoading={orderbookLoading} colorMode={colorMode}
                  onClose={() => { setOrderbookOpen(false); writeBoolFlag(ORDERBOOK_OPEN_KEY, false) }}
                />
              )}
              {tradeDeskOpen && (
                <OrderPanel
                  t={t} symbol={symbol} market={activeMarket} suggestedPrice={ticker?.price} colorMode={colorMode}
                  tradeMode={tradeMode} paperCash={paperCash} availableCash={availableCash} currentPositionSize={currentPositionSize}
                  onResetPaper={() => paperTradingStore.resetAccount()}
                  onToggleTradeMode={handleToggleTradeMode}
                  onSubmit={onSubmitGuiOrder}
                  onClose={() => { setTradeDeskOpen(false); writeBoolFlag(TRADE_DESK_OPEN_KEY, false) }}
                />
              )}
            </div>
          )}
        </div>
      ) : (
        <div style={TAB_WRAP_STYLE}>
          {viewTab === 'derivatives' && <DerivativesStage t={t} derivatives={derivatives} history={derivativesHistory} historyLoaded={derivativesHistoryLoaded} colorMode={colorMode} />}
          {viewTab === 'fundamentals' && <FundamentalsStage t={t} useSelection={useSelection} />}
          {viewTab === 'news' && <NewsFeedPane items={newsItems} unavailable={newsUnavailable} fullHeight filterType="media" t={t} />}
          {viewTab === 'announcements' && <NewsFeedPane items={newsItems} unavailable={newsUnavailable} fullHeight filterType="exchange" t={t} />}
        </div>
      )}

      {stageTab === 'chart' && (
        <div className={css.quickIndicatorBar} role="toolbar" aria-label="Quick indicators">
          {allDefinitions.map(def => {
            const active = applicableInstances.some(inst => inst.id === def.id)
            const title = indicatorTitle(def, t)
            const hasParams = def.params.length > 0
            return (
              <button
                key={def.id}
                type="button"
                className={css.quickIndicatorTag}
                data-active={active ? 'true' : undefined}
                data-params-open={quickParamTarget?.id === def.id ? 'true' : undefined}
                onClick={() => toggleIndicatorVisible(def.id)}
                onContextMenu={e => {
                  if (!hasParams) return
                  e.preventDefault()
                  if (!active) toggleIndicatorVisible(def.id)
                  const rect = e.currentTarget.getBoundingClientRect()
                  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024
                  const vh = typeof window !== 'undefined' ? window.innerHeight : 768
                  const popoverWidth = 264
                  const left = Math.max(8, Math.min(rect.left, vw - popoverWidth - 8))
                  const bottom = Math.max(8, vh - rect.top + 6)
                  setQuickParamTarget(prev => (prev?.id === def.id ? null : { id: def.id, left, bottom }))
                }}
                title={`${title} (${def.pane === 'main' ? t('indicator.group.main') : t('indicator.group.sub')})`}
              >
                {title}
              </button>
            )
          })}
        </div>
      )}

      {stageTab === 'chart' && quickParamTarget !== null && (() => {
        const def = allDefinitions.find(d => d.id === quickParamTarget.id)
        if (def === undefined || def.params.length === 0) return null
        const inst = visibleInstances.find(c => c.id === def.id)
        const sk = market !== undefined && symbol !== undefined ? symbolScopeKey(market, symbol) : undefined
        const scopedParams = sk !== undefined ? inst?.symbolParams?.[sk] : undefined
        const effectiveInitial = scopedParams ?? inst?.params ?? Object.fromEntries(def.params.map(p => [p.key, p.default]))
        const kdasKeyDays = kdasInstance !== undefined && market !== undefined && symbol !== undefined
          ? kdasSlots(effectiveInstanceParams(kdasInstance, market, symbol)).map(s => s.kd)
          : []
        return (
          <div
            ref={quickParamRef}
            className={css.quickParamPopover}
            role="dialog"
            aria-label={`${indicatorTitle(def, t)} ${t('indicator.params')}`}
            data-dshtrading-quick-param-popover={def.id}
            style={{ left: quickParamTarget.left, bottom: quickParamTarget.bottom }}
          >
            <div className={css.quickParamHeader}>
              <span className={css.quickParamTitle}>{indicatorTitle(def, t)}</span>
              <button type="button" className={css.rangePanelClose} aria-label={t('indicator.cancel')} onClick={() => setQuickParamTarget(null)}>×</button>
            </div>
            <IndicatorParamEditor
              key={`quick:${def.id}:${sk ?? 'global'}`}
              definition={def}
              initial={effectiveInitial}
              symbolLabel={sk !== undefined ? symbol : undefined}
              hasSymbolOverride={scopedParams !== undefined}
              defaultSymbolScoped={def.id === KDAS_ID}
              showActions={false}
              keyDays={kdasKeyDays}
              t={t}
              onCancel={() => setQuickParamTarget(null)}
              onApply={() => setQuickParamTarget(null)}
              liveApply={(params, onlyCurrentSymbol) => {
                if (onlyCurrentSymbol && sk !== undefined) setIndicatorParams(def.id, params, sk)
                else {
                  setIndicatorParams(def.id, params, undefined)
                  if (sk !== undefined && inst?.symbolParams?.[sk] !== undefined) clearIndicatorSymbolParams?.(def.id, sk)
                }
              }}
              onResetSymbol={sk !== undefined ? () => clearIndicatorSymbolParams?.(def.id, sk) : undefined}
            />
          </div>
        )
      })()}

      <StatusBar t={t} activeMarket={activeMarket} indexDefs={indexDefs} indexTickers={indexTickers} colorMode={colorMode} />
    </div>
  )
}

function StatusBar({ t, activeMarket, indexDefs, indexTickers, colorMode }: {
  t: Translate
  activeMarket: MarketId
  indexDefs: readonly MarketIndexDef[]
  indexTickers: Record<string, Ticker>
  colorMode: ColorMode
}): React.JSX.Element {
  const [clock, setClock] = useState(() => formatStatusBarClock(Date.now()))
  useEffect(() => {
    const timer = setInterval(() => setClock(formatStatusBarClock(Date.now())), 1000)
    return () => clearInterval(timer)
  }, [])
  const sessionStatus = useMemo(() => getMarketSessionStatus(activeMarket, Date.now()), [activeMarket, clock])
  return (
    <div className={css.statusBar} role="status">
      <span className={css.statusSession}>
        <span className={css.statusDot} style={{ background: sessionStatus.color }} />
        {t(sessionStatus.statusKey)}
      </span>
      {indexDefs.map(def => {
        const tk = indexTickers[def.symbol]
        const price = tk?.price
        const pct = (tk as { changePercent?: number } | undefined)?.changePercent ?? changePercent(price, (tk as { prevClose?: number } | undefined)?.prevClose)
        return (
          <span key={def.symbol} className={css.indexGroup}>
            <span className={css.indexName}>{t(def.nameKey)}</span>
            {price !== undefined
              ? <span style={{ color: directionColor(pct ?? 0, colorMode), fontWeight: 600 }}>{fmtPrice(price)} {fmtPercent(pct)}</span>
              : <span style={{ color: 'var(--dsw-futu-text-muted)' }}>—</span>}
          </span>
        )
      })}
      <span className={css.statusClock}>{clock}</span>
    </div>
  )
}

export function KdasDayDot({ icon }: { icon?: { src?: string } }): ReactElement {
  return <img className={css.kdasMenuDot} src={icon?.src} alt="" />
}

interface PickerSharedProps {
  t: Translate
  instances: readonly IndicatorInstance[]
  activeInstances: readonly IndicatorInstance[]
  editingIndicator: string | null
  scopeKey?: string | undefined
  symbolLabel?: string | undefined
  onToggle: (id: string) => void
  onEdit: (id: string) => void
  onSetScope: (id: string, market: MarketId, scope: IndicatorMarketScope | undefined) => void
  onApply: (id: string, params: Record<string, number>, onlyCurrentSymbol: boolean) => void
  onResetSymbol?: ((id: string) => void) | undefined
  onRemoveGlobal: (id: string) => void
  onDelete: (id: string) => void
}

export function IndicatorPicker(props: PickerSharedProps & {
  market?: MarketId | undefined
  /** Intraday mode draws only the VWAP main overlay; candle-oriented overlays are hidden until another interval is selected. */
  hideMain?: boolean | undefined
  loadFailure: IndicatorLoadFailure | null
  onRetryLoad: () => void
  onClose: () => void
}): React.JSX.Element {
  const { t, market, activeInstances, scopeKey, loadFailure, onRetryLoad, onClose, hideMain = false } = props
  const definitions = availableDefinitions(indicators.list(), market).filter(def => !hideMain || def.pane !== 'main')
  const keyDays = useMemo(() => {
    if (market === undefined || scopeKey === undefined) return []
    const sep = scopeKey.indexOf(':')
    const kdas = sep > 0 ? activeInstances.find(i => i.id === KDAS_ID) : undefined
    return kdas === undefined ? [] : kdasSlots(effectiveInstanceParams(kdas, market, scopeKey.slice(sep + 1))).map(s => s.kd)
  }, [activeInstances, market, scopeKey])

  return (
    <>
      <div className={css.pickerBackdrop} onClick={onClose} aria-hidden="true" />
      <div className={css.pickerPanel} role="dialog" aria-label={t('indicator.picker')}>
        <div className={css.pickerTitle}>{t('indicator.picker')}</div>
        {loadFailure !== null && (
          <div className={css.pickerLoadFailure} role="status">
            <span className={css.pickerLoadFailureText}>{t('indicator.loadFailed', { reason: loadFailure.reason })}</span>
            {loadFailure.retryable ? (
              <>
                {loadFailure.exhausted && <span className={css.pickerLoadFailureText}>{t('indicator.loadRetryStopped')}</span>}
                <button type="button" className={css.pickerLoadRetry} onClick={onRetryLoad}>{t('indicator.loadRetry')}</button>
              </>
            ) : (
              <span className={css.pickerLoadFailureText}>{t('indicator.loadInvalid')}</span>
            )}
          </div>
        )}
        {definitions.length === 0 ? (
          <div className={css.pickerGroupTitle}>{t('indicator.empty')}</div>
        ) : (
          (['main', 'sub'] as const).map(pane => (
            <PickerGroup
              key={pane}
              {...props}
              title={t(pane === 'main' ? 'indicator.group.main' : 'indicator.group.sub')}
              definitions={definitions.filter(d => d.pane === pane)}
              keyDays={keyDays}
            />
          ))
        )}
      </div>
    </>
  )
}

function PickerGroup(props: PickerSharedProps & {
  title: string
  definitions: readonly IndicatorDefinition[]
  keyDays: readonly number[]
}): React.JSX.Element {
  const { title, definitions, instances, activeInstances, keyDays, editingIndicator, scopeKey, symbolLabel, t, onToggle, onEdit, onSetScope, onApply, onResetSymbol, onRemoveGlobal, onDelete } = props
  const [scopeId, setScopeId] = useState<string | null>(null)
  return (
    <div className={css.pickerGroup}>
      <div className={css.pickerGroupTitle}>{title}</div>
      {definitions.map(def => {
        const visible = instances.find(c => c.id === def.id) ?? null
        const scoped = activeInstances.find(c => c.id === def.id) ?? null
        const editing = editingIndicator === def.id
        const scopeOpen = scopeId === def.id
        const scopedParams = visible !== null && scopeKey !== undefined ? visible.symbolParams?.[scopeKey] : undefined
        return (
          <div key={def.id} className={css.pickerRow}>
            <label className={css.pickerLabel}>
              <input type="checkbox" checked={visible !== null} onChange={() => onToggle(def.id)} />
              <span>{indicatorTitle(def, t)}</span>
            </label>
            {visible !== null && (
              <button type="button" className={css.pickerParams} data-open={editing ? 'true' : undefined} onClick={() => onEdit(def.id)}>
                {t('indicator.params')}
              </button>
            )}
            {scoped !== null && (
              <>
                <button type="button" className={css.pickerParams} data-open={scopeOpen ? 'true' : undefined} aria-expanded={scopeOpen} onClick={() => setScopeId(c => (c === def.id ? null : def.id))}>
                  {t('indicator.scope')}
                </button>
                <button type="button" className={css.pickerParams} title={t('indicator.removeGlobal')} aria-label={t('indicator.removeGlobal')} onClick={() => { if (window.confirm(t('indicator.removeGlobalConfirm'))) onRemoveGlobal(def.id) }}>
                  {t('indicator.removeGlobal')}
                </button>
              </>
            )}
            {isCustomIndicator(def.id) && (
              <button type="button" className={css.pickerParams} title={t('indicator.delete')} aria-label={t('indicator.delete')} onClick={() => { if (window.confirm(t('indicator.deleteConfirm'))) onDelete(def.id) }}>
                {t('indicator.delete')}
              </button>
            )}
            {editing && visible !== null && (
              <IndicatorParamEditor
                key={`${def.id}:${scopeKey ?? 'global'}`}
                definition={def}
                initial={scopedParams ?? visible.params}
                symbolLabel={scopeKey !== undefined ? symbolLabel : undefined}
                hasSymbolOverride={scopedParams !== undefined}
                defaultSymbolScoped={def.symbolScopedParams === true}
                keyDays={keyDays}
                t={t}
                onCancel={() => onEdit(def.id)}
                onApply={(params, onlyCurrentSymbol) => onApply(def.id, params, onlyCurrentSymbol)}
                onResetSymbol={scopedParams !== undefined && onResetSymbol !== undefined ? () => onResetSymbol(def.id) : undefined}
              />
            )}
            {scopeOpen && scoped !== null && (
              <IndicatorScopeEditor instance={scoped} t={t} onChange={(target, scope) => onSetScope(def.id, target, scope)} />
            )}
          </div>
        )
      })}
    </div>
  )
}

function IndicatorScopeEditor({ instance, t, onChange }: {
  instance: IndicatorInstance
  t: Translate
  onChange: (market: MarketId, scope: IndicatorMarketScope | undefined) => void
}): React.JSX.Element {
  const [expanded, setExpanded] = useState<MarketId | null>(null)
  const capabilities = useMarketCapabilities()
  return (
    <div className={css.scopeEditor} data-dshtrading-scope="">
      <div className={css.scopeHint}>{t('indicator.scope.hint')}</div>
      {SCOPE_MARKETS.map(target => {
        const supported = supportedIntervals(target, capabilities[target])
        const scene = effectiveMarketScope(instance, target, supported)
        const open = expanded === target
        const commit = (next: IndicatorMarketScope): void => onChange(target, normalizeMarketScope(next, supported))
        const mLabel = t(MARKET_TAB_KEY[target])
        return (
          <div key={target} className={css.scopeMarket} data-dshtrading-scope-market={target}>
            <div className={css.scopeRow}>
              <label className={css.scopeLabel}>
                <input type="checkbox" checked={scene.enabled} aria-label={t('indicator.scope.enabled', { market: mLabel })} onChange={e => commit({ enabled: e.target.checked, intervals: scene.intervals })} />
                <span>{mLabel}</span>
              </label>
              <span className={css.scopeSummary}>
                {scene.intervals.length === 0 ? t('indicator.scope.none') : open ? '' : t('indicator.scope.count', { count: scene.intervals.length, total: supported.length })}
              </span>
              <button
                type="button" className={css.pickerParams} data-open={open ? 'true' : undefined} data-dshtrading-scope-expand={target}
                aria-expanded={open} aria-label={t('indicator.scope.expand', { market: mLabel })}
                onClick={() => setExpanded(c => (c === target ? null : target))}
              >
                {open ? '−' : '+'}
              </button>
            </div>
            {open && (
              <>
                <div className={css.scopeIntervals}>
                  {supported.map(level => (
                    <label key={level} className={css.scopeInterval} data-dshtrading-scope-level={level}>
                      <input
                        type="checkbox"
                        checked={scene.intervals.includes(level)}
                        onChange={e => commit({
                          enabled: scene.enabled,
                          intervals: e.target.checked ? [...scene.intervals, level] : scene.intervals.filter(x => x !== level),
                        })}
                      />
                      <span>{t(INTERVAL_LOCALE_KEY[level] ?? 'interval.1d')}</span>
                    </label>
                  ))}
                </div>
                <div className={css.scopeActions}>
                  <button type="button" className={css.paramButton} onClick={() => commit({ enabled: scene.enabled, intervals: [...supported] })}>{t('indicator.scope.all')}</button>
                  <button type="button" className={css.paramButton} onClick={() => commit({ enabled: scene.enabled, intervals: [] })}>{t('indicator.scope.clear')}</button>
                </div>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function IndicatorParamEditor(props: {
  definition: IndicatorDefinition
  initial: Record<string, number>
  symbolLabel?: string | undefined
  hasSymbolOverride?: boolean
  defaultSymbolScoped?: boolean
  overrideHint?: string | undefined
  keyDays?: readonly number[]
  showActions?: boolean | undefined
  liveApply?: ((params: Record<string, number>, onlyCurrentSymbol: boolean) => void) | undefined
  t: Translate
  onCancel: () => void
  onApply: (params: Record<string, number>, onlyCurrentSymbol: boolean) => void
  onResetSymbol?: (() => void) | undefined
}): React.JSX.Element {
  const { definition, initial, symbolLabel, hasSymbolOverride = false, defaultSymbolScoped = false, showActions = true, liveApply, t } = props
  const keyDays = props.keyDays ?? []
  const [draft, setDraft] = useState<Record<string, number>>(() => Object.fromEntries(definition.params.map(s => [s.key, initial[s.key] ?? s.default])))
  const savedPeriodsRef = useRef<Record<string, number>>(
    Object.fromEntries(definition.params.map(s => {
      const val = initial[s.key] ?? s.default
      return [s.key, val > 0 ? val : s.default]
    })),
  )
  const hasLineToggle = definition.id === 'ma' || definition.id === 'ema'
  const [onlyCurrentSymbol, setOnlyCurrentSymbol] = useState<boolean>(() => symbolLabel !== undefined && (hasSymbolOverride || defaultSymbolScoped))
  const isDraftValid = (candidate: Record<string, number>): boolean =>
    definition.params.every(spec => {
      const v = candidate[spec.key]
      return typeof v === 'number' && Number.isFinite(v) && v >= spec.min && v <= spec.max
    })
  const commitDraft = (next: Record<string, number>, scoped = onlyCurrentSymbol): void => {
    setDraft(next)
    if (liveApply !== undefined && isDraftValid(next)) {
      liveApply(next, symbolLabel !== undefined && scoped)
    }
  }

  const optionsFor = (source: string | undefined, current: number): Array<{ value: number; label: string }> | null => {
    if (source === 'on-off') return [{ value: 0, label: t('indicator.switchOff') }, { value: 1, label: t('indicator.switchOn') }]
    if (source === 'long-short') return [{ value: 0, label: t('indicator.sideLong') }, { value: 1, label: t('indicator.sideShort') }]
    if (source === 'trigger-mode') return [{ value: 1, label: t('indicator.triggerIntraday') }, { value: 0, label: t('indicator.triggerClose') }]
    if (source === 'kdas-key-days') {
      const days = current > 0 && !keyDays.includes(current) ? [...keyDays, current] : keyDays
      return [{ value: 0, label: '—' }, ...days.map(kd => ({ value: kd, label: formatKdasDay(kd) }))]
    }
    return null
  }

  return (
    <div className={css.paramEditor}>
      {definition.params.map(spec => {
        const rawVal = draft[spec.key]
        const current = rawVal !== undefined && Number.isFinite(rawVal) ? rawVal : spec.default
        const selectOptions = optionsFor(spec.optionsSource, current)
        const lineEnabled = current > 0
        return (
          <label key={spec.key} className={css.paramRow}>
            <span className={css.paramRowLabel}>
              {hasLineToggle && (
                <input
                  type="checkbox"
                  checked={lineEnabled}
                  aria-label={indicatorParamLabel(definition.id, spec, t)}
                  data-dshtrading-line-toggle={spec.key}
                  onChange={e => {
                    if (e.target.checked) {
                      const restored = savedPeriodsRef.current[spec.key]
                      commitDraft({ ...draft, [spec.key]: restored !== undefined && restored > 0 ? restored : spec.default })
                    } else {
                      if (current > 0) savedPeriodsRef.current[spec.key] = current
                      commitDraft({ ...draft, [spec.key]: 0 })
                    }
                  }}
                />
              )}
              <span>{indicatorParamLabel(definition.id, spec, t)}</span>
            </span>
            {selectOptions !== null ? (
              <select value={current} onChange={e => { const n = Number(e.target.value); commitDraft({ ...draft, [spec.key]: Number.isFinite(n) ? n : 0 }) }}>
                {selectOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <input
                type="number"
                min={spec.min}
                max={spec.max}
                disabled={hasLineToggle && !lineEnabled}
                value={hasLineToggle && !lineEnabled ? (savedPeriodsRef.current[spec.key] ?? spec.default) : current}
                onChange={e => {
                  const raw = e.target.value
                  const n = Number(raw)
                  if (raw === '' && liveApply !== undefined) return
                  const next = Number.isFinite(n) ? n : spec.default
                  if (hasLineToggle && next > 0) savedPeriodsRef.current[spec.key] = next
                  commitDraft({ ...draft, [spec.key]: next })
                }}
              />
            )}
          </label>
        )
      })}
      {symbolLabel !== undefined && (
        <div className={css.paramScopeRow}>
          <label className={css.paramScopeLabel}>
            <input
              type="checkbox"
              checked={onlyCurrentSymbol}
              onChange={e => {
                const nextScoped = e.target.checked
                setOnlyCurrentSymbol(nextScoped)
                if (liveApply !== undefined && isDraftValid(draft)) liveApply(draft, nextScoped)
              }}
            />
            <span>{t('indicator.symbolScopeToggle', { symbol: symbolLabel })}</span>
          </label>
          {hasSymbolOverride && props.onResetSymbol !== undefined && (
            <button type="button" className={css.pickerParams} onClick={props.onResetSymbol}>{t('indicator.symbolScopeReset')}</button>
          )}
        </div>
      )}
      {showActions && (
        <div className={css.paramActions}>
          <button type="button" className={css.paramButton} onClick={props.onCancel}>{t('indicator.cancel')}</button>
          <button type="button" className={`${css.paramButton} ${css.paramApply}`} onClick={() => props.onApply(draft, symbolLabel !== undefined && onlyCurrentSymbol)}>{t('indicator.apply')}</button>
        </div>
      )}
    </div>
  )
}

const pad2 = (n: number): string => String(n).padStart(2, '0')
const formatStatusBarClock = (ms: number): string => {
  const d = new Date(ms)
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}
const fmtDay = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function readInterval(market: MarketId): string {
  try {
    const raw = localStorage.getItem(INTERVAL_KEY_PREFIX + market)
    if (raw !== null && (raw === INTRADAY_VIEW_INTERVAL || rememberableInterval(market, raw))) return raw
  } catch { /* ignore */ }
  return '1d'
}

function writeInterval(market: MarketId, interval: string): void {
  try { localStorage.setItem(INTERVAL_KEY_PREFIX + market, interval) } catch { /* ignore */ }
}
