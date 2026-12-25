/**
 * Strategy main view: Screener | Quantitative segmented switcher, horizon tabs,
 * managed strategy cards, parameter bar, 8 metric cards, equity curve, and trade log.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createChart, ColorType, AreaSeries, type IChartApi, type ISeriesApi } from 'lightweight-charts'
import {
  strategyParadigms,
  run,
  validateCustomStrategy,
  applyStrategyManagement,
  BUILTIN_STRATEGY_IDS,
  isBuiltinStrategyId,
  builtinStrategyRecord,
  fmtPrice,
  type StrategyHorizon,
  type StrategyDefinition,
  type BacktestResult,
  type CustomStrategyRecord,
  type Kline,
} from '@dshtrading/strategies'
import '../../../dsh-i18n/src/ui/tokens.css'
import prim from '../../../dsh-i18n/src/ui/primitives.module.css'
import { cx } from '../../../dsh-i18n/src/ui/formatters.ts'
import { readJson, writeJson, type SelectionState } from './shell-faces.ts'
import { IconStrategy } from './icons.tsx'
import { ScreenerPane } from './ScreenerPane.tsx'
import { StrategyEditor, type StrategyEditorSaveInput } from './StrategyEditor.tsx'
import { RosterCardGrid, useManagedRoster } from './roster-shared.tsx'
import type { StrategyLocaleKey } from './contract.ts'
import { strategyName, strategySummary, paramLabel, exitReasonText } from './strategy-locale.ts'
export { strategyName, strategySummary, paramLabel, exitReasonText } from './strategy-locale.ts'
import css from './StrategyView.module.css'

type StrategySection = 'screener' | 'quant'

interface StrategyStateStored {
  section?: StrategySection
  strategyId: string
  paramsMap: Record<string, Record<string, number>>
  horizon: StrategyHorizon
}

const STRATEGY_STORE_KEY = 'dshtrading.strategy.v1'
const SIGNAL_CONFIG_KEY = 'dshtrading.signalConfig.v1'
const MARKER_KEY = 'dshtrading.markers.v1'
const STAGE_VIEW_REQUEST_EVENT = 'dshtrading:stage-view-request'
const SIGNAL_CONFIG_SYNC_EVENT = 'dshtrading:signal-config-sync'
const STRATEGY_VIEW_SYNC_EVENT = 'dshtrading:strategy-view-sync'
const QUOTE_STAGE_VIEW_ID = 'quote'
const DEFAULT_STORED: StrategyStateStored = { strategyId: 'donchian-breakout', paramsMap: {}, horizon: 'short' }

const STRATEGY_ID_MAX = 32
const STRATEGY_TITLE_MAX = 32

function makeDuplicateId(sourceId: string, usedIds: ReadonlySet<string>): string {
  const cleaned = sourceId.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^-+/, '').replace(/-copy(-\d+)?$/, '') || 'strategy'
  for (let n = 1; n < 1000; n += 1) {
    const suffix = n === 1 ? '-copy' : `-copy-${n}`
    const base = cleaned.slice(0, Math.max(1, STRATEGY_ID_MAX - suffix.length)).replace(/[-_]+$/, '') || 's'
    const candidate = `${base}${suffix}`
    if (!usedIds.has(candidate)) return candidate
  }
  return `s-${Date.now().toString(36)}`.slice(0, STRATEGY_ID_MAX)
}

function makeDuplicateTitle(sourceTitle: string, isZh: boolean): string {
  const suffix = isZh ? '（副本）' : ' (Copy)'
  const base = sourceTitle.trim().replace(/(\s*\(Copy(\s+\d+)?\)|（副本(\s*\d+)?）)$/i, '').trim() || 'Strategy'
  const maxBase = Math.max(1, STRATEGY_TITLE_MAX - suffix.length)
  return `${base.slice(0, maxBase).trim()}${suffix}`
}

/** Daily kline bar cap: pulls ~3y on US (Yahoo ~753 bars) and full 800 bars on HK (Tencent max), giving 200/250-bar strategies ~2y+ of active evaluation. */
export const BACKTEST_KLINE_LIMIT = 800

const fmtPct = (val: number, plus = false): string =>
  Number.isFinite(val) ? `${val > 0 && plus ? '+' : ''}${val.toFixed(2)}%` : '--'
const fmtNum = (val: number, decimals = 2): string =>
  val === Infinity ? '∞' : Number.isFinite(val) ? val.toFixed(decimals) : '--'
