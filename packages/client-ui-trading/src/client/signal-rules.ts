/**
 * Configurable chart signal rules.
 *
 * A rule turns values already produced by @dshtrading/indicators into entry/exit
 * events on the active chart bars. The engine is pure: no React, DOM or network.
 * Markers are informational technical events, never orders.
 */
import type { IndicatorOutput, IndicatorRegistry } from '@dshtrading/indicators'
import type { MarketLocaleKey } from './contract.ts'
import type { Kline } from './types.ts'

export type SignalRuleType = 'ma-cross' | 'macd-cross' | 'rsi-levels' | 'kdj-cross' | 'price-ma-cross' | 'supertrend-flip'
export type SignalParamValue = number | string
export type SignalParams = Record<string, SignalParamValue>

export interface SignalRule {
  readonly id: string
  readonly type: SignalRuleType
  /** Empty string = use the localized default type name. */
  readonly name: string
  readonly enabled: boolean
  readonly params: SignalParams
  readonly entryColor: string
  readonly exitColor: string
  /** Ignore the still-forming last bar until it closes (default true). */
  readonly closedBarsOnly: boolean
}

export interface SignalFieldSpec {
  readonly key: string
  readonly labelKey: MarketLocaleKey
  readonly kind: 'number' | 'select'
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly integer?: boolean
  readonly options?: ReadonlyArray<{ readonly value: string; readonly label: string }>
}

export const SIGNAL_RULE_TYPES: readonly SignalRuleType[] = [
  'ma-cross', 'macd-cross', 'rsi-levels', 'kdj-cross', 'price-ma-cross', 'supertrend-flip',
]

const TYPE_NAME_KEYS: Record<SignalRuleType, MarketLocaleKey> = {
  'ma-cross': 'signal.type.maCross',
  'macd-cross': 'signal.type.macdCross',
  'rsi-levels': 'signal.type.rsiLevels',
  'kdj-cross': 'signal.type.kdjCross',
  'price-ma-cross': 'signal.type.priceMaCross',
  'supertrend-flip': 'signal.type.supertrendFlip',
}

const METHOD_OPTIONS = [
  { value: 'ema', label: 'EMA' },
  { value: 'sma', label: 'SMA' },
] as const

/** Parameter editors per rule type; the same schema clamps persisted values. */
export const SIGNAL_RULE_FIELDS: Record<SignalRuleType, readonly SignalFieldSpec[]> = {
  'ma-cross': [
    { key: 'fast', labelKey: 'signal.param.fast', kind: 'number', min: 2, max: 250, step: 1, integer: true },
    { key: 'slow', labelKey: 'signal.param.slow', kind: 'number', min: 3, max: 500, step: 1, integer: true },
    { key: 'maType', labelKey: 'signal.param.method', kind: 'select', options: METHOD_OPTIONS },
  ],
  'macd-cross': [
    { key: 'fast', labelKey: 'signal.param.fast', kind: 'number', min: 2, max: 100, step: 1, integer: true },
    { key: 'slow', labelKey: 'signal.param.slow', kind: 'number', min: 2, max: 200, step: 1, integer: true },
    { key: 'signal', labelKey: 'signal.param.signalPeriod', kind: 'number', min: 1, max: 60, step: 1, integer: true },
  ],
  'rsi-levels': [
    { key: 'period', labelKey: 'signal.param.period', kind: 'number', min: 2, max: 120, step: 1, integer: true },
    { key: 'entryLevel', labelKey: 'signal.param.entryLevel', kind: 'number', min: 1, max: 99, step: 1, integer: true },
    { key: 'exitLevel', labelKey: 'signal.param.exitLevel', kind: 'number', min: 1, max: 99, step: 1, integer: true },
  ],
  'kdj-cross': [
    { key: 'period', labelKey: 'signal.param.period', kind: 'number', min: 1, max: 120, step: 1, integer: true },
  ],
  'price-ma-cross': [
    { key: 'period', labelKey: 'signal.param.period', kind: 'number', min: 2, max: 250, step: 1, integer: true },
    { key: 'maType', labelKey: 'signal.param.method', kind: 'select', options: METHOD_OPTIONS },
  ],
  'supertrend-flip': [
    { key: 'period', labelKey: 'signal.param.period', kind: 'number', min: 2, max: 100, step: 1, integer: true },
    { key: 'multiplier', labelKey: 'signal.param.multiplier', kind: 'number', min: 1, max: 10, step: 0.1 },
  ],
}

