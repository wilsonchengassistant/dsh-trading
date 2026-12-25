import { describe, expect, it } from 'vitest'
import { nextSortMode, orderWatchlistRows } from '../src/client/watchlist-order.ts'
import type { Instrument } from '../src/client/types.ts'

const rows: Instrument[] = [
  { market: 'us', symbol: 'NVDA', name: 'NVIDIA' },
  { market: 'us', symbol: 'AVGO', name: 'Broadcom' },
  { market: 'us', symbol: 'MSFT', name: 'Microsoft' },
]

const keyOf = (r: Instrument) => `${r.market}:${r.symbol}`

describe('watchlist symbol and name sorting', () => {
  it('cycles symbol and name modes independently of pct mode', () => {
    expect(nextSortMode('default', 'symbol')).toBe('symbol-asc')
    expect(nextSortMode('symbol-asc', 'symbol')).toBe('symbol-desc')
    expect(nextSortMode('symbol-desc', 'symbol')).toBe('default')
    expect(nextSortMode('pct-desc', 'symbol')).toBe('symbol-asc')

    expect(nextSortMode('default', 'name')).toBe('name-asc')
    expect(nextSortMode('name-asc', 'name')).toBe('name-desc')
    expect(nextSortMode('name-desc', 'name')).toBe('default')
    expect(nextSortMode('symbol-asc', 'name')).toBe('name-asc')
  })

  it('sorts rows by symbol ascending and descending', () => {
    expect(orderWatchlistRows({ rows, pinned: [], sort: { rows: 'symbol-asc', pinned: 'default' }, pctOf: () => undefined, keyOf }).rest.map(r => r.symbol))
      .toEqual(['AVGO', 'MSFT', 'NVDA'])
    expect(orderWatchlistRows({ rows, pinned: [], sort: { rows: 'symbol-desc', pinned: 'default' }, pctOf: () => undefined, keyOf }).rest.map(r => r.symbol))
      .toEqual(['NVDA', 'MSFT', 'AVGO'])
  })

  it('sorts rows by localized company name ascending and descending', () => {
    const localized = new Map<string, string>([
      ['NVDA', 'Zeta'],
      ['AVGO', 'Alpha'],
      ['MSFT', 'Beta'],
    ])
    const nameOf = (r: Instrument) => localized.get(r.symbol) ?? r.symbol
    expect(orderWatchlistRows({ rows, pinned: [], sort: { rows: 'name-asc', pinned: 'default' }, pctOf: () => undefined, nameOf, keyOf }).rest.map(r => r.symbol))
      .toEqual(['AVGO', 'MSFT', 'NVDA'])
    expect(orderWatchlistRows({ rows, pinned: [], sort: { rows: 'name-desc', pinned: 'default' }, pctOf: () => undefined, nameOf, keyOf }).rest.map(r => r.symbol))
      .toEqual(['NVDA', 'MSFT', 'AVGO'])
  })
})