const fmtDate = (ts: number): string => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export type UseStoreState<TState> = <TSelected>(selector: (state: TState) => TSelected) => TSelected

export interface StrategyViewProps {
  t: (key: StrategyLocaleKey, params?: Record<string, unknown>) => string
  view?: string
  bridge: {
    fetchKlines: (market: string, symbol: string, interval: string, limit: number) => Promise<Kline[]>
    fetchCustomStrategies: () => Promise<Array<{ id: string; title: string; horizon: string; summary: string; paramsJson: string; computeSource: string }>>
    fetchSymbols: (market: string) => Promise<Array<{ symbol: string; name?: string }>>
    fetchMarkets?: (() => Promise<Array<{ id: string }>>) | undefined
    subscribeTradingEvents: (handlers: { strategies?: () => void }) => () => void
    saveCustomStrategy?: ((input: StrategyEditorSaveInput) => Promise<{ ok: true } | { ok: false; reason: string } | null>) | undefined
    deleteCustomStrategy?: ((id: string) => Promise<boolean>) | undefined
    resetStrategy?: ((id: string) => Promise<{ ok: boolean; changed: boolean } | null>) | undefined
    fetchStrategyTombstones?: (() => Promise<string[]>) | undefined
  }
  useSelection?: UseStoreState<SelectionState> | undefined
}