interface RuleDefaults { params: SignalParams; entryColor: string; exitColor: string }

const RULE_DEFAULTS: Record<SignalRuleType, RuleDefaults> = {
  'ma-cross': { params: { fast: 12, slow: 26, maType: 'ema' }, entryColor: '#22c55e', exitColor: '#ef4444' },
  'macd-cross': { params: { fast: 12, slow: 26, signal: 9 }, entryColor: '#38bdf8', exitColor: '#fb923c' },
  'rsi-levels': { params: { period: 14, entryLevel: 30, exitLevel: 70 }, entryColor: '#a78bfa', exitColor: '#f472b6' },
  'kdj-cross': { params: { period: 9 }, entryColor: '#2dd4bf', exitColor: '#f59e0b' },
  'price-ma-cross': { params: { period: 20, maType: 'ema' }, entryColor: '#84cc16', exitColor: '#e11d48' },
  'supertrend-flip': { params: { period: 10, multiplier: 3 }, entryColor: '#4ade80', exitColor: '#f87171' },
}

const DEFAULT_RULE_ID = 'signal-ema-12-26'
const COLOR_RE = /^#[0-9a-f]{6}$/i

export function isSignalRuleType(value: unknown): value is SignalRuleType {
  return typeof value === 'string' && (SIGNAL_RULE_TYPES as readonly string[]).includes(value)
}

export function defaultSignalParams(type: SignalRuleType): SignalParams {
  return { ...RULE_DEFAULTS[type].params }
}

function clampField(spec: SignalFieldSpec, value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  let next = Math.min(spec.max ?? Number.MAX_SAFE_INTEGER, Math.max(spec.min ?? Number.MIN_SAFE_INTEGER, value))
  if (spec.integer === true) next = Math.round(next)
  return next
}

/** Clamp numeric/select parameters to the rule's schema, keeping defaults for absent fields. */
export function normalizeSignalParams(type: SignalRuleType, raw: unknown): SignalParams {
  const source = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
  const out: SignalParams = {}
  for (const field of SIGNAL_RULE_FIELDS[type]) {
    const fallback = RULE_DEFAULTS[type].params[field.key]!
    if (field.kind === 'select') {
      const value = typeof source[field.key] === 'string' ? source[field.key] as string : ''
      out[field.key] = field.options?.some(option => option.value === value) ? value : fallback
    } else {
      out[field.key] = clampField(field, source[field.key], fallback as number)
    }
  }
  return out
}

/** Normalize one persisted rule; unknown types are dropped. */
export function normalizeSignalRule(raw: unknown, index = 0): SignalRule | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (!isSignalRuleType(value.type)) return null
  const type = value.type
  const defaults = RULE_DEFAULTS[type]
  const id = typeof value.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value.id) ? value.id : `signal-${index + 1}`
  return {
    id,
    type,
    name: typeof value.name === 'string' ? value.name.trim().slice(0, 40) : '',
    enabled: value.enabled !== false,
    params: normalizeSignalParams(type, value.params),
    entryColor: typeof value.entryColor === 'string' && COLOR_RE.test(value.entryColor) ? value.entryColor.toLowerCase() : defaults.entryColor,
    exitColor: typeof value.exitColor === 'string' && COLOR_RE.test(value.exitColor) ? value.exitColor.toLowerCase() : defaults.exitColor,
    closedBarsOnly: value.closedBarsOnly !== false,
  }
}

/** Normalize a persisted list; non-arrays fall back to the built-in EMA(12/26) rule. */
export function normalizeSignalRules(raw: unknown): SignalRule[] {
  if (!Array.isArray(raw)) return defaultSignalRules()
  const seen = new Set<string>()
  const out: SignalRule[] = []
  for (const [index, item] of raw.entries()) {
    const rule = normalizeSignalRule(item, index)
    if (rule === null) continue
    const id = seen.has(rule.id) ? `${rule.id}-${index + 1}` : rule.id
    seen.add(id)
    out.push({ ...rule, id })
  }
  return out
}

