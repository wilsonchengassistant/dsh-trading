/**
 * Regression test for clickable column sorting on the ScreenerPane hits table.
 *
 * @vitest-environment jsdom
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { Kline } from '@dshtrading/strategies'
import { ScreenerPane } from '../src/client/ScreenerPane.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

const t = (key: keyof typeof en): string => en[key]

function buildRisingSeries(start: number, end: number, count = 260): Kline[] {
  const bars: Kline[] = []
  for (let i = 0; i < count; i++) {
    const close = start + ((end - start) * i) / (count - 1)
    bars.push({
      openTime: 1_700_000_000_000 + i * 86_400_000,
      open: close * 0.999,
      high: close * 1.005,
      low: close * 0.995,
      close,
      volume: 1_000_000,
    })
  }
  return bars
}

function tableSymbols(container: HTMLElement): string[] {
  return [...container.querySelectorAll('tbody tr td:first-child')].map((td) => td.textContent?.trim() ?? '')
}

describe('ScreenerPane clickable column sorting', () => {
  it('user: cycles numeric columns desc -> asc -> unsorted and text columns asc -> desc -> unsorted', async () => {
    // Given: three US stocks rising at distinct prices and slopes (order: MSFT, AVGO, NTSK)
    const barsBySymbol: Record<string, Kline[]> = {
      MSFT: buildRisingSeries(400, 450),  // highest price, moderate % above MA / slope
      AVGO: buildRisingSeries(300, 320),  // mid price, smallest % above MA / slope
      NTSK: buildRisingSeries(10, 40),    // lowest price, highest % above MA / slope
    }
    const bridge = {
      fetchMarkets: async () => [{ id: 'us' }],
      fetchSymbols: async () => [
        { symbol: 'MSFT', name: 'Microsoft Corp' },
        { symbol: 'AVGO', name: 'Broadcom Inc' },
        { symbol: 'NTSK', name: 'Netskope Inc' },
      ],
      fetchKlines: async (_m: string, sym: string) => barsBySymbol[sym] ?? [],
    }

    const { getByRole, container } = render(
      createElement(ScreenerPane, { t: t as never, market: 'us', bridge }),
    )

    // Switch to Above bull/bear line screener and run scan
    fireEvent.click(getByRole('button', { name: /Above bull\/bear line/i }))
    fireEvent.click(getByRole('button', { name: en['sv.screener.run'] }))

    await waitFor(() => {
      expect(tableSymbols(container)).toEqual(['MSFT', 'AVGO', 'NTSK'])
    })

    // Price column: first click descending (450, 320, 40), second ascending, third clears back to scan order
    const priceBtn = getByRole('button', { name: en['sv.screener.col.price'] })
    const priceTh = priceBtn.closest('th')!
    expect(priceTh.getAttribute('aria-sort')).toBe('none')

    fireEvent.click(priceBtn)
    expect(priceTh.getAttribute('aria-sort')).toBe('descending')
    expect(tableSymbols(container)).toEqual(['MSFT', 'AVGO', 'NTSK'])

    fireEvent.click(priceBtn)
    expect(priceTh.getAttribute('aria-sort')).toBe('ascending')
    expect(tableSymbols(container)).toEqual(['NTSK', 'AVGO', 'MSFT'])

    fireEvent.click(priceBtn)
    expect(priceTh.getAttribute('aria-sort')).toBe('none')
    expect(tableSymbols(container)).toEqual(['MSFT', 'AVGO', 'NTSK'])

    // Metric column (Above MA): first click descending -> NTSK (steepest), MSFT, AVGO
    const aboveMaBtn = getByRole('button', { name: en['scr.above-ma.col.aboveMaPct'] })
    fireEvent.click(aboveMaBtn)
    expect(aboveMaBtn.closest('th')?.getAttribute('aria-sort')).toBe('descending')
    expect(tableSymbols(container)).toEqual(['NTSK', 'MSFT', 'AVGO'])

    fireEvent.click(aboveMaBtn)
    expect(aboveMaBtn.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
    expect(tableSymbols(container)).toEqual(['AVGO', 'MSFT', 'NTSK'])

    // Symbol column: first click ascending (AVGO, MSFT, NTSK), second descending
    const symbolBtn = getByRole('button', { name: en['sv.screener.col.symbol'] })
    fireEvent.click(symbolBtn)
    expect(symbolBtn.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
    expect(tableSymbols(container)).toEqual(['AVGO', 'MSFT', 'NTSK'])
    expect(aboveMaBtn.closest('th')?.getAttribute('aria-sort')).toBe('none')

    fireEvent.click(symbolBtn)
    expect(symbolBtn.closest('th')?.getAttribute('aria-sort')).toBe('descending')
    expect(tableSymbols(container)).toEqual(['NTSK', 'MSFT', 'AVGO'])
  })
})
