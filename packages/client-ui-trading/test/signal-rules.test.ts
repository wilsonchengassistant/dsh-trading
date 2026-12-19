/**
 * Configurable signal rules: schema normalization, indicator-backed evaluation,
 * closed-bar confirmation and the persisted rule-list operations.
 */
import { describe, expect, it } from 'vitest'
import { createIndicatorRegistry, presetDefinitions, type IndicatorDefinition } from '@dshtrading/indicators'
import { supertrendDefinition } from '../../indicator-supertrend/src/client/index.ts'
import { en } from '../src/client/locales.ts'
import {
  createSignalRule, defaultSignalRules, evaluateSignalRules, isLastBarForming, normalizeSignalRule, normalizeSignalRules,
  signalRuleLabel, type SignalRule,
} from '../src/client/signal-rules.ts'
import { createSignalRulesStore } from '../src/client/signal-rules-store.ts'
import type { Kline } from '../src/client/types.ts'

const t = (key: keyof typeof en, params?: Record<string, unknown>): string => {
  let text: string = en[key] ?? key
  for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value))
  return text
}

function registry() {
  const reg = createIndicatorRegistry()
  for (const definition of [...presetDefinitions(), supertrendDefinition()]) reg.register(definition)
  return reg
}

function barsFrom(closes: readonly number[]): Kline[] {
  const start = Date.UTC(2026, 11, 18, 14, 30)
  return closes.map((close, i) => ({
    openTime: start + i * 60_000,
    open: i === 0 ? close : closes[i - 1]!,
    high: close + 0.4,
    low: close - 0.4,
    close,
    volume: 1000 + i,
    closeTime: start + i * 60_000 + 59_999,
  }))
}

const downThenUp: number[] = [
  ...Array.from({ length: 40 }, (_, i) => 100 - i * 0.8),
  ...Array.from({ length: 35 }, (_, i) => 68.8 + i * 1.15),
]
const upThenDown: number[] = [
  ...Array.from({ length: 40 }, (_, i) => 100 + i * 0.8),
  ...Array.from({ length: 35 }, (_, i) => 131.2 - i * 1.15),
]

function rule(overrides: Partial<SignalRule> & Pick<SignalRule, 'type'>): SignalRule {
  return { ...createSignalRule(overrides.type, `test-${overrides.type}`), closedBarsOnly: false, ...overrides }
}

describe('signal rule schema', () => {
  it('user: fresh settings seed the legacy EMA(12/26) crossover as the only enabled rule', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const rules = defaultSignalRules()
    expect(rules).toHaveLength(1)
    expect(rules[0]).toMatchObject({
      id: 'signal-ema-12-26', type: 'ma-cross', enabled: true, closedBarsOnly: true,
      params: { fast: 12, slow: 26, maType: 'ema' }, entryColor: '#22c55e', exitColor: '#ef4444',
    })
    expect(signalRuleLabel(rules[0]!, t)).toBe('Moving-average crossover (EMA / SMA)')
  })

  it('user: malformed stored rules are dropped and out-of-range parameters clamp to their schemas', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const normalized = normalizeSignalRule({
      id: 'bad id!', type: 'rsi-levels', name: '  My RSI  ', enabled: false,
      params: { period: 0, entryLevel: 500, exitLevel: -20 }, entryColor: 'red', exitColor: '#ABCDEF', closedBarsOnly: false,
    }, 2)
    expect(normalized).toMatchObject({
      id: 'signal-3', type: 'rsi-levels', name: 'My RSI', enabled: false,
      params: { period: 2, entryLevel: 99, exitLevel: 1 }, entryColor: '#a78bfa', exitColor: '#abcdef', closedBarsOnly: false,
    })
    expect(normalizeSignalRule({ type: 'unknown' })).toBeNull()
    expect(normalizeSignalRules({ nope: true })).toEqual(defaultSignalRules())
    expect(normalizeSignalRules([{ id: 'dup', type: 'kdj-cross' }, { id: 'dup', type: 'macd-cross' }]).map(r => r.id)).toEqual(['dup', 'dup-2'])
  })

  it('user: an empty stored list stays empty (all rules may be removed explicitly)', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    expect(normalizeSignalRules([])).toEqual([])
  })
})