export function StrategyView({ t, bridge, useSelection }: StrategyViewProps) {
  const instrument = useSelection ? useSelection((s) => s.instrument) : null
  // Crypto may be disabled in this profile; fall back to the enabled US market
  // rather than a BTC pair the router cannot serve.
  const market = instrument?.market ?? 'us'
  const symbol = instrument?.symbol ?? 'SPY'

  const [stored] = useState<StrategyStateStored>(() => readJson<StrategyStateStored>(STRATEGY_STORE_KEY, DEFAULT_STORED))
  const [section, setSection] = useState<StrategySection>(stored.section === 'screener' ? 'screener' : 'quant')
  const [horizon, setHorizon] = useState<StrategyHorizon>(stored.horizon ?? 'short')
  const [selectedId, setSelectedId] = useState<string>(stored.strategyId ?? 'donchian-breakout')
  const [paramsMap, setParamsMap] = useState<Record<string, Record<string, number>>>(stored.paramsMap ?? {})
  const [reloadKey, setReloadKey] = useState(0)
  const [editor, setEditor] = useState<{ initial: CustomStrategyRecord | null } | null>(null)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const bridgeRef = useRef(bridge)
  if (bridgeRef.current === null) bridgeRef.current = bridge
  const stableBridge = bridgeRef.current
  const duplicatingRef = useRef(false)

  const { customDefs, records, tombstones } = useManagedRoster<StrategyDefinition, CustomStrategyRecord>({
    enabled: stableBridge !== undefined,
    reloadKey,
    fetchRaw: () => stableBridge.fetchCustomStrategies(),
    validate: validateCustomStrategy,
    fetchTombstones: stableBridge?.fetchStrategyTombstones,
    subscribe: stableBridge?.subscribeTradingEvents,
    logLabel: 'custom strategies',
  })

  const allStrategies = useMemo(
    () => applyStrategyManagement(strategyParadigms, customDefs, tombstones),
    [customDefs, tombstones],
  )
  const modifiedIds = useMemo(
    () => new Set(records.map((r) => r.id).filter((id) => isBuiltinStrategyId(id))),
    [records],
  )
  const currentStrategy = useMemo(
    () => allStrategies.find((s) => s.id === selectedId) ?? allStrategies[0] ?? null,
    [allStrategies, selectedId],
  )
  const currentParams = useMemo<Record<string, number>>(() => {
    if (currentStrategy === null) return {}
    const custom = paramsMap[currentStrategy.id] ?? {}
    return Object.fromEntries(currentStrategy.params.map((p) => [p.key, custom[p.key] ?? p.default]))
  }, [currentStrategy, paramsMap])

  const chartContainerRef = useRef<HTMLDivElement | null>(null)
  const chartApiRef = useRef<IChartApi | null>(null)
  const seriesApiRef = useRef<ISeriesApi<'Area'> | null>(null)

  useEffect(() => {
    writeJson(STRATEGY_STORE_KEY, { section, strategyId: selectedId, paramsMap, horizon })
  }, [section, selectedId, paramsMap, horizon])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onSync = (event: Event): void => {
      const detail = (event as CustomEvent<{ strategyId?: string; horizon?: StrategyHorizon; params?: Record<string, number> }>).detail
      if (!detail || typeof detail.strategyId !== 'string' || !detail.strategyId) return
      const stratId = detail.strategyId
      setSection('quant')
      if (detail.horizon === 'short' || detail.horizon === 'swing' || detail.horizon === 'long') {
        setHorizon(detail.horizon)
      }
      setSelectedId(stratId)
      if (detail.params && typeof detail.params === 'object') {
        const clean: Record<string, number> = {}
        for (const [k, v] of Object.entries(detail.params)) {
          if (typeof v === 'number' && Number.isFinite(v)) clean[k] = v
        }
        setParamsMap((prev) => ({ ...prev, [stratId]: clean }))
      }
      setResult(null)
      setErrorMsg(null)
    }
    window.addEventListener(STRATEGY_VIEW_SYNC_EVENT, onSync)
    return () => { window.removeEventListener(STRATEGY_VIEW_SYNC_EVENT, onSync) }
  }, [])

  const handleShowOnChart = () => {
    if (currentStrategy === null) return
    const cleanParams: Record<string, number> = {}
    for (const [k, v] of Object.entries(currentParams)) {
      if (typeof v === 'number' && Number.isFinite(v)) cleanParams[k] = v
    }
    const existingCfg = readJson<{ mode?: string; strategyId?: string; paramsMap?: Record<string, Record<string, number>> } | null>(SIGNAL_CONFIG_KEY, null)
    writeJson(SIGNAL_CONFIG_KEY, {
      mode: 'strategy',
      strategyId: currentStrategy.id,
      paramsMap: { ...(existingCfg?.paramsMap ?? {}), [currentStrategy.id]: cleanParams },
    })
    const existingMarkers = readJson<{ showSignals?: boolean; showKnowledgeEvents?: boolean; activeStrategyId?: string | null } | null>(MARKER_KEY, null)
    writeJson(MARKER_KEY, {
      showSignals: true,
      showKnowledgeEvents: existingMarkers?.showKnowledgeEvents ?? false,
      activeStrategyId: existingMarkers?.activeStrategyId ?? null,
    })
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SIGNAL_CONFIG_SYNC_EVENT, {
        detail: { strategyId: currentStrategy.id, params: cleanParams },
      }))
      window.dispatchEvent(new CustomEvent(STAGE_VIEW_REQUEST_EVENT, { detail: QUOTE_STAGE_VIEW_ID }))
    }
  }

  const forgetLocalParams = (id: string) => {
    setParamsMap((prev) => {
      if (prev[id] === undefined) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  const handleDeleteStrategy = async (strat: StrategyDefinition) => {
    if (stableBridge.deleteCustomStrategy === undefined || !window.confirm(t('sv.mgmt.confirmDelete'))) return
    await stableBridge.deleteCustomStrategy(strat.id)
    forgetLocalParams(strat.id)
    if (selectedId === strat.id) setSelectedId('')
  }

  const handleRestoreStrategy = async (id: string) => {
    if (stableBridge.resetStrategy === undefined) return
    if (modifiedIds.has(id) && !window.confirm(t('sv.mgmt.confirmRestore'))) return
    const res = await stableBridge.resetStrategy(id)
    if (res !== null && res.ok) forgetLocalParams(id)
  }

  const handleEditStrategy = (strat: StrategyDefinition) => {
    const record = modifiedIds.has(strat.id) || !isBuiltinStrategyId(strat.id)
      ? records.find((r) => r.id === strat.id) ?? null
      : builtinStrategyRecord(strat)
    if (record !== null) setEditor({ initial: record })
  }

  const handleDuplicateStrategy = async (strat: StrategyDefinition) => {
    if (stableBridge.saveCustomStrategy === undefined || duplicatingRef.current) return
    const isUnmodifiedBuiltin = !modifiedIds.has(strat.id) && isBuiltinStrategyId(strat.id)
    const source = !isUnmodifiedBuiltin
      ? records.find((r) => r.id === strat.id) ?? null
      : builtinStrategyRecord(strat)
    if (source === null) return
    duplicatingRef.current = true
    const usedIds = new Set<string>([
      ...BUILTIN_STRATEGY_IDS,
      ...records.map((r) => r.id),
      ...tombstones,
    ])
    const isZh = /[\u4e00-\u9fff]/.test(t('sv.horizon.long'))
    const newId = makeDuplicateId(source.id, usedIds)
    const sourceTitle = isUnmodifiedBuiltin ? strategyName(strat, t) : source.title
    const newTitle = makeDuplicateTitle(sourceTitle, isZh)
    setErrorMsg(null)
    try {
      const res = await stableBridge.saveCustomStrategy({
        id: newId,
        title: newTitle,
        horizon: source.horizon,
        summary: source.summary,
        paramsJson: source.paramsJson,
        computeSource: source.computeSource,
        overridesBuiltin: false,
      })
      if (res === null) return
      if (!res.ok) {
        setErrorMsg(`${t('sv.author.failed')}: ${res.reason}`)
        return
      }
      const tuned = paramsMap[strat.id]
      if (tuned !== undefined) {
        setParamsMap((prev) => ({ ...prev, [newId]: { ...tuned } }))
      }
      setSelectedId(newId)
      setReloadKey((k) => k + 1)
    } catch (e) {
      setErrorMsg(`${t('sv.error.failed')}: ${String((e as Error)?.message ?? e)}`)
    } finally {
      duplicatingRef.current = false
    }
  }

  const handleRunBacktest = async () => {
    if (currentStrategy === null) return
    setLoading(true)
    setErrorMsg(null)
    try {
      const barsRaw = await stableBridge.fetchKlines(market, symbol, '1d', BACKTEST_KLINE_LIMIT)
      if (!barsRaw || barsRaw.length === 0) {
        setErrorMsg(t('sv.error.noKlines'))
        setResult(null)
        return
      }
      const klines: Kline[] = barsRaw.map((b) => ({
        openTime: b.openTime, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume,
      }))
      setResult(run(klines, currentStrategy, currentParams))
    } catch (e) {
      setErrorMsg(`${t('sv.error.failed')}: ${String((e as Error)?.message ?? e)}`)
      setResult(null)
    } finally {
      setLoading(false)
    }
  }

  const chartLocale = /[\u4e00-\u9fff]/.test(t('sv.horizon.long')) ? 'zh-CN' : 'en-US'

  useEffect(() => {
    const container = chartContainerRef.current
    if (!container || !result || result.equity.length === 0) return
    chartApiRef.current?.remove()
    chartApiRef.current = null

    const style = getComputedStyle(container)
    const tok = (name: string, fb: string) => style.getPropertyValue(name).trim() || fb
    const gridColor = tok('--dsw-futu-bg-surface-hover', 'rgba(0, 0, 0, 0.04)')
    const borderColor = tok('--dsw-futu-border-default', 'rgba(128, 128, 128, 0.25)')
    const textColor = tok('--dsw-futu-text-muted', 'currentColor')
    const isPos = result.metrics.totalReturn >= 0
    const lineColor = tok(isPos ? '--dsw-futu-up' : '--dsw-futu-down', 'currentColor')
    const topColor = tok(isPos ? '--dsw-futu-up-gradient' : '--dsw-futu-down-gradient', 'transparent')

    const chart = createChart(container, {
      width: Math.max(container.clientWidth, 1),
      height: Math.max(container.clientHeight, 240),
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor, fontSize: 11 },
      localization: { locale: chartLocale },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      timeScale: { borderColor, timeVisible: false },
      rightPriceScale: { borderColor },
    })
    const areaSeries = chart.addSeries(AreaSeries, { topColor, bottomColor: 'transparent', lineColor, lineWidth: 2 })
    areaSeries.setData(result.equity.map((pt) => ({ time: Math.floor(pt.time / 1000) as unknown as string, value: pt.equity })) as never)
    if (Number.isFinite(result.initialCapital) && result.initialCapital > 0) {
      areaSeries.createPriceLine({
        price: result.initialCapital,
        color: borderColor,
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: false,
      })
    }
    chart.timeScale().fitContent()
    chartApiRef.current = chart
    seriesApiRef.current = areaSeries

    const handleResize = () => {
      if (chartContainerRef.current && chartApiRef.current) {
        chartApiRef.current.applyOptions({
          width: Math.max(chartContainerRef.current.clientWidth, 1),
          height: Math.max(chartContainerRef.current.clientHeight, 240),
        })
      }
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null
    ro?.observe(container)
    window.addEventListener('resize', handleResize)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', handleResize)
      chart.remove()
      chartApiRef.current = null
      seriesApiRef.current = null
    }
  }, [result, section, chartLocale])

  const horizonStrategies = useMemo(() => allStrategies.filter((s) => s.horizon === horizon), [allStrategies, horizon])
  const mgmtAvailable = stableBridge.deleteCustomStrategy !== undefined && stableBridge.saveCustomStrategy !== undefined && stableBridge.resetStrategy !== undefined
  const tombstonedStrategies = useMemo(
    () => (mgmtAvailable ? strategyParadigms.filter((d) => tombstones.includes(d.id)) : []),
    [tombstones, mgmtAvailable],
  )

  const metricCells = result === null ? [] : [
    { label: 'sv.metrics.totalReturn' as const, value: fmtPct(result.metrics.totalReturn, true), tone: result.metrics.totalReturn >= 0 ? css.trendUp : css.trendDown },
    { label: 'sv.metrics.cagr' as const, value: fmtPct(result.metrics.cagr, true), tone: result.metrics.cagr >= 0 ? css.trendUp : css.trendDown },
    { label: 'sv.metrics.maxDrawdown' as const, value: fmtPct(result.metrics.maxDrawdown), tone: css.trendDown },
    { label: 'sv.metrics.sharpe' as const, value: fmtNum(result.metrics.sharpe) },
    { label: 'sv.metrics.winRate' as const, value: fmtPct(result.metrics.winRate) },
    { label: 'sv.metrics.profitFactor' as const, value: fmtNum(result.metrics.profitFactor) },
    { label: 'sv.metrics.tradeCount' as const, value: `${result.metrics.tradeCount} ${t('sv.metrics.tradeUnit')}` },
    { label: 'sv.metrics.exposure' as const, value: fmtPct(result.metrics.exposure) },
  ]

  return (
    <div className={cx(prim.panel, css.root)} data-dshtrading-strategy-view="">
      <div className={css.header}>
        <div className={prim.tabBar} role="tablist">
          {(['screener', 'quant'] as const).map((sec) => (
            <button
              key={sec}
              type="button"
              role="tab"
              aria-selected={section === sec}
              className={prim.tabBtn}
              data-active={section === sec ? 'true' : undefined}
              onClick={() => setSection(sec)}
            >{t(sec === 'screener' ? 'sv.section.screener' : 'sv.section.quant')}</button>
          ))}
        </div>

        {section === 'quant' ? (
          <>
            <div className={css.mgmtRow}>
              <div className={prim.tabBar} role="tablist">
                {(['short', 'swing', 'long'] as const).map((h) => (
                  <button
                    key={h}
                    type="button"
                    role="tab"
                    aria-selected={horizon === h}
                    className={prim.tabBtn}
                    data-active={horizon === h ? 'true' : undefined}
                    onClick={() => {
                      setHorizon(h)
                      const first = allStrategies.find((s) => s.horizon === h)
                      if (first !== undefined) setSelectedId(first.id)
                    }}
                  >{t(`sv.horizon.${h}` as StrategyLocaleKey)}</button>
                ))}
              </div>
              {mgmtAvailable ? (
                <button type="button" className={prim.btn} onClick={() => setEditor({ initial: null })}>+ {t('sv.mgmt.new')}</button>
              ) : null}
            </div>

            <RosterCardGrid
              t={t}
              items={horizonStrategies}
              tombstoned={tombstonedStrategies}
              selectedId={selectedId}
              mgmtAvailable={mgmtAvailable}
              modifiedIds={modifiedIds}
              isBuiltin={isBuiltinStrategyId}
              getTitle={(s) => strategyName(s, t)}
              getSummary={(s) => strategySummary(s, t)}
              onSelect={setSelectedId}
              onEdit={handleEditStrategy}
              onRestore={(id) => { void handleRestoreStrategy(id) }}
              onDelete={(s) => { void handleDeleteStrategy(s) }}
              onDuplicate={(s) => { void handleDuplicateStrategy(s) }}
            />
          </>
        ) : null}
      </div>

      {section === 'screener' ? (
        <ScreenerPane t={t} market={market} bridge={stableBridge} />
      ) : currentStrategy === null ? (
        <div className={prim.emptyState}>
          <div className={css.emptyIcon}><IconStrategy size={36} /></div>
          <div>{t('sv.mgmt.rosterEmpty')}</div>
        </div>
      ) : (
        <>
          <div className={css.configBar}>
            {currentStrategy.params.map((p) => (
              <div key={p.key} className={css.paramGroup}>
                <label className={css.paramLabel}>{paramLabel(currentStrategy, p, t)}:</label>
                <input
                  type="number"
                  className={cx(prim.input, css.paramInput)}
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  value={currentParams[p.key] ?? p.default}
                  onChange={(e) => {
                    const numVal = parseFloat(e.target.value)
                    if (!Number.isNaN(numVal)) {
                      setParamsMap((prev) => ({
                        ...prev,
                        [currentStrategy.id]: { ...(prev[currentStrategy.id] ?? {}), [p.key]: numVal },
                      }))
                    }
                  }}
                />
              </div>
            ))}
            <div className={css.paramGroup}>
              <span className={css.paramLabel}>{t('sv.symbolLabel')}</span>
              <span className={css.symbolValue}>{symbol} {t('sv.intervalDaily')}</span>
            </div>
            <div className={css.actionGroup}>
              <button
                type="button"
                className={prim.btn}
                data-dshtrading-strategy-show-on-chart=""
                onClick={handleShowOnChart}
              >
                {t('sv.showOnChart')}
              </button>
              <button type="button" className={cx(prim.btn, prim.btnPrimary, css.runBtn)} disabled={loading} onClick={() => { void handleRunBacktest() }}>
                {loading ? t('sv.running') : t('sv.run')}
              </button>
            </div>
          </div>

          {errorMsg !== null ? <div className={css.errorMessage} role="alert">{errorMsg}</div> : null}

          {result !== null ? (
            <>
              <div className={css.metricsGrid}>
                {metricCells.map((cell) => (
                  <div key={cell.label} className={cx(prim.surfaceCard, css.metricCard)}>
                    <span className={css.metricLabel}>{t(cell.label)}</span>
                    <span className={cx(css.metricValue, cell.tone)}>{cell.value}</span>
                  </div>
                ))}
              </div>

              <div className={css.chartContainer}><div ref={chartContainerRef} className={css.chartWrapper} /></div>

              <div className={cx(prim.surfaceCard, css.tableSection)}>
                <div className={css.tableTitle}>{t('sv.trades.title')} ({result.trades.length} {t('sv.metrics.tradeUnit')})</div>
                <div className={cx(prim.tableWrap, css.tradesTableWrapper)}>
                  <table className={prim.table}>
                    <thead>
                      <tr>
                        <th>{t('sv.trades.entryTime')}</th>
                        <th>{t('sv.trades.exitTime')}</th>
                        <th>{t('sv.trades.entryPrice')}</th>
                        <th>{t('sv.trades.exitPrice')}</th>
                        <th>{t('sv.trades.holdingBars')}</th>
                        <th>{t('sv.trades.netReturn')}</th>
                        <th>{t('sv.trades.exitReason')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.trades.length === 0 ? (
                        <tr><td colSpan={7} className={css.tableEmptyCell}>{t('sv.trades.empty')}</td></tr>
                      ) : result.trades.map((tr, idx) => (
                        <tr key={idx}>
                          <td className={css.monoCell}>{fmtDate(tr.entryTime)}</td>
                          <td className={css.monoCell}>{fmtDate(tr.exitTime)}</td>
                          <td className={css.monoCell}>{fmtPrice(tr.entryPrice)}</td>
                          <td className={css.monoCell}>{fmtPrice(tr.exitPrice)}</td>
                          <td className={css.monoCell}>{tr.holdingBars}</td>
                          <td className={cx(css.monoCell, tr.returnPercent >= 0 ? css.trendUp : css.trendDown)}>{fmtPct(tr.returnPercent, true)}</td>
                          <td className={css.reasonCell}>{exitReasonText(tr, t)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className={prim.emptyState}>
              <div className={css.emptyIcon}><IconStrategy size={36} /></div>
              <div>{t('sv.empty.hint')}</div>
            </div>
          )}
        </>
      )}

      {editor !== null ? (
        <StrategyEditor
          t={t}
          initial={editor.initial}
          onSave={async (input) => (stableBridge.saveCustomStrategy !== undefined ? stableBridge.saveCustomStrategy(input) : null)}
          onSaved={() => setReloadKey((k) => k + 1)}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </div>
  )
}
