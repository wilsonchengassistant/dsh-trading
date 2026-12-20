import { describe, expect, it, vi } from 'vitest'
import {
  buildSecMatrix,
  fetchUsFundamentals,
  parseYahooEmbeddedModules,
  renderUsFundamentals,
  type SecCompanyFacts,
} from '../src/fundamentals.ts'
import { createGetFundamentalsTool } from '../src/index.ts'

describe('us_get_fundamentals', () => {
  it('fetches and renders US stock valuation and fundamental data from Yahoo Finance quote API', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/v7/finance/quote')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            quoteResponse: {
              result: [
                {
                  symbol: 'AAPL',
                  shortName: 'Apple Inc.',
                  fullExchangeName: 'NasdaqGS',
                  currency: 'USD',
                  marketCap: 3450000000000,
                  trailingPE: 33.5,
                  forwardPE: 28.2,
                  priceToBook: 48.6,
                  epsTrailingTwelveMonths: 6.85,
                  dividendYield: 0.0055,
                  fiftyTwoWeekHigh: 237.23,
                  fiftyTwoWeekLow: 164.08,
                  fiftyTwoWeekChangePercent: 0.284,
                  averageDailyVolume3Month: 48500000,
                  beta: 1.12,
                },
              ],
            },
          }),
        } as Response
      }
      return { ok: false, status: 404 } as Response
    })

    const result = await fetchUsFundamentals({ symbol: 'AAPL', fetch: mockFetch as unknown as typeof globalThis.fetch })
    expect(result.data).toBeDefined()
    expect(result.data?.symbol).toBe('AAPL')
    expect(result.data?.name).toBe('Apple Inc.')
    expect(result.data?.marketCap).toBe(3450000000000)
    expect(result.data?.peTtm).toBe(33.5)
    expect(result.data?.peDynamic).toBe(28.2)
    expect(result.data?.pb).toBe(48.6)
    expect(result.data?.eps).toBe(6.85)
    expect(result.data?.dividendYield).toBe(0.0055)
    expect(result.beta).toBe(1.12)
    expect(result.avgVolume3Month).toBe(48500000)

    const rendered = renderUsFundamentals(result, 'AAPL')
    expect(rendered).toContain('us_get_fundamentals AAPL (Apple Inc.) [NasdaqGS]:')
    expect(rendered).toContain('Market Cap: $3,450,000,000,000 USD')
    expect(rendered).toContain('Trailing PE (TTM): 33.50')
    expect(rendered).toContain('Forward PE: 28.20')
    expect(rendered).toContain('Price to Book (PB): 48.60')
    expect(rendered).toContain('Diluted EPS (TTM): $6.85')
    expect(rendered).toContain('Dividend Yield: 0.55%')
    expect(rendered).toContain('Beta (5Y Monthly): 1.12')
    expect(rendered).toContain('52-Week Range: $164.08 - $237.23')
    expect(rendered).toContain('Volume / Avg Volume: 48,500,000 shares')
  })

  it('handles empty results and network errors gracefully', async () => {
    const mockFetch = vi.fn(async () => ({ ok: false, status: 500, text: async () => 'Server error' }) as Response)
    const tool = createGetFundamentalsTool({ fetch: mockFetch as unknown as typeof globalThis.fetch })
    const output = await tool.execute({ symbol: 'UNKNOWN' })
    expect(output).toContain('us_get_fundamentals UNKNOWN: no fundamental data available')
    expect(output).toContain('HTTP 500')
  })

  it('parses embedded quoteSummary modules from Yahoo Finance server-rendered HTML', () => {
    const inner = JSON.stringify({
      quoteSummary: {
        result: [
          {
            price: { longName: 'Broadcom Inc.', regularMarketPrice: { raw: 390.5 } },
            summaryDetail: { trailingPE: { raw: 41.8 } },
          },
        ],
      },
    })
    const html = [
      '<script type="application/json" data-sveltekit-fetched data-url="other">{"body":"{}"}</script>',
      `<script type="application/json" data-sveltekit-fetched data-url="quoteSummary">${JSON.stringify({ body: inner })}</script>`,
    ].join('\n')
    const modules = parseYahooEmbeddedModules(html)
    expect(modules?.price?.longName).toBe('Broadcom Inc.')
    expect((modules?.summaryDetail?.trailingPE as { raw: number }).raw).toBe(41.8)
    expect(parseYahooEmbeddedModules('<html><body>no payload</body></html>')).toBeUndefined()
  })

  it('builds a multi-period SEC XBRL matrix with YTD cash-flow differencing and derived margins', () => {
    const facts: SecCompanyFacts = {
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { start: '2024-01-01', end: '2024-03-31', val: 100, filed: '2024-05-01' },
                { start: '2025-01-01', end: '2025-03-31', val: 120, filed: '2025-05-01' },
                { start: '2025-04-01', end: '2025-06-30', val: 130, filed: '2025-08-01' },
                { start: '2025-07-01', end: '2025-09-30', val: 140, filed: '2025-11-01' },
                { start: '2025-01-01', end: '2025-09-30', val: 390, filed: '2025-11-01' },
                { start: '2025-01-01', end: '2025-12-31', val: 540, filed: '2026-02-15' },
              ],
            },
          },
          CostOfRevenue: {
            units: {
              USD: [
                { start: '2025-10-01', end: '2025-12-31', val: 60, filed: '2026-02-15' },
              ],
            },
          },
          NetIncomeLoss: {
            units: {
              USD: [
                { start: '2025-10-01', end: '2025-12-31', val: 45, filed: '2026-02-15' },
              ],
            },
          },
          NetCashProvidedByUsedInOperatingActivities: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-03-31', val: 40, filed: '2025-05-01' },
                { start: '2025-01-01', end: '2025-06-30', val: 95, filed: '2025-08-01' },
                { start: '2025-01-01', end: '2025-09-30', val: 160, filed: '2025-11-01' },
                { start: '2025-01-01', end: '2025-12-31', val: 235, filed: '2026-02-15' },
              ],
            },
          },
          AssetsCurrent: { units: { USD: [{ end: '2025-12-31', val: 300, filed: '2026-02-15' }] } },
          LiabilitiesCurrent: { units: { USD: [{ end: '2025-12-31', val: 150, filed: '2026-02-15' }] } },
          InventoryNet: { units: { USD: [{ end: '2025-12-31', val: 60, filed: '2026-02-15' }] } },
        },
      },
    }

    const built = buildSecMatrix(facts)
    expect(built).toBeDefined()
    expect(built!.matrix.periods).toEqual(['2024/03', '2025/03', '2025/06', '2025/09', '2025/12'])

    const growth = built!.matrix.groups.find(g => g.id === 'growth')!
    const revRow = growth.rows.find(r => r.id === 'revenue')!
    expect(revRow.values['2025/03']?.value).toBe(120)
    expect(revRow.values['2025/03']?.changePercent).toBeCloseTo(20, 5)
    // Q4 derived from FY 540 - 9M 390
    expect(revRow.values['2025/12']?.value).toBe(150)

    const prof = built!.matrix.groups.find(g => g.id === 'profitability')!
    const gmRow = prof.rows.find(r => r.id === 'gross_margin')!
    // (150 - 60) / 150 * 100 = 60%
    expect(gmRow.values['2025/12']?.value).toBeCloseTo(60, 5)

    const cashDebt = built!.matrix.groups.find(g => g.id === 'cash_debt')!
    const ocfRow = cashDebt.rows.find(r => r.id === 'operating_cash_flow')!
    expect(ocfRow.values['2025/03']?.value).toBe(40)
    expect(ocfRow.values['2025/06']?.value).toBe(55)
    expect(ocfRow.values['2025/09']?.value).toBe(65)
    expect(ocfRow.values['2025/12']?.value).toBe(75)

    expect(built!.efficiency?.currentRatio).toBeCloseTo(2, 5)
    expect(built!.efficiency?.quickRatio).toBeCloseTo(1.6, 5)
    expect(built!.efficiency?.grossProfitMargin).toBeCloseTo(60, 5)
    expect(built!.efficiency?.netProfitMargin).toBeCloseTo(30, 5)
  })
})
