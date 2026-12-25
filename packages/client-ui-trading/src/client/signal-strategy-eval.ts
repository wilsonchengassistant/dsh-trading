/**
 * Evaluate a @dshtrading/strategies definition (built-in or custom) into clean
 * chart arrow markers with hover-only trade metrics and open-position support.
 */
import {
  run,
  workerComputeRunner,
  type BacktestMetrics,
  type BacktestResult,
  type CustomStrategyRecord,
  type StrategyDefinition,
  type StrategySignal,
} from '@dshtrading/strategies'
import type { MarketLocaleKey } from './contract.ts'
import type { ChartSignalMarkerInput } from './TvChart.tsx'
import type { Kline } from './types.ts'

const STRATEGY_EVAL_TIMEOUT_MS = 1000

export interface StrategySignalEvaluation {
  readonly markers: readonly ChartSignalMarkerInput[]
  readonly metrics: BacktestMetrics
  readonly tradeCount: number
  readonly hasOpenEntry: boolean
  readonly barCount: number
  readonly error?: string | undefined
}

export function resolveStrategyParams(
  def: StrategyDefinition,
  stored: Readonly<Record<string, number>> | undefined,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const spec of def.params) {
    const raw = stored?.[spec.key]
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      out[spec.key] = Math.min(spec.max, Math.max(spec.min, raw))
    } else {
      out[spec.key] = spec.default
    }
  }
  return out
}

/** Estimate the largest lookback/warmup bar requirement from a strategy's params. */
export function strategyWarmupBars(
  def: StrategyDefinition,
  params: Readonly<Record<string, number>>,
): number {
  let max = 0
  for (const spec of def.params) {
    if (!/(period|lookback|window|slow|fast|bars)/i.test(spec.key)) continue
    const val = params[spec.key] ?? spec.default
    if (Number.isFinite(val) && val > max) max = Math.ceil(val)
  }
  return max
}

export function buildStrategyDisplayName(
  def: StrategyDefinition,
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string,
): string {
  const map: Record<string, MarketLocaleKey> = {
    'donchian-breakout': 'signal.strategy.name.donchian',
    'rsi-reversion': 'signal.strategy.name.rsi',
    'ema-crossover': 'signal.strategy.name.ema',
    'bollinger-reversion': 'signal.strategy.name.boll',
    'sma-baseline': 'signal.strategy.name.sma',
    'momentum-12m': 'signal.strategy.name.mom',
  }
  const key = map[def.id]
  return key !== undefined ? t(key) : def.name
}

export function buildStrategySummary(
  def: StrategyDefinition,
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string,
): string {
  const map: Record<string, MarketLocaleKey> = {
    'donchian-breakout': 'signal.strategy.summary.donchian-breakout',
    'rsi-reversion': 'signal.strategy.summary.rsi-reversion',
    'ema-crossover': 'signal.strategy.summary.ema-crossover',
    'bollinger-reversion': 'signal.strategy.summary.bollinger-reversion',
    'sma-baseline': 'signal.strategy.summary.sma-baseline',
    'momentum-12m': 'signal.strategy.summary.momentum-12m',
  }
  const key = map[def.id]
  return key !== undefined ? t(key) : def.summary
}

export function buildStrategyParamLabel(
  def: StrategyDefinition,
  paramKey: string,
  fallback: string,
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string,
): string {
  const key = `signal.strategy.param.${paramKey}` as MarketLocaleKey
  if (
    paramKey === 'fastPeriod'
    || paramKey === 'slowPeriod'
    || paramKey === 'period'
    || paramKey === 'lookbackEntry'
    || paramKey === 'lookbackExit'
    || paramKey === 'rsiPeriod'
    || paramKey === 'entryThreshold'
    || paramKey === 'exitThreshold'
    || paramKey === 'multiplier'
    || paramKey === 'lookbackBars'
    || paramKey === 'maType'
  ) {
    const label = t(key)
    if (label !== key) return label
  }
  return def.params.find(p => p.key === paramKey)?.label ?? fallback
}

function translateStrategyReason(
  fallback: string,
  reasonKey: string | undefined,
  reasonParams: Readonly<Record<string, string | number>> | undefined,
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string,
): string {
  if (reasonKey === undefined) return fallback
  const params: Record<string, unknown> = { ...(reasonParams ?? {}) }
  if (params.cause === 'momentumNegative' || params.cause === 'belowBaseline') {
    const causeKey = `signal.strategy.cause.${params.cause}` as MarketLocaleKey
    const translated = t(causeKey)
    if (translated !== causeKey) params.cause = translated
  }
  const out = t(reasonKey as MarketLocaleKey, params)
  return out !== reasonKey ? out : fallback
}

