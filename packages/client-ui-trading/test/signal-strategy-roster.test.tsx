/**
 * Regression test verifying QuoteStage loads both built-in and custom strategies
 * (via async validateCustomStrategy) into the Signals -> Strategy dropdown, and
 * passes updated signalMarkers into TvChart when applying built-in or custom strategies.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { presetDefinitions } from '@dshtrading/indicators'
import { builtinStrategyRecord, strategyParadigms } from '@dshtrading/strategies'

const seenMarkerCounts: number[] = []
vi.mock('../src/client/TvChart.tsx', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>()
  return {
    ...mod,
    TvChart: (props: { signalMarkers?: readonly unknown[] }) => {
      seenMarkerCounts.push(props.signalMarkers?.length ?? 0)
      return <div data-testid="mock-tv-chart">{props.signalMarkers?.length ?? 0}</div>
    },
  }
})

import { indicators } from '../src/client/indicator-registry.ts'
import { QuoteStage } from '../src/client/QuoteStage.tsx'
import { en } from '../src/client/locales.ts'
import type { MarketLocaleKey } from '../src/client/contract.ts'
import type { SelectionState } from '../src/client/store.ts'
import type { ChartState } from '../src/client/chart-state.ts'
import type { Kline } from '../src/client/types.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
  seenMarkerCounts.length = 0
})

const t = (key: MarketLocaleKey, params?: Record<string, unknown>): string => {
  let text: string = en[key] ?? key
  for (const [k, v] of Object.entries(params ?? {})) text = text.replaceAll(`{${k}}`, String(v))
  return text
}

function buildBars(count = 260): Kline[] {
  const bars: Kline[] = []
  for (let i = 0; i < count; i++) {
    const close = 100 + Math.sin(i / 8) * 18 + i * 0.15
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

describe('QuoteStage Strategy signals dropdown & Apply flow', () => {
  it('user: sees all built-in + custom strategies in the dropdown and updates chart markers on Apply', async () => {
    for (const def of presetDefinitions()) indicators.register(def)
    const emaRec = { ...builtinStrategyRecord(strategyParadigms.find(s => s.id === 'ema-crossover')!), id: 'custom-ema-a', title: 'Custom EMA A' }
    const smaRec = { ...builtinStrategyRecord(strategyParadigms.find(s => s.id === 'sma-baseline')!), id: 'custom-sma-b', title: 'Custom SMA B' }
    const bars = buildBars(260)

    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input)
      if (url.includes('/strategies/custom')) return new Response(JSON.stringify({ strategies: [emaRec, smaRec] }), { status: 200 })
      if (url.includes('/strategies/tombstones')) return new Response(JSON.stringify({ deleted: [] }), { status: 200 })
      if (url.includes('/klines?')) return new Response(JSON.stringify({ klines: bars }), { status: 200 })
      if (url.includes('/news?')) return new Response(JSON.stringify({ ok: true, items: [], unavailable: [] }), { status: 200 })
      return new Response(JSON.stringify({ tickers: {}, markets: [{ id: 'us' }], symbols: [] }), { status: 200 })
    }) as typeof globalThis.fetch

    try {
      const view = render(
        <QuoteStage
          t={t}
          useSelection={<T,>(sel: (s: SelectionState) => T): T => sel({ instrument: { market: 'us', symbol: 'AVGO' } })}
          useChart={<T,>(sel: (s: ChartState) => T): T => sel({ instances: [] })}
          toggleIndicator={() => {}}
          setIndicatorParams={() => {}}
          setIndicatorVisible={() => {}}
          setIndicatorScope={() => {}}
          removeIndicator={() => {}}
          deleteIndicator={async () => true}
        />,
      )

      fireEvent.click(view.container.querySelector('[data-dshtrading-signals-config]')!)
      fireEvent.click(view.container.querySelector('[data-dshtrading-signal-mode="strategy"]')!)

      await waitFor(() => {
        const sel = view.container.querySelector<HTMLSelectElement>('[data-dshtrading-signal-strategy-select]')
        expect(sel?.options.length).toBe(strategyParadigms.length + 2)
      })

      const select = view.container.querySelector<HTMLSelectElement>('[data-dshtrading-signal-strategy-select]')!
      const values = [...select.options].map(o => o.value)
      expect(values).toContain('custom-ema-a')
      expect(values).toContain('custom-sma-b')

      // Apply built-in RSI reversion -> chart receives markers
      fireEvent.change(select, { target: { value: 'rsi-reversion' } })
      fireEvent.click(view.container.querySelector('[data-dshtrading-signal-strategy-apply]')!)
      await waitFor(() => {
        expect(Number(view.getByTestId('mock-tv-chart').textContent)).toBeGreaterThan(0)
      })
      const rsiCount = Number(view.getByTestId('mock-tv-chart').textContent)

      // Apply built-in Donchian breakout -> chart marker count changes immediately
      fireEvent.change(select, { target: { value: 'donchian-breakout' } })
      fireEvent.click(view.container.querySelector('[data-dshtrading-signal-strategy-apply]')!)
      await waitFor(() => {
        const count = Number(view.getByTestId('mock-tv-chart').textContent)
        expect(count).toBeGreaterThan(0)
        expect(count).not.toBe(rsiCount)
      })

      // Apply custom strategy -> worker/fallback evaluation returns markers too
      fireEvent.change(select, { target: { value: 'custom-ema-a' } })
      fireEvent.click(view.container.querySelector('[data-dshtrading-signal-strategy-apply]')!)
      await waitFor(() => {
        expect(Number(view.getByTestId('mock-tv-chart').textContent)).toBeGreaterThan(0)
        expect(view.container.querySelector('[data-dshtrading-signal-strategy-metrics]')).not.toBeNull()
      })

      // Quote -> Strategies button: syncs draft strategy + params and requests 'strategy' stage view
      const navEvents: Array<{ type: string; detail: unknown }> = []
      const onStage = (e: Event) => navEvents.push({ type: e.type, detail: (e as CustomEvent).detail })
      const onStratSync = (e: Event) => navEvents.push({ type: e.type, detail: (e as CustomEvent).detail })
      window.addEventListener('dshtrading:stage-view-request', onStage)
      window.addEventListener('dshtrading:strategy-view-sync', onStratSync)
      try {
        fireEvent.change(select, { target: { value: 'ema-crossover' } })
        const fastInput = view.container.querySelector<HTMLInputElement>('[data-signal-param="fastPeriod"]')!
        const slowInput = view.container.querySelector<HTMLInputElement>('[data-signal-param="slowPeriod"]')!
        fireEvent.change(fastInput, { target: { value: '9' } })
        fireEvent.change(slowInput, { target: { value: '100' } })
        fireEvent.click(view.container.querySelector('[data-dshtrading-signal-open-strategies]')!)

        const stored = JSON.parse(localStorage.getItem('dshtrading.strategy.v1')!)
        expect(stored.section).toBe('quant')
        expect(stored.horizon).toBe('swing')
        expect(stored.strategyId).toBe('ema-crossover')
        expect(stored.paramsMap['ema-crossover']).toEqual({ fastPeriod: 9, slowPeriod: 100 })
        expect(navEvents.some(e => e.type === 'dshtrading:strategy-view-sync' && (e.detail as { strategyId: string }).strategyId === 'ema-crossover')).toBe(true)
        expect(navEvents.some(e => e.type === 'dshtrading:stage-view-request' && e.detail === 'strategy')).toBe(true)
      } finally {
        window.removeEventListener('dshtrading:stage-view-request', onStage)
        window.removeEventListener('dshtrading:strategy-view-sync', onStratSync)
      }

      // Unmount QuoteStage (simulating user staying on Strategies tab), update localStorage
      // + dispatch Show on chart event while unmounted, then remount QuoteStage.
      view.unmount()
      localStorage.setItem('dshtrading.signalConfig.v1', JSON.stringify({
        mode: 'strategy',
        strategyId: 'sma-baseline',
        paramsMap: { 'sma-baseline': { period: 120 } },
      }))
      localStorage.setItem('dshtrading.markers.v1', JSON.stringify({
        showSignals: true,
        showKnowledgeEvents: false,
        activeStrategyId: null,
      }))
      window.dispatchEvent(new CustomEvent('dshtrading:signal-config-sync', {
        detail: { strategyId: 'sma-baseline', params: { period: 120 } },
      }))

      const view2 = render(
        <QuoteStage
          t={t}
          useSelection={<T,>(sel: (s: SelectionState) => T): T => sel({ instrument: { market: 'us', symbol: 'AVGO' } })}
          useChart={<T,>(sel: (s: ChartState) => T): T => sel({ instances: [] })}
          toggleIndicator={() => {}}
          setIndicatorParams={() => {}}
          setIndicatorVisible={() => {}}
          setIndicatorScope={() => {}}
          removeIndicator={() => {}}
          deleteIndicator={async () => true}
        />,
      )
      fireEvent.click(view2.container.querySelector('[data-dshtrading-signals-config]')!)
      await waitFor(() => {
        expect(view2.container.querySelector('[data-dshtrading-signal-mode="strategy"]')?.getAttribute('data-active')).toBe('true')
        expect(view2.container.querySelector<HTMLSelectElement>('[data-dshtrading-signal-strategy-select]')?.value).toBe('sma-baseline')
        expect(view2.container.querySelector<HTMLInputElement>('[data-signal-param="period"]')?.value).toBe('120')
        expect(view2.container.querySelector('[data-dshtrading-signals-toggle]')?.getAttribute('aria-pressed')).toBe('true')
      })
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
