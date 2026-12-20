/**
 * Regression test for two-way sync between StrategyView (Quantitative) and QuoteStage Signals.
 *
 * @vitest-environment jsdom
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { StrategyView, type UseStoreState } from '../src/client/StrategyView.tsx'
import { en } from '../src/client/locales.ts'
import type { SelectionState } from '../src/client/shell-faces.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const t = (key: keyof typeof en): string => en[key]

describe('StrategyView <-> Quote chart sync', () => {
  it('user: clicks Show on chart (left of Run Backtest) to sync strategy + params, enable Signals, and navigate to Quote', async () => {
    const events: Array<{ type: string; detail: unknown }> = []
    const onStage = (e: Event) => events.push({ type: e.type, detail: (e as CustomEvent).detail })
    const onSigSync = (e: Event) => events.push({ type: e.type, detail: (e as CustomEvent).detail })
    window.addEventListener('dshtrading:stage-view-request', onStage)
    window.addEventListener('dshtrading:signal-config-sync', onSigSync)

    try {
      const bridge = {
        fetchKlines: async () => [],
        fetchCustomStrategies: async () => [],
        fetchSymbols: async () => [],
        subscribeTradingEvents: () => () => {},
      }
      const useSelection: UseStoreState<SelectionState> = (sel) => sel({ instrument: { market: 'us', symbol: 'AVGO' } })
      const { getByRole, container } = render(
        createElement(StrategyView, { t: t as never, bridge, useSelection }),
      )

      // Switch to Swing -> EMA crossover and tweak fastPeriod to 9
      fireEvent.click(getByRole('tab', { name: en['sv.horizon.swing'] }))
      fireEvent.click(getByRole('button', { name: /EMA/i }))
      const numInputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]')
      fireEvent.change(numInputs[0]!, { target: { value: '9' } })
      fireEvent.change(numInputs[1]!, { target: { value: '100' } })

      // Verify Show on chart is positioned immediately to the left of Run Backtest
      const showBtn = container.querySelector<HTMLButtonElement>('[data-dshtrading-strategy-show-on-chart]')!
      const runBtn = getByRole('button', { name: en['sv.run'] })
      expect(showBtn).not.toBeNull()
      expect(showBtn.nextElementSibling).toBe(runBtn)

      // Click Show on chart
      fireEvent.click(showBtn)

      const cfg = JSON.parse(localStorage.getItem('dshtrading.signalConfig.v1')!)
      expect(cfg.mode).toBe('strategy')
      expect(cfg.strategyId).toBe('ema-crossover')
      expect(cfg.paramsMap['ema-crossover']).toEqual({ fastPeriod: 9, slowPeriod: 100 })

      const markers = JSON.parse(localStorage.getItem('dshtrading.markers.v1')!)
      expect(markers.showSignals).toBe(true)

      expect(events.some(e => e.type === 'dshtrading:signal-config-sync' && (e.detail as { strategyId: string }).strategyId === 'ema-crossover')).toBe(true)
      expect(events.some(e => e.type === 'dshtrading:stage-view-request' && e.detail === 'quote')).toBe(true)

      // Reverse direction: receiving dshtrading:strategy-view-sync selects that strategy & fills params
      await act(async () => {
        window.dispatchEvent(new CustomEvent('dshtrading:strategy-view-sync', {
          detail: { strategyId: 'sma-baseline', horizon: 'long', params: { period: 150 } },
        }))
      })
      await waitFor(() => {
        const stored = JSON.parse(localStorage.getItem('dshtrading.strategy.v1')!)
        expect(stored.section).toBe('quant')
        expect(stored.horizon).toBe('long')
        expect(stored.strategyId).toBe('sma-baseline')
        expect(stored.paramsMap['sma-baseline']).toEqual({ period: 150 })
        expect(container.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('150')
      })
    } finally {
      window.removeEventListener('dshtrading:stage-view-request', onStage)
      window.removeEventListener('dshtrading:signal-config-sync', onSigSync)
    }
  })
})