/** Fresh installation: Signals still exposes the original EMA(12/26) crossover. */
export function defaultSignalRules(): SignalRule[] {
  return [{
    id: DEFAULT_RULE_ID,
    type: 'ma-cross',
    name: '',
    enabled: true,
    params: defaultSignalParams('ma-cross'),
    entryColor: RULE_DEFAULTS['ma-cross'].entryColor,
    exitColor: RULE_DEFAULTS['ma-cross'].exitColor,
    closedBarsOnly: true,
  }]
}

export function createSignalRule(type: SignalRuleType, id: string): SignalRule {
  return {
    id,
    type,
    name: '',
    enabled: true,
    params: defaultSignalParams(type),
    entryColor: RULE_DEFAULTS[type].entryColor,
    exitColor: RULE_DEFAULTS[type].exitColor,
    closedBarsOnly: true,
  }
}

export function signalRuleLabel(rule: SignalRule, t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string): string {
  const custom = rule.name.trim()
  return custom !== '' ? custom : signalRuleTypeLabel(rule.type, t)
}

export function signalRuleTypeLabel(type: SignalRuleType, t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string): string {
  return t(TYPE_NAME_KEYS[type])
}

type SignalTranslate = (key: MarketLocaleKey, params?: Record<string, unknown>) => string

export interface EvaluatedSignal {
  readonly ruleId: string
  readonly ruleName: string
  readonly ruleType: SignalRuleType
  readonly action: 'entry' | 'exit'
  readonly barIndex: number
  readonly time: number
  readonly price: number
  readonly color: string
  readonly reason: string
}

/**
 * Whether the right-most bar is still forming at `now` (ms). Connector bars carry
 * closeTime; a missing/invalid closeTime is treated as closed (conservative: show it).
 */
export function isLastBarForming(bars: readonly Kline[] | null | undefined, now: number): boolean {
  const last = bars?.[bars.length - 1]
  if (last === undefined || last.closeTime === undefined || !Number.isFinite(last.closeTime)) return false
  if (!Number.isFinite(last.openTime) || last.closeTime <= last.openTime) return false
  return now >= last.openTime && now <= last.closeTime
}

