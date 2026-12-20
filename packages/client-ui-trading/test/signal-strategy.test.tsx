/**
 * Regression tests for the Signals popover's mutually exclusive Rules / Strategy mode,
 * buffered strategy parameters + Apply flow, and hover-only trade marker evaluation.
 *
 * @vitest-environment jsdom
 */
import { useState, useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { strategyParadigms } from '@dshtrading/strategies'
import type { MarketLocaleKey } from '../src/client/contract.ts'
import { en } from '../src/client/locales.ts'
import { SignalSettings } from '../src/client/SignalSettings.tsx'
import { MarkerTooltip } from '../src/client/MarkerTooltip.tsx'
import { createSignalRulesStore } from '../src/client/signal-rules-store.ts'
import { createSignalConfigStore } from '../src/client/signal-strategy-store.ts'
import { evaluateStrategySignalsSync } from '../src/client/signal-strategy-eval.ts'
import type { Kline } from '../src/client/types.ts'

afterEach(() => { cleanup() })

const t = (key: MarketLocaleKey, params?: Record<string, unknown>): string => {
  let text: string = en[key] ?? key
  for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value))
  return text
}

function buildTrendSeries(count = 260): Kline[] {
  const bars: Kline[] = []
  for (let i = 0; i < count; i++) {
    // Downtrend -> strong rally -> pullback so EMA/SMA crossover fires closed trades +/or open entry
    const wave = i < 90 ? 120 - i * 0.25 : i < 190 ? 97.5 + (i - 90) * 0.7 : 167.5 - (i - 190) * 0.45
    const close = Math.max(20, wave + Math.sin(i / 5) * 2)
    bars.push({
      openTime: 1_700_000_000_000 + i * 86_400_000,
      closeTime: 1_700_000_000_000 + i * 86_400_000 + 86_399_999,
      open: close * 0.996,
      high: close * 1.01,
      low: close * 0.99,
      close,
      volume: 1_000_000,
    })
  }
  return bars
}

function buildOpenEntrySeries(count = 160): Kline[] {
  const bars: Kline[] = []
  for (let i = 0; i < count; i++) {
    // Flat/down then steady breakout rally so EMA crossover stays open at the end
    const close = i < 90 ? 100 - i * 0.1 : 91 + (i - 90) * 1.2
    bars.push({
      openTime: 1_700_000_000_000 + i * 86_400_000,
      closeTime: 1_700_000_000_000 + i * 86_400_000 + 86_399_999,
      open: close * 0.997,
      high: close * 1.008,
      low: close * 0.992,
      close,
      volume: 1_000_000,
    })
  }
  return bars
}

describe('signal-strategy-eval', () => {
  it('user: maps closed trades with hover-only trade metrics and preserves open unclosed entries', () => {
    // Given a series with a closed crossover round trip
    const bars = buildTrendSeries(260)
    const ema = strategyParadigms.find(s => s.id === 'ema-crossover')!
    const evalClosed = evaluateStrategySignalsSync({
      bars,
      strategy: ema,
      params: { fastPeriod: 10, slowPeriod: 30 },
      t,
    })
    // Then entry and exit markers carry reasons, and exit markers carry trade stats for hover tooltip
    expect(evalClosed.tradeCount).toBeGreaterThanOrEqual(1)
    const exitMarker = evalClosed.markers.find(m => m.action === 'exit')!
    expect(exitMarker).toBeDefined()
    expect(exitMarker.trade).toBeDefined()
    expect(Number.isFinite(exitMarker.trade!.returnPercent)).toBe(true)
    expect(exitMarker.trade!.holdingBars).toBeGreaterThan(0)
    expect(exitMarker.reason).toContain('EMA crossover')

    // Given a breakout series whose latest entry is still open
    const openBars = buildOpenEntrySeries(160)
    const evalOpen = evaluateStrategySignalsSync({
      bars: openBars,
      strategy: ema,
      params: { fastPeriod: 10, slowPeriod: 30 },
      t,
    })
    // Then the unclosed entry is still surfaced as a chart marker
    expect(evalOpen.hasOpenEntry).toBe(true)
    expect(evalOpen.markers.some(m => m.action === 'entry' && m.reason.includes('Open position'))).toBe(true)
  })
})

