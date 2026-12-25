// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FundamentalsSvgChart,
  RatingDistributionBar,
  computeConsensusRatingDistribution,
  computeReportRatingDistribution,
} from '../src/client/FundamentalsStage.tsx'

afterEach(() => cleanup())

const t = (key: string): string => ({
  'fund.reports.rating.strongBuy': 'Strong Buy',
  'fund.reports.rating.buy': 'Buy',
  'fund.reports.rating.hold': 'Hold',
  'fund.reports.rating.sell': 'Sell',
  'fund.reports.rating.strongSell': 'Strong Sell',
}[key] ?? key)

describe('FundamentalsStage analyst rating distribution', () => {
  it('deduplicates repeat updates per firm using latest publishDate and orders bullish -> bearish', () => {
    const res = computeReportRatingDistribution([
      { id: '1', title: 'Init', orgName: 'Goldman Sachs', rating: 'Hold', publishDate: '2026-01-01' },
      { id: '2', title: 'Upgrade', orgName: 'Goldman Sachs', rating: 'Buy', author: 'Alice', publishDate: '2026-06-01' },
      { id: '3', title: 'Reiterate', orgName: 'Morgan Stanley', rating: 'Outperform', publishDate: '2026-05-01' },
      { id: '4', title: 'Downgrade', orgName: 'UBS', rating: 'Sell', publishDate: '2026-05-15' },
      { id: '5', title: 'Strong Sell', orgName: 'Bear Co', rating: 'Strong Sell', publishDate: '2026-05-20' },
      { id: '6', title: 'No rating', orgName: 'Blank Co', publishDate: '2026-05-21' },
    ])
    expect(res.totalReports).toBe(5)
    expect(res.totalFirms).toBe(4)
    expect(res.segments.map(s => [s.label, s.tier, s.count, s.pct])).toEqual([
      ['Buy', 'buy', 1, 25],
      ['Outperform', 'buy', 1, 25],
      ['Sell', 'sell', 1, 25],
      ['Strong Sell', 'strong-sell', 1, 25],
    ])
    expect(res.segments[0]?.items).toEqual([
      { orgName: 'Goldman Sachs', author: 'Alice', publishDate: '2026-06-01' },
    ])
  })

  it('orders items inside each rating segment by publishDate descending', () => {
    const res = computeReportRatingDistribution([
      { id: '1', title: 'R1', orgName: 'Alpha', rating: 'Buy', publishDate: '2026-02-01' },
      { id: '2', title: 'R2', orgName: 'Beta', rating: 'Buy', publishDate: '2026-08-01' },
    ])
    expect(res.segments[0]?.items?.map(i => i.orgName)).toEqual(['Beta', 'Alpha'])
  })

  it('shows hover window with firm, author, and date when hovering a color block', () => {
    const dist = computeReportRatingDistribution([
      { id: '1', title: 'R1', orgName: 'Goldman Sachs', rating: 'Buy', author: 'Alice', publishDate: '2026-06-01' },
      { id: '2', title: 'R2', orgName: 'UBS', rating: 'Sell', publishDate: '2026-05-15' },
    ])
    const { container, getByRole, queryByRole } = render(
      <RatingDistributionBar
        title="Analyst rating distribution"
        meta="2 firms"
        segments={dist.segments}
        noBreakdownText="No breakdown"
      />,
    )
    expect(queryByRole('tooltip')).toBeNull()
    const blocks = container.querySelectorAll('[data-tier="buy"]')
    fireEvent.mouseEnter(blocks[0]!)
    const tip = getByRole('tooltip')
    expect(tip.textContent).toContain('Goldman Sachs')
    expect(tip.textContent).toContain('Alice')
    expect(tip.textContent).toContain('2026-06-01')

    fireEvent.mouseEnter(container.querySelectorAll('[data-tier="sell"]')[0]!)
    expect(getByRole('tooltip').textContent).toContain('UBS')
    expect(getByRole('tooltip').textContent).toContain('2026-05-15')

    fireEvent.mouseLeave(container.querySelector('[data-dshtrading-rating-bar]')!)
    expect(queryByRole('tooltip')).toBeNull()
  })

  it('shows fallback note in hover window for aggregate consensus segments without firm list', () => {
    const dist = computeConsensusRatingDistribution({ buyRatingCount: 6, holdRatingCount: 3, sellRatingCount: 1 }, t)
    const { container, getByRole } = render(
      <RatingDistributionBar
        title="Current consensus"
        meta="10 analysts"
        segments={dist.segments}
        noBreakdownText="Aggregate consensus has no firm breakdown."
      />,
    )
    fireEvent.mouseEnter(container.querySelectorAll('[data-tier="buy"]')[0]!)
    expect(getByRole('tooltip').textContent).toContain('Aggregate consensus has no firm breakdown.')
  })

  it('splits consensus into 5 tiers when strongBuy/strongSell counts are present', () => {
    const res = computeConsensusRatingDistribution({
      strongBuyRatingCount: 10,
      buyRatingCount: 30,
      holdRatingCount: 8,
      sellRatingCount: 2,
      strongSellRatingCount: 1,
    }, t)
    expect(res.total).toBe(40)
    expect(res.segments.map(s => [s.label, s.count, s.pct])).toEqual([
      ['Strong Buy', 10, 25],
      ['Buy', 20, 50],
      ['Hold', 8, 20],
      ['Sell', 1, 2.5],
      ['Strong Sell', 1, 2.5],
    ])
  })

  it('falls back to 3 tiers when strongBuy/strongSell counts are absent', () => {
    const res = computeConsensusRatingDistribution({
      buyRatingCount: 6,
      holdRatingCount: 3,
      sellRatingCount: 1,
    }, t)
    expect(res.total).toBe(10)
    expect(res.segments.map(s => [s.label, s.count, s.pct])).toEqual([
      ['Buy', 6, 60],
      ['Hold', 3, 30],
      ['Sell', 1, 10],
    ])
  })

  it('returns empty segments when no rating data is present', () => {
    expect(computeReportRatingDistribution([])).toEqual({ segments: [], totalFirms: 0, totalReports: 0 })
    expect(computeConsensusRatingDistribution({}, t)).toEqual({ segments: [], total: 0 })
  })

  it('shows actual value and YoY growth when hovering a FundamentalsSvgChart bar column', () => {
    const { container, getByRole, queryByRole } = render(
      <FundamentalsSvgChart
        row={{
          id: 'cash',
          name: 'Cash & Equivalents',
          unit: 'USD',
          values: {
            '2025-Q3': { value: 12_500_000_000, changePercent: 18.4 },
            '2025-Q4': { value: 10_000_000_000, changePercent: -4.25 },
          },
        }}
        periods={['2025-Q3', '2025-Q4']}
        showYoY
        valueLabel="Cash & Equivalents"
        unitLabel="USD"
        yoyLabel="YoY growth (%)"
      />,
    )
    expect(queryByRole('tooltip')).toBeNull()

    fireEvent.mouseEnter(container.querySelector('[data-period-hit="2025-Q3"]')!)
    const tip1 = getByRole('tooltip')
    expect(tip1.textContent).toContain('2025-Q3')
    expect(tip1.textContent).toContain('12.5B USD')
    expect(tip1.textContent).toContain('+18.40%')

    fireEvent.mouseEnter(container.querySelector('[data-period-hit="2025-Q4"]')!)
    const tip2 = getByRole('tooltip')
    expect(tip2.textContent).toContain('2025-Q4')
    expect(tip2.textContent).toContain('10B USD')
    expect(tip2.textContent).toContain('-4.25%')

    fireEvent.mouseLeave(container.querySelector('div')!)
    expect(queryByRole('tooltip')).toBeNull()
  })
})