function buildMarkersFromResult(
  bars: readonly Kline[],
  result: BacktestResult,
  strategyName: string,
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string,
): { markers: ChartSignalMarkerInput[]; hasOpenEntry: boolean } {
  const markers: ChartSignalMarkerInput[] = []
  // Index raw entry signals by bar index so entry arrows can show the trigger reason on hover.
  const entrySignalByFillBar = new Map<number, StrategySignal>()
  for (const sig of result.signals) {
    if (sig.action === 'entry' && sig.index + 1 < bars.length) {
      entrySignalByFillBar.set(sig.index + 1, sig)
    }
  }

  let lastClosedExitIdx = -1
  for (const tr of result.trades) {
    if (tr.exitIndex > lastClosedExitIdx) lastClosedExitIdx = tr.exitIndex
    const entrySig = entrySignalByFillBar.get(tr.entryIndex)
    const rawEntryReason = entrySig ? translateStrategyReason(entrySig.reason, entrySig.reasonKey, entrySig.reasonParams, t) : ''
    const entryReason = rawEntryReason
      ? `${strategyName} · ${rawEntryReason}`
      : `${strategyName} · ${t('signal.strategy.fillNote')}`
    markers.push({
      time: tr.entryTime,
      action: 'entry',
      price: tr.entryPrice,
      reason: entryReason,
    })
    const localizedExit = translateStrategyReason(tr.exitReason, tr.exitReasonKey, tr.exitReasonParams, t)
    markers.push({
      time: tr.exitTime,
      action: 'exit',
      price: tr.exitPrice,
      reason: `${strategyName} · ${localizedExit}`,
      trade: {
        entryPrice: tr.entryPrice,
        exitPrice: tr.exitPrice,
        returnPercent: tr.returnPercent,
        profit: tr.profit,
        holdingBars: tr.holdingBars,
      },
    })
  }

  // Include a still-open entry (if the strategy entered after the last closed trade)
  // so fresh signals at the right edge of the chart are not hidden.
  let hasOpenEntry = false
  for (let i = result.signals.length - 1; i >= 0; i--) {
    const sig = result.signals[i]!
    if (sig.index < lastClosedExitIdx) break
    if (sig.action === 'entry') {
      const fillIdx = sig.index + 1 < bars.length ? sig.index + 1 : sig.index
      const fillBar = bars[fillIdx]!
      const fillPrice = sig.index + 1 < bars.length ? fillBar.open : fillBar.close
      const note = sig.index + 1 < bars.length
        ? t('signal.strategy.openEntry')
        : t('signal.strategy.pendingEntry')
      const openReason = translateStrategyReason(sig.reason, sig.reasonKey, sig.reasonParams, t)
      markers.push({
        time: fillBar.openTime,
        action: 'entry',
        price: fillPrice,
        reason: `${strategyName} · ${note}${openReason ? ` (${openReason})` : ''}`,
      })
      hasOpenEntry = true
      break
    }
    if (sig.action === 'exit') break
  }

  markers.sort((a, b) => a.time - b.time)
  return { markers, hasOpenEntry }
}

export function evaluateStrategySignalsSync(input: {
  bars: readonly Kline[]
  strategy: StrategyDefinition
  params: Readonly<Record<string, number>>
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string
}): StrategySignalEvaluation {
  const { bars, strategy, params, t } = input
  const resolved = resolveStrategyParams(strategy, params)
  const result = run(bars, strategy, resolved)
  const strategyName = buildStrategyDisplayName(strategy, t)
  const { markers, hasOpenEntry } = buildMarkersFromResult(bars, result, strategyName, t)
  return {
    markers,
    metrics: result.metrics,
    tradeCount: result.trades.length,
    hasOpenEntry,
    barCount: bars.length,
  }
}

export async function evaluateStrategySignals(input: {
  bars: readonly Kline[]
  strategy: StrategyDefinition
  customRecord?: CustomStrategyRecord | undefined
  params: Readonly<Record<string, number>>
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string
}): Promise<StrategySignalEvaluation> {
  const { bars, strategy, customRecord, params, t } = input
  const resolved = resolveStrategyParams(strategy, params)
  if (customRecord === undefined) {
    return evaluateStrategySignalsSync({ bars, strategy, params: resolved, t })
  }
  const signals = (await workerComputeRunner(
    customRecord.computeSource,
    bars,
    resolved,
    STRATEGY_EVAL_TIMEOUT_MS,
  )) as StrategySignal[]
  const workerDef: StrategyDefinition = {
    id: strategy.id,
    horizon: strategy.horizon,
    name: strategy.name,
    summary: strategy.summary,
    params: strategy.params,
    compute: () => signals,
  }
  const result = run(bars, workerDef, resolved)
  const strategyName = buildStrategyDisplayName(strategy, t)
  const { markers, hasOpenEntry } = buildMarkersFromResult(bars, result, strategyName, t)
  return {
    markers,
    metrics: result.metrics,
    tradeCount: result.trades.length,
    hasOpenEntry,
    barCount: bars.length,
  }
}