describe('SignalSettings Rules / Strategy mode switch', () => {
  function Harness({ storageKey, barCount = 500, interval = '1d', initialShow = false }: {
    storageKey: string
    barCount?: number
    interval?: string
    initialShow?: boolean
  }): React.JSX.Element {
    const [rulesStore] = useState(() => createSignalRulesStore(`${storageKey}-rules`))
    const [configStore] = useState(() => createSignalConfigStore(`${storageKey}-config`))
    const [showSignals, setShowSignals] = useState(initialShow)
    const rules = useSyncExternalStore(rulesStore.subscribe, rulesStore.getSnapshot)
    const config = useSyncExternalStore(configStore.subscribe, configStore.getSnapshot)
    const activeStrat = strategyParadigms.find(s => s.id === config.strategyId) ?? strategyParadigms[0]!
    const evalRes = config.mode === 'strategy'
      ? evaluateStrategySignalsSync({
        bars: buildTrendSeries(Math.max(barCount, 120)),
        strategy: activeStrat,
        params: config.paramsMap[activeStrat.id] ?? {},
        t,
      })
      : null
    return (
      <SignalSettings
        t={t}
        mode={config.mode}
        onModeChange={m => { configStore.setMode(m) }}
        rules={rules}
        showSignals={showSignals}
        onToggleSignals={() => { setShowSignals(v => !v) }}
        onAdd={() => {}}
        onEdit={() => {}}
        onRemove={() => {}}
        strategies={strategyParadigms}
        strategyConfig={config}
        strategyEval={evalRes}
        chartInterval={interval}
        barCount={barCount}
        onApplyStrategy={(id, params) => { configStore.applyStrategy(id, params) }}
        onClose={() => {}}
      />
    )
  }

  it('user: switches to Strategy mode, edits draft params without committing until Apply, disables Apply on invalid draft, and shows metrics after Apply', () => {
    // Given the popover initially opened in Rules mode with signals hidden
    const { container, getByRole, queryByRole } = render(
      <Harness storageKey="__signal_strategy_ui_a__" barCount={260} interval="1h" initialShow={false} />,
    )
    expect(container.querySelector('[data-signal-rule]')).not.toBeNull()
    expect(container.querySelector('[data-dshtrading-signal-strategy-card]')).toBeNull()

    // When switching to Strategy mode
    fireEvent.click(getByRole('tab', { name: en['signal.mode.strategy'] }))
    // Then rules editor is hidden (mutually exclusive) and strategy selector + non-daily warning show
    expect(container.querySelector('[data-signal-rule]')).toBeNull()
    expect(container.querySelector('[data-dshtrading-signal-strategy-card]')).not.toBeNull()
    expect(container.textContent).toContain('Interval is 1h')

    // Select EMA crossover and adjust draft params before Apply
    const select = container.querySelector<HTMLSelectElement>('[data-dshtrading-signal-strategy-select]')!
    fireEvent.change(select, { target: { value: 'ema-crossover' } })
    const fastInput = container.querySelector<HTMLInputElement>('[data-signal-param="fastPeriod"]')!
    const slowInput = container.querySelector<HTMLInputElement>('[data-signal-param="slowPeriod"]')!
    const applyBtn = container.querySelector<HTMLButtonElement>('[data-dshtrading-signal-strategy-apply]')!

    // Typing an invalid value below min disables Apply and shows inline red error
    fireEvent.change(fastInput, { target: { value: '2' } })
    expect(getByRole('alert').textContent).toBe('Minimum is 5')
    expect(applyBtn.disabled).toBe(true)

    // Fixing draft params clears error and re-enables Apply; metrics strip stays hidden until Apply
    fireEvent.change(fastInput, { target: { value: '10' } })
    fireEvent.change(slowInput, { target: { value: '30' } })
    expect(queryByRole('alert')).toBeNull()
    expect(applyBtn.disabled).toBe(false)
    expect(container.querySelector('[data-dshtrading-signal-strategy-metrics]')).toBeNull()

    // Clicking Apply commits strategy + params, turns signals on, and displays the summary strip
    fireEvent.click(applyBtn)
    expect(container.querySelector('[data-dshtrading-signal-strategy-metrics]')).not.toBeNull()
    expect(container.textContent).not.toContain(en['signal.hiddenHint'])

    // Switching back to Rules hides the Strategy card
    fireEvent.click(getByRole('tab', { name: en['signal.mode.rules'] }))
    expect(container.querySelector('[data-dshtrading-signal-strategy-card]')).toBeNull()
    expect(container.querySelector('[data-signal-rule]')).not.toBeNull()
  })

  it('user: sees Price rounded to 2 decimal places and Return % without misleading dollar P/L in MarkerTooltip', () => {
    const view = render(
      <MarkerTooltip
        x={40}
        y={40}
        containerWidth={800}
        containerHeight={600}
        t={t}
        signal={{
          action: 'exit',
          price: 311.55999755859375,
          reason: 'SMA5 crosses below SMA20',
          time: 1_796_826_600_000,
          trade: { entryPrice: 328.0, exitPrice: 311.56, returnPercent: -5.21, profit: -3260.3249, holdingBars: 3 },
        }}
      />,
    )
    expect(view.container.textContent).toContain('311.56')
    expect(view.container.textContent).not.toContain('311.55999755859375')
    expect(view.container.textContent).toContain('-5.21%')
    expect(view.container.textContent).not.toContain('3,260.32')
    expect(view.container.textContent).not.toContain(en['tooltip.label.profit'])
  })
})