describe('indicator-backed evaluation', () => {
  it('user: EMA crossover emits an entry when the fast line crosses above the slow line with rule metadata', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const events = evaluateSignalRules({ bars: barsFrom(downThenUp), rules: defaultSignalRules(), registry: registry(), t })
    expect(events.length).toBeGreaterThan(0)
    expect(events.some(event => event.action === 'entry')).toBe(true)
    expect(events.every(event => event.ruleId === 'signal-ema-12-26' && event.ruleType === 'ma-cross')).toBe(true)
    const entry = events.find(event => event.action === 'entry')!
    expect(entry.color).toBe('#22c55e')
    expect(entry.reason).toContain('EMA12 crossed above EMA26')
    expect(entry.time).toBe(barsFrom(downThenUp)[entry.barIndex]!.openTime)
    expect(entry.price).toBeCloseTo(barsFrom(downThenUp)[entry.barIndex]!.close, 8)
  })

  it('user: SMA 9/21 crossover and coloured exit markers are configurable per rule', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const custom = rule({ type: 'ma-cross', params: { fast: 9, slow: 21, maType: 'sma' }, entryColor: '#112233', exitColor: '#abcdef' })
    const events = evaluateSignalRules({ bars: barsFrom(upThenDown), rules: [custom], registry: registry(), t })
    const exit = events.find(event => event.action === 'exit')
    expect(exit).toBeDefined()
    expect(exit!.reason).toContain('SMA9 crossed below SMA21')
    expect(exit!.color).toBe('#abcdef')
  })

  it('user: MACD crossover uses DIF crossing DEA with adjustable periods', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const custom = rule({ type: 'macd-cross', params: { fast: 12, slow: 26, signal: 9 }, entryColor: '#38bdf8' })
    const events = evaluateSignalRules({ bars: barsFrom(downThenUp), rules: [custom], registry: registry(), t })
    const entry = events.find(event => event.action === 'entry')
    expect(entry).toBeDefined()
    expect(entry!.reason).toContain('DIF crossed above DEA')
    expect(entry!.color).toBe('#38bdf8')
  })

  it('user: RSI levels emit an entry on crossing above the oversold level and an exit on crossing below the exit level', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const custom = rule({ type: 'rsi-levels', params: { period: 14, entryLevel: 30, exitLevel: 70 } })
    const entry = evaluateSignalRules({ bars: barsFrom(downThenUp), rules: [custom], registry: registry(), t }).find(event => event.action === 'entry')
    expect(entry).toBeDefined()
    expect(entry!.reason).toMatch(/RSI\(14\) crossed above 30/)
    const exit = evaluateSignalRules({ bars: barsFrom(upThenDown), rules: [custom], registry: registry(), t }).find(event => event.action === 'exit')
    expect(exit).toBeDefined()
    expect(exit!.reason).toMatch(/RSI\(14\) crossed below 70/)
  })

  it('user: KDJ and price-vs-EMA rules derive their crosses from the registered indicators', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const reg = registry()
    const kdj = rule({ type: 'kdj-cross', params: { period: 9 } })
    const kdjEntry = evaluateSignalRules({ bars: barsFrom(downThenUp), rules: [kdj], registry: reg, t }).find(event => event.action === 'entry')
    expect(kdjEntry?.reason).toContain('K crossed above D')
    const priceMa = rule({ type: 'price-ma-cross', params: { period: 20, maType: 'ema' } })
    const maEntry = evaluateSignalRules({ bars: barsFrom(downThenUp), rules: [priceMa], registry: reg, t }).find(event => event.action === 'entry')
    expect(maEntry?.reason).toContain('Close crossed above EMA20')
  })

  it('user: SuperTrend flip maps bearish→bullish to entry and bullish→bearish to exit', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const custom = rule({ type: 'supertrend-flip', params: { period: 10, multiplier: 3 } })
    const events = evaluateSignalRules({ bars: barsFrom([...downThenUp, ...upThenDown.slice(40)]), rules: [custom], registry: registry(), t })
    expect(events.some(event => event.action === 'entry' && event.reason.includes('flipped bullish'))).toBe(true)
    expect(events.some(event => event.action === 'exit' && event.reason.includes('flipped bearish'))).toBe(true)
  })

  it('user: disabled rules and unavailable indicator plugins emit nothing', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const disabled = { ...defaultSignalRules()[0]!, enabled: false }
    expect(evaluateSignalRules({ bars: barsFrom(downThenUp), rules: [disabled], registry: registry(), t })).toEqual([])
    const emptyRegistry = createIndicatorRegistry()
    expect(evaluateSignalRules({ bars: barsFrom(downThenUp), rules: defaultSignalRules(), registry: emptyRegistry, t })).toEqual([])
    const supertrend = rule({ type: 'supertrend-flip' })
    expect(evaluateSignalRules({ bars: barsFrom(downThenUp), rules: [supertrend], registry: createIndicatorRegistry(), t })).toEqual([])
  })
})