function numericParam(rule: SignalRule, key: string, fallback: number): number {
  const value = rule.params[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function stringParam(rule: SignalRule, key: string, fallback: string): string {
  const value = rule.params[key]
  return typeof value === 'string' ? value : fallback
}

function fmt(value: number, digits = 2): string {
  return value.toFixed(digits)
}

function outputMap(
  registry: IndicatorRegistry, id: string, params: Record<string, number>, bars: readonly Kline[], market?: string, symbol?: string,
): Map<string, IndicatorOutput> | null {
  const definition = registry.get(id)
  if (definition === undefined) return null
  try {
    const clamped = registry.clampParams(definition, params)
    return new Map(definition.compute(bars, clamped, { market, symbol }).map(output => [output.key, output]))
  } catch {
    return null
  }
}

function pickSeries(outputs: Map<string, IndicatorOutput> | null, ...keys: string[]): Array<readonly (number | undefined)[]> {
  const out: Array<readonly (number | undefined)[]> = []
  for (const key of keys) {
    const values = outputs?.get(key)?.values
    if (!Array.isArray(values)) return []
    out.push(values)
  }
  return out
}

interface Candidate {
  readonly index: number
  readonly action: 'entry' | 'exit'
  readonly detailKey: MarketLocaleKey
  readonly detailParams: Record<string, unknown>
}

function crossCandidates(
  fast: readonly (number | undefined)[], slow: readonly (number | undefined)[], limit: number, warmup: number,
  labels: { entryKey: MarketLocaleKey; exitKey: MarketLocaleKey; fastName: string; slowName: string; digits?: number },
): Candidate[] {
  const out: Candidate[] = []
  let prevDiff: number | null = null
  const digits = labels.digits ?? 2
  for (let i = 0; i < limit; i++) {
    const a = fast[i]
    const b = slow[i]
    if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) { prevDiff = null; continue }
    const diff = a - b
    if (i >= warmup && prevDiff !== null) {
      const params = { fast: labels.fastName, slow: labels.slowName, fastValue: fmt(a, digits), slowValue: fmt(b, digits) }
      if (prevDiff <= 0 && diff > 0) out.push({ index: i, action: 'entry', detailKey: labels.entryKey, detailParams: params })
      else if (prevDiff >= 0 && diff < 0) out.push({ index: i, action: 'exit', detailKey: labels.exitKey, detailParams: params })
    }
    prevDiff = diff
  }
  return out
}

function maOverlayParams(maType: string, fast?: number, slow?: number): { id: string; params: Record<string, number>; key: (period: number) => string; prefix: string } {
  const sma = maType === 'sma'
  // Two-average rules pass (fast, slow); single price-vs-MA rules pass only `slow`.
  const first = fast ?? slow ?? 0
  const second = fast === undefined ? 0 : (slow ?? 0)
  const params: Record<string, number> = { n1: first, n2: second, n3: 0, n4: 0, n5: 0, n6: 0 }
  return { id: sma ? 'ma' : 'ema', params, key: period => `${sma ? 'MA' : 'EMA'}${period}`, prefix: sma ? 'SMA' : 'EMA' }
}

function evaluateRule(
  rule: SignalRule, bars: readonly Kline[], registry: IndicatorRegistry, market: string | undefined, symbol: string | undefined, limit: number,
): Candidate[] {
  if (limit < 2) return []
  if (rule.type === 'ma-cross') {
    const fast = numericParam(rule, 'fast', 12)
    const slow = numericParam(rule, 'slow', 26)
    const maType = stringParam(rule, 'maType', 'ema')
    const ma = maOverlayParams(maType, fast, slow)
    const outputs = outputMap(registry, ma.id, ma.params, bars, market, symbol)
    const series = pickSeries(outputs, ma.key(fast), ma.key(slow))
    if (series.length !== 2) return []
    return crossCandidates(series[0]!, series[1]!, limit, Math.max(26, Math.round(slow)), {
      entryKey: 'signal.reason.golden', exitKey: 'signal.reason.death', fastName: `${ma.prefix}${fast}`, slowName: `${ma.prefix}${slow}`,
    })
  }
  if (rule.type === 'macd-cross') {
    const fast = numericParam(rule, 'fast', 12)
    const slow = numericParam(rule, 'slow', 26)
    const signal = numericParam(rule, 'signal', 9)
    const outputs = outputMap(registry, 'macd', { fast, slow, signal }, bars, market, symbol)
    const series = pickSeries(outputs, 'DIF', 'DEA')
    if (series.length !== 2) return []
    return crossCandidates(series[0]!, series[1]!, limit, Math.max(26, Math.round(slow)) + Math.round(signal), {
      entryKey: 'signal.reason.golden', exitKey: 'signal.reason.death', fastName: 'DIF', slowName: 'DEA', digits: 3,
    })
  }
  if (rule.type === 'rsi-levels') {
    const period = Math.round(numericParam(rule, 'period', 14))
    const entryLevel = numericParam(rule, 'entryLevel', 30)
    const exitLevel = numericParam(rule, 'exitLevel', 70)
    const outputs = outputMap(registry, 'rsi', { n: period }, bars, market, symbol)
    const series = pickSeries(outputs, `RSI${period}`)[0]
    if (series === undefined) return []
    const out: Candidate[] = []
    let prev: number | undefined
    for (let i = 0; i < limit; i++) {
      const cur = series[i]
      if (cur === undefined || !Number.isFinite(cur)) { prev = undefined; continue }
      if (prev !== undefined) {
        if (prev <= entryLevel && cur > entryLevel) out.push({ index: i, action: 'entry', detailKey: 'signal.reason.rsiEntry', detailParams: { period, level: entryLevel, value: fmt(cur, 1) } })
        else if (prev >= exitLevel && cur < exitLevel) out.push({ index: i, action: 'exit', detailKey: 'signal.reason.rsiExit', detailParams: { period, level: exitLevel, value: fmt(cur, 1) } })
      }
      prev = cur
    }
    return out
  }
  if (rule.type === 'kdj-cross') {
    const period = Math.round(numericParam(rule, 'period', 9))
    const outputs = outputMap(registry, 'kdj', { n: period }, bars, market, symbol)
    const series = pickSeries(outputs, 'K', 'D')
    if (series.length !== 2) return []
    return crossCandidates(series[0]!, series[1]!, limit, Math.max(9, period + 2), {
      entryKey: 'signal.reason.golden', exitKey: 'signal.reason.death', fastName: 'K', slowName: 'D',
    })
  }
  if (rule.type === 'price-ma-cross') {
    const period = Math.round(numericParam(rule, 'period', 20))
    const maType = stringParam(rule, 'maType', 'ema')
    const ma = maOverlayParams(maType, undefined, period)
    const outputs = outputMap(registry, ma.id, ma.params, bars, market, symbol)
    const series = pickSeries(outputs, ma.key(period))[0]
    if (series === undefined) return []
    const closes = bars.map(bar => bar.close)
    return crossCandidates(closes, series, limit, period, {
      entryKey: 'signal.reason.priceAbove', exitKey: 'signal.reason.priceBelow', fastName: 'Close', slowName: `${ma.prefix}${period}`,
    })
  }
  // supertrend-flip: UP values are defined only in a bullish regime, DN only bearish.
  const period = Math.round(numericParam(rule, 'period', 10))
  const multiplier = numericParam(rule, 'multiplier', 3)
  const outputs = outputMap(registry, 'supertrend', { period, mult: multiplier }, bars, market, symbol)
  const up = outputs?.get('UP')?.values
  const down = outputs?.get('DN')?.values
  if (!Array.isArray(up) || !Array.isArray(down)) return []
  const out: Candidate[] = []
  let prev: 'up' | 'down' | null = null
  for (let i = 0; i < limit; i++) {
    const trend: 'up' | 'down' | null = typeof up[i] === 'number' && Number.isFinite(up[i]) ? 'up' : typeof down[i] === 'number' && Number.isFinite(down[i]) ? 'down' : null
    if (trend === null) continue
    const close = bars[i]?.close
    if (prev !== null && trend !== prev && close !== undefined) {
      out.push({
        index: i,
        action: trend === 'up' ? 'entry' : 'exit',
        detailKey: trend === 'up' ? 'signal.reason.supertrendEntry' : 'signal.reason.supertrendExit',
        detailParams: { close: fmt(close), period, multiplier },
      })
    }
    prev = trend
  }
  return out
}

/**
 * Evaluate every enabled rule against the current bars. With `formingLastBar`
 * true, rules marked closedBarsOnly skip the last (still moving) bar.
 */
export function evaluateSignalRules(input: {
  readonly bars: readonly Kline[]
  readonly rules: readonly SignalRule[]
  readonly registry: IndicatorRegistry
  readonly t: SignalTranslate
  readonly market?: string | undefined
  readonly symbol?: string | undefined
  readonly formingLastBar?: boolean | undefined
}): EvaluatedSignal[] {
  const { bars, rules, registry, t, market, symbol } = input
  if (bars.length === 0) return []
  const events: EvaluatedSignal[] = []
  for (const rule of rules) {
    if (!rule.enabled) continue
    const limit = rule.closedBarsOnly && input.formingLastBar === true ? bars.length - 1 : bars.length
    const label = signalRuleLabel(rule, t)
    for (const candidate of evaluateRule(rule, bars, registry, market, symbol, limit)) {
      const bar = bars[candidate.index]
      if (bar === undefined) continue
      const detail = t(candidate.detailKey, candidate.detailParams)
      events.push({
        ruleId: rule.id,
        ruleName: label,
        ruleType: rule.type,
        action: candidate.action,
        barIndex: candidate.index,
        time: bar.openTime,
        price: bar.close,
        color: candidate.action === 'entry' ? rule.entryColor : rule.exitColor,
        reason: `${label}: ${detail}`,
      })
    }
  }
  return events.sort((a, b) => a.time - b.time || a.ruleId.localeCompare(b.ruleId))
}
