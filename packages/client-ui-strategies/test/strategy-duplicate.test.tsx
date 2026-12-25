/**
 * Regression test for Duplicate button next to Delete in StrategyView (Quantitative).
 *
 * @vitest-environment jsdom
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { StrategyView, type UseStoreState } from '../src/client/StrategyView.tsx'
import { en } from '../src/client/locales.ts'
import type { StrategyEditorSaveInput } from '../src/client/StrategyEditor.tsx'
import type { SelectionState } from '../src/client/shell-faces.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const t = (key: keyof typeof en): string => en[key] ?? key

const SAMPLE_SOURCE = '(bars, params) => { const n = Math.round(params.n || 5); return bars.length > n + 2 ? [{ index: n, time: bars[n].openTime, action: "entry", direction: "long", price: bars[n].close, reason: "e" }, { index: n + 1, time: bars[n + 1].openTime, action: "exit", direction: "flat", price: bars[n + 1].close, reason: "x" }] : [] }'

describe('StrategyView Duplicate button', () => {
  it('renders Duplicate immediately next to Delete and clones a custom strategy with truncated <=32 title and unique ID', async () => {
    const saved: StrategyEditorSaveInput[] = []
    const existingCustom = [
      {
        id: 'rsi3-dip-sma19-xstock',
        title: 'RSI(3) Dip + SMA(19) (X-Stock)',
        horizon: 'short',
        summary: 'Test summary',
        paramsJson: JSON.stringify([{ key: 'n', label: 'N', default: 5, min: 2, max: 20, step: 1 }]),
        computeSource: SAMPLE_SOURCE,
      },
      {
        id: 'rsi3-dip-sma19-xstock-copy',
        title: 'RSI(3) Dip + SMA(19) (Copy)',
        horizon: 'short',
        summary: 'Existing copy',
        paramsJson: JSON.stringify([{ key: 'n', label: 'N', default: 5, min: 2, max: 20, step: 1 }]),
        computeSource: SAMPLE_SOURCE,
      },
    ]
    const saveCustomStrategy = vi.fn(async (input: StrategyEditorSaveInput) => {
      saved.push(input)
      existingCustom.push({
        id: input.id,
        title: input.title,
        horizon: input.horizon,
        summary: input.summary,
        paramsJson: input.paramsJson,
        computeSource: input.computeSource,
      })
      return { ok: true as const }
    })
    const bridge = {
      fetchKlines: async () => [],
      fetchCustomStrategies: async () => [...existingCustom],
      fetchSymbols: async () => [],
      subscribeTradingEvents: () => () => {},
      saveCustomStrategy,
      deleteCustomStrategy: async () => true,
      resetStrategy: async () => ({ ok: true, changed: false }),
    }
    const useSelection: UseStoreState<SelectionState> = (sel) => sel({ instrument: { market: 'us', symbol: 'AVGO' } })
    const { getAllByRole, findByText } = render(
      createElement(StrategyView, { t: t as never, bridge, useSelection }),
    )

    const cardTitle = await findByText('RSI(3) Dip + SMA(19) (X-Stock)')
    const card = cardTitle.closest('[role="button"]')!
    const buttons = Array.from(card.querySelectorAll('button'))
    const deleteIdx = buttons.findIndex((b) => b.textContent === en['sv.mgmt.delete'])
    expect(deleteIdx).toBeGreaterThanOrEqual(0)
    expect(buttons[deleteIdx + 1]?.textContent).toBe(en['sv.mgmt.duplicate'])

    fireEvent.click(buttons[deleteIdx + 1]!)

    await waitFor(() => expect(saveCustomStrategy).toHaveBeenCalledTimes(1))
    const call = saved[0]!
    expect(call.id).toBe('rsi3-dip-sma19-xstock-copy-2')
    expect(call.id.length).toBeLessThanOrEqual(32)
    expect(call.title.length).toBeLessThanOrEqual(32)
    expect(call.title.endsWith('(Copy)')).toBe(true)
    expect(call.overridesBuiltin).toBe(false)
    expect(call.computeSource).toBe(SAMPLE_SOURCE)
    expect(call.horizon).toBe('short')
    expect(getAllByRole('button', { name: en['sv.mgmt.duplicate'] }).length).toBeGreaterThan(0)
  })

  it('duplicates a built-in strategy using its localized title and copies tuned params', async () => {
    const saved: StrategyEditorSaveInput[] = []
    const saveCustomStrategy = vi.fn(async (input: StrategyEditorSaveInput) => {
      saved.push(input)
      return { ok: true as const }
    })
    const bridge = {
      fetchKlines: async () => [],
      fetchCustomStrategies: async () => saved.map((s) => ({
        id: s.id,
        title: s.title,
        horizon: s.horizon,
        summary: s.summary,
        paramsJson: s.paramsJson,
        computeSource: s.computeSource,
      })),
      fetchSymbols: async () => [],
      subscribeTradingEvents: () => () => {},
      saveCustomStrategy,
      deleteCustomStrategy: async () => true,
      resetStrategy: async () => ({ ok: true, changed: false }),
    }
    const useSelection: UseStoreState<SelectionState> = (sel) => sel({ instrument: { market: 'us', symbol: 'SPY' } })
    const { findByText, container } = render(
      createElement(StrategyView, { t: t as never, bridge, useSelection }),
    )

    const cardTitle = await findByText(en['strat.donchian-breakout'])
    const card = cardTitle.closest('[role="button"]')!
    fireEvent.click(card)

    const numInputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]')
    fireEvent.change(numInputs[0]!, { target: { value: '33' } })

    const buttons = Array.from(card.querySelectorAll('button'))
    const deleteIdx = buttons.findIndex((b) => b.textContent === en['sv.mgmt.delete'])
    expect(buttons[deleteIdx + 1]?.textContent).toBe(en['sv.mgmt.duplicate'])
    fireEvent.click(buttons[deleteIdx + 1]!)

    await waitFor(() => expect(saveCustomStrategy).toHaveBeenCalledTimes(1))
    const call = saved[0]!
    expect(call.id).toBe('donchian-breakout-copy')
    expect(call.title).toBe(`${en['strat.donchian-breakout']} (Copy)`)
    expect(call.overridesBuiltin).toBe(false)

    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('dshtrading.strategy.v1')!)
      expect(stored.strategyId).toBe('donchian-breakout-copy')
      expect(stored.paramsMap['donchian-breakout-copy']).toEqual({ lookbackEntry: 33 })
    })
  })
})