describe('closed-bar confirmation', () => {
  const deterministicRsi: IndicatorDefinition = {
    id: 'rsi', pane: 'sub', title: 'RSI fixture',
    params: [{ key: 'n', label: 'period', default: 14, min: 2, max: 120 }],
    compute(_bars, params) {
      return [{ key: `RSI${params.n}`, kind: 'line', color: '#fff', values: [undefined, 25, 35] }]
    },
  }

  it('user: drops a signal on the still-forming last bar only when closed-bars-only is enabled', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const reg = createIndicatorRegistry()
    reg.register(deterministicRsi)
    const bars = barsFrom([100, 100, 100])
    const confirmed = rule({ type: 'rsi-levels', closedBarsOnly: true })
    const provisional = rule({ type: 'rsi-levels', closedBarsOnly: false })
    expect(evaluateSignalRules({ bars, rules: [confirmed], registry: reg, t, formingLastBar: true })).toEqual([])
    expect(evaluateSignalRules({ bars, rules: [provisional], registry: reg, t, formingLastBar: true }).map(e => e.barIndex)).toEqual([2])
    expect(evaluateSignalRules({ bars, rules: [confirmed], registry: reg, t, formingLastBar: false }).map(e => e.barIndex)).toEqual([2])
  })

  it('user: recognizes a forming bar only while now lies inside its open/close timestamps', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const bars = barsFrom([100, 101])
    const last = bars[bars.length - 1]!
    expect(isLastBarForming(bars, last.openTime + 1)).toBe(true)
    expect(isLastBarForming(bars, last.closeTime! + 1)).toBe(false)
    expect(isLastBarForming([{ ...last, closeTime: undefined }], last.openTime + 1)).toBe(false)
  })
})

describe('signal rule list operations', () => {
  it('user: add, edit, clamp and remove persist through the observable snapshot', () => {
    // Given a deterministic signal-rule scenario
    // When the public rule API is exercised
    // Then the documented contract holds
    const store = createSignalRulesStore('__signal_rules_test_storage__')
    expect(store.getSnapshot()).toHaveLength(1)
    const seen: Array<readonly SignalRule[]> = []
    store.subscribe(() => { seen.push(store.getSnapshot()) })
    const added = store.add('rsi-levels')
    expect(store.getSnapshot()).toHaveLength(2)
    store.edit(added.id, { enabled: false, name: '  Oversold rebound ', params: { period: 0, entryLevel: 200 } })
    const edited = store.getSnapshot().find(item => item.id === added.id)!
    expect(edited).toMatchObject({ enabled: false, name: 'Oversold rebound', params: { period: 2, entryLevel: 99, exitLevel: 70 } })
    store.edit(added.id, { params: { exitLevel: 80 } })
    expect(store.getSnapshot().find(item => item.id === added.id)!.params).toEqual({ period: 2, entryLevel: 99, exitLevel: 80 })
    store.remove(defaultSignalRules()[0]!.id)
    expect(store.getSnapshot().map(item => item.id)).toEqual([added.id])
    expect(seen.length).toBeGreaterThanOrEqual(4)
  })
})
