import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { FinancialIndicatorRow, FinancialReportGroup, ForecastSummary, FundamentalsPackage, ResearchReportItem, StockFundamentals } from '@dshtrading/api'
import { fetchFundamentals } from './api.ts'
import { readJson, type SelectionState } from './store.ts'
import { fmtPrice, scaleLocaleOf } from './format.ts'
import { resolveDisplayName } from './chart-shared.ts'
import type { Instrument, MarketId } from './types.ts'
import type { MarketLocaleKey } from './contract.ts'
import { IconReport } from './icons.tsx'
import { MetricTable, cx, prim, ui, type DataColumn } from './ui-kit.tsx'
import css from './fundamentals-stage.module.css'

export type UseStoreState<TState> = <TSelected>(selector: (state: TState) => TSelected) => TSelected

export interface FundamentalsStageProps {
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string
  useSelection?: UseStoreState<SelectionState>
}

export type NumberScaleLocale = 'zh' | 'en'

export function formatScaled(value: number | undefined, locale: NumberScaleLocale, decimals = 2): string {
  if (value === undefined || Number.isNaN(value)) return '--'
  const abs = Math.abs(value)
  const trim = (text: string): string => (text.includes('.') ? text.replace(/\.?0+$/, '') : text)
  if (locale === 'zh') {
    if (abs >= 1e12) return `${trim((value / 1e12).toFixed(decimals))} 万亿` // i18n-allow: zh 数值单位常量（locale 数据）
    if (abs >= 1e11) return `${trim((value / 1e11).toFixed(decimals))} 千亿` // i18n-allow: zh 数值单位常量（locale 数据）
    if (abs >= 1e8) return `${trim((value / 1e8).toFixed(decimals))} 亿` // i18n-allow: zh 数值单位常量（locale 数据）
    if (abs >= 1e4) return `${trim((value / 1e4).toFixed(decimals))} 万` // i18n-allow: zh 数值单位常量（locale 数据）
    return Number.isInteger(value) ? String(value) : value.toFixed(decimals)
  }
  if (abs >= 1e12) return `${trim((value / 1e12).toFixed(decimals))}T`
  if (abs >= 1e9) return `${trim((value / 1e9).toFixed(decimals))}B`
  if (abs >= 1e6) return `${trim((value / 1e6).toFixed(decimals))}M`
  if (abs >= 1e3) return `${trim((value / 1e3).toFixed(decimals))}K`
  return Number.isInteger(value) ? String(value) : value.toFixed(decimals)
}

function formatVal(val: number | undefined, unit?: string, isRatio = false, locale: NumberScaleLocale = 'zh'): string {
  if (val === undefined || Number.isNaN(val)) return '--'
  if (isRatio || unit === '%') return `${val.toFixed(2)}%`
  return formatScaled(val, locale)
}

export type NavSubCategory =
  | 'financials_key' | 'financials_income' | 'financials_balance' | 'financials_cashflow'
  | 'forecast' | 'reports' | 'valuation'
  | 'biz_segments' | 'biz_efficiency'
  | 'smart_shareholders' | 'smart_insider' | 'smart_institutional'
  | 'profile_overview' | 'profile_executives'
  | 'action_dividends' | 'action_buybacks' | 'action_splits'

const NAV_GROUPS: ReadonlyArray<{ title: MarketLocaleKey; items: ReadonlyArray<{ id: NavSubCategory; label: MarketLocaleKey }> }> = [
  {
    title: 'fund.nav.financials',
    items: [
      { id: 'financials_key', label: 'fund.nav.key' },
      { id: 'financials_income', label: 'fund.nav.income' },
      { id: 'financials_balance', label: 'fund.nav.balance' },
      { id: 'financials_cashflow', label: 'fund.nav.cashflow' },
    ],
  },
  { title: 'fund.nav.forecast', items: [{ id: 'forecast', label: 'fund.nav.forecastItem' }] },
  { title: 'fund.nav.reports', items: [{ id: 'reports', label: 'fund.nav.reportsItem' }] },
  { title: 'fund.nav.valuation', items: [{ id: 'valuation', label: 'fund.nav.valuationItem' }] },
  {
    title: 'fund.nav.biz',
    items: [
      { id: 'biz_segments', label: 'fund.nav.bizSegments' },
      { id: 'biz_efficiency', label: 'fund.nav.bizEfficiency' },
    ],
  },
  {
    title: 'fund.nav.smartMoney',
    items: [
      { id: 'smart_shareholders', label: 'fund.nav.shareholders' },
      { id: 'smart_insider', label: 'fund.nav.insider' },
      { id: 'smart_institutional', label: 'fund.nav.institutional' },
    ],
  },
  {
    title: 'fund.nav.profile',
    items: [
      { id: 'profile_overview', label: 'fund.nav.profileOverview' },
      { id: 'profile_executives', label: 'fund.nav.profileExecutives' },
    ],
  },
  {
    title: 'fund.nav.actions',
    items: [
      { id: 'action_dividends', label: 'fund.nav.dividends' },
      { id: 'action_buybacks', label: 'fund.nav.buybacks' },
      { id: 'action_splits', label: 'fund.nav.splits' },
    ],
  },
]

const FINANCIAL_NAVS = new Set<NavSubCategory>(['financials_key', 'financials_income', 'financials_balance', 'financials_cashflow'])

function formatChange(change: number | undefined): { text: string; cls: string | undefined } {
  if (change === undefined || Number.isNaN(change)) return { text: '--', cls: css.valNeutral }
  const text = `${change > 0 ? '+' : ''}${change.toFixed(2)}%`
  return { text, cls: change > 0 ? css.valUp : change < 0 ? css.valDown : css.valNeutral }
}

function ChangeBadge({ text, up, down, fallback }: { text?: string | undefined; up: boolean; down: boolean; fallback?: string }) {
  return <span className={ui.badge(up ? 'up' : down ? 'down' : 'neutral')}>{text || fallback || '--'}</span>
}

function SectionCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className={cx(prim.surfaceCard, css.infoCard)}>
      <div className={css.cardTitle}>
        <span>{title}</span>
        {subtitle && <span className={css.cardSubNote}>{subtitle}</span>}
      </div>
      {children}
    </div>
  )
}

export type RatingTier = 'strong-buy' | 'buy' | 'hold' | 'sell' | 'strong-sell' | 'other'

export interface RatingSegmentItem {
  orgName: string
  author?: string | undefined
  publishDate?: string | undefined
}

export interface RatingSegment {
  label: string
  count: number
  pct: number
  tier: RatingTier
  items?: readonly RatingSegmentItem[] | undefined
}

function classifyRatingTier(raw: string): { tier: RatingTier; rank: number } {
  const s = raw.trim().toLowerCase()
  if (/strong\s*buy|top\s*pick|conviction\s*buy/.test(s) || s.includes('强烈推荐') || s.includes('强力买入')) { // i18n-allow: 数据源评级关键词分类谓词，非 UI 文案
    return { tier: 'strong-buy', rank: 0 }
  }
  if (/strong\s*sell/.test(s) || s.includes('强烈卖出') || s.includes('强力卖出')) { // i18n-allow: 数据源评级关键词分类谓词，非 UI 文案
    return { tier: 'strong-sell', rank: 4 }
  }
  if (/under\s*perform|under\s*weight|reduce|sell|negative/.test(s) || s.includes('减持') || s.includes('卖出') || s.includes('跑输')) { // i18n-allow: 数据源评级关键词分类谓词，非 UI 文案
    return { tier: 'sell', rank: 3 }
  }
  if (/out\s*perform|over\s*weight|accumulate|buy|positive|\badd\b/.test(s) || s.includes('买入') || s.includes('增持') || s.includes('推荐') || s.includes('跑赢')) { // i18n-allow: 数据源评级关键词分类谓词，非 UI 文案
    return { tier: 'buy', rank: 1 }
  }
  if (/hold|neutral|equal[\s-]*weight|market\s*perform|sector\s*perform|peer\s*perform|in[\s-]*line|perform|mixed/.test(s) || s.includes('持有') || s.includes('中性') || s.includes('观望') || s.includes('同步')) { // i18n-allow: 数据源评级关键词分类谓词，非 UI 文案
    return { tier: 'hold', rank: 2 }
  }
  return { tier: 'other', rank: 5 }
}

/**
 * Compute rating percentage breakdown across analyst reports, keeping each firm's
 * latest published rating so repeat updates from the same firm are not double-counted.
 */
export function computeReportRatingDistribution(
  reports: readonly ResearchReportItem[] | undefined,
): { segments: RatingSegment[]; totalFirms: number; totalReports: number } {
  if (!reports || reports.length === 0) return { segments: [], totalFirms: 0, totalReports: 0 }
  const latestByFirm = new Map<string, { rating: string; date: string; orgName: string; author?: string | undefined }>()
  let totalReports = 0
  for (const rep of reports) {
    const rating = rep.rating?.trim()
    if (!rating) continue
    totalReports += 1
    const orgName = rep.orgName?.trim() || rep.author?.trim() || rep.id
    const firmKey = rep.orgName?.trim().toLowerCase() || `__id:${rep.id}`
    const prev = latestByFirm.get(firmKey)
    if (!prev || rep.publishDate > prev.date) {
      latestByFirm.set(firmKey, {
        rating,
        date: rep.publishDate,
        orgName,
        ...(rep.author?.trim() ? { author: rep.author.trim() } : {}),
      })
    }
  }
  const totalFirms = latestByFirm.size
  if (totalFirms === 0) return { segments: [], totalFirms: 0, totalReports }
  const counts = new Map<string, { label: string; count: number; tier: RatingTier; rank: number; items: RatingSegmentItem[] }>()
  for (const entry of latestByFirm.values()) {
    const key = entry.rating.toLowerCase()
    const item: RatingSegmentItem = {
      orgName: entry.orgName,
      ...(entry.author ? { author: entry.author } : {}),
      ...(entry.date ? { publishDate: entry.date } : {}),
    }
    const existing = counts.get(key)
    if (existing) {
      existing.count += 1
      existing.items.push(item)
    } else {
      const { tier, rank } = classifyRatingTier(entry.rating)
      counts.set(key, { label: entry.rating, count: 1, tier, rank, items: [item] })
    }
  }
  const segments = Array.from(counts.values())
    .sort((a, b) => a.rank - b.rank || b.count - a.count || a.label.localeCompare(b.label))
    .map(c => ({
      label: c.label,
      count: c.count,
      pct: (c.count / totalFirms) * 100,
      tier: c.tier,
      items: [...c.items].sort((a, b) => (b.publishDate ?? '').localeCompare(a.publishDate ?? '') || a.orgName.localeCompare(b.orgName)),
    }))
  return { segments, totalFirms, totalReports }
}

/**
 * Compute consensus rating percentage breakdown from ForecastSummary counts.
 * Splits into 5 tiers when strongBuy/strongSell counts exist, otherwise 3 tiers.
 */
export function computeConsensusRatingDistribution(
  forecast: ForecastSummary | undefined,
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string,
): { segments: RatingSegment[]; total: number } {
  if (!forecast) return { segments: [], total: 0 }
  const hasStrong = forecast.strongBuyRatingCount !== undefined || forecast.strongSellRatingCount !== undefined
  const strongBuy = hasStrong ? Math.max(0, forecast.strongBuyRatingCount ?? 0) : 0
  const buyTotal = Math.max(0, forecast.buyRatingCount ?? 0)
  const buy = hasStrong ? Math.max(0, buyTotal - strongBuy) : buyTotal
  const hold = Math.max(0, forecast.holdRatingCount ?? 0)
  const strongSell = hasStrong ? Math.max(0, forecast.strongSellRatingCount ?? 0) : 0
  const sellTotal = Math.max(0, forecast.sellRatingCount ?? 0)
  const sell = hasStrong ? Math.max(0, sellTotal - strongSell) : sellTotal
  const raw: Array<{ label: string; count: number; tier: RatingTier }> = [
    ...(hasStrong ? [{ label: t('fund.reports.rating.strongBuy'), count: strongBuy, tier: 'strong-buy' as const }] : []),
    { label: t('fund.reports.rating.buy'), count: buy, tier: 'buy' },
    { label: t('fund.reports.rating.hold'), count: hold, tier: 'hold' },
    { label: t('fund.reports.rating.sell'), count: sell, tier: 'sell' },
    ...(hasStrong ? [{ label: t('fund.reports.rating.strongSell'), count: strongSell, tier: 'strong-sell' as const }] : []),
  ]
  const total = raw.reduce((sum, r) => sum + r.count, 0)
  if (total === 0) return { segments: [], total: 0 }
  const segments = raw
    .filter(r => r.count > 0)
    .map(r => ({ label: r.label, count: r.count, pct: (r.count / total) * 100, tier: r.tier }))
  return { segments, total }
}

export function RatingDistributionBar({ title, meta, segments, noBreakdownText }: {
  title: string
  meta: string
  segments: readonly RatingSegment[]
  noBreakdownText: string
}) {
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null)
  const hoveredIndex = hoveredLabel === null ? -1 : segments.findIndex(s => s.label === hoveredLabel)
  const hovered = hoveredIndex >= 0 ? segments[hoveredIndex] : undefined
  let midPct = 50
  if (hovered !== undefined) {
    let before = 0
    for (let i = 0; i < hoveredIndex; i++) before += segments[i]!.pct
    midPct = before + hovered.pct / 2
  }
  const popoverStyle: React.CSSProperties = midPct > 65
    ? { right: 0 }
    : midPct < 35
      ? { left: 0 }
      : { left: `${midPct}%`, transform: 'translateX(-50%)' }

  return (
    <div
      className={css.ratingBarBlock}
      data-dshtrading-rating-bar=""
      onMouseLeave={() => setHoveredLabel(null)}
    >
      <div className={css.ratingBarHeader}>
        <span className={css.ratingBarTitle}>{title}</span>
        <span className={css.ratingBarMeta}>{meta}</span>
      </div>
      <div className={css.ratingBarAnchor}>
        <div className={css.ratingStackedBar} role="img" aria-label={`${title}: ${segments.map(s => `${s.label} ${s.pct.toFixed(1)}%`).join(', ')}`}>
          {segments.map(seg => {
            const active = hoveredLabel === seg.label
            return (
              <div
                key={seg.label}
                className={css.ratingSegment}
                data-tier={seg.tier}
                data-active={active ? 'true' : undefined}
                style={{ width: `${seg.pct}%` }}
                tabIndex={0}
                aria-label={`${seg.label}: ${seg.pct.toFixed(1)}% (${seg.count})`}
                onMouseEnter={() => setHoveredLabel(seg.label)}
                onFocus={() => setHoveredLabel(seg.label)}
                onBlur={() => setHoveredLabel(cur => (cur === seg.label ? null : cur))}
              >
                {seg.pct >= 10 ? `${Math.round(seg.pct)}%` : ''}
              </div>
            )
          })}
        </div>
        {hovered !== undefined && (
          <div className={css.ratingHoverCard} style={popoverStyle} role="tooltip" data-dshtrading-rating-tooltip="">
            <div className={css.ratingHoverHead}>
              <span className={css.ratingDot} data-tier={hovered.tier} aria-hidden="true" />
              <span className={css.ratingHoverTitle}>{hovered.label}</span>
              <span className={css.ratingHoverPct}>{hovered.pct.toFixed(1)}% ({hovered.count})</span>
            </div>
            {hovered.items && hovered.items.length > 0 ? (
              <div className={css.ratingHoverList}>
                {hovered.items.map((item, idx) => (
                  <div key={`${item.orgName}-${item.publishDate ?? ''}-${idx}`} className={css.ratingHoverRow}>
                    <span className={css.ratingHoverWho}>
                      <span className={css.ratingHoverFirm}>{item.orgName}</span>
                      {item.author && <span className={css.ratingHoverAuthor}>{item.author}</span>}
                    </span>
                    {item.publishDate && <span className={css.ratingHoverDate}>{item.publishDate}</span>}
                  </div>
                ))}
              </div>
            ) : (
              <div className={css.ratingHoverEmpty}>{noBreakdownText}</div>
            )}
          </div>
        )}
      </div>
      <div className={css.ratingLegend}>
        {segments.map(seg => (
          <span
            key={seg.label}
            className={css.ratingLegendItem}
            data-active={hoveredLabel === seg.label ? 'true' : undefined}
            onMouseEnter={() => setHoveredLabel(seg.label)}
          >
            <span className={css.ratingDot} data-tier={seg.tier} aria-hidden="true" />
            <span className={css.ratingLegendLabel}>{seg.label}</span>
            <span className={css.ratingLegendVal}>{seg.pct.toFixed(1)}% ({seg.count})</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function StatBoxes({ items, compact = false, style }: {
  items: ReadonlyArray<{ label: string; value: ReactNode; accent?: 'accent' | 'warn' | undefined; valueClass?: string | undefined }>
  compact?: boolean
  style?: React.CSSProperties
}) {
  return (
    <div className={compact ? css.forecastGrid : css.gridCols} style={style}>
      {items.map(item => (
        <div key={item.label} className={css.gridItem}>
          <span className={css.gridLabel}>{item.label}</span>
          <span className={cx(css.gridValue, item.accent === 'accent' && css.valAccent, item.accent === 'warn' && css.valWarn, item.valueClass)}>
            {item.value}
          </span>
        </div>
      ))}
    </div>
  )
}

function resolveFundamentalsCurrency(
  market: MarketId,
  matrixCurrency?: string,
  stockCurrency?: string,
): { code: string; symbol: string } {
  const raw = (matrixCurrency || stockCurrency || '').trim().toUpperCase()
  const code = raw || (market === 'us' ? 'USD' : market === 'hk' ? 'HKD' : 'CNY')
  const symbol = code === 'USD' ? '$' : code === 'HKD' ? 'HK$' : code === 'CNY' || code === 'RMB' ? '¥' : `${code} `
  return { code, symbol }
}

const KNOWN_FUND_GROUPS: ReadonlySet<string> = new Set(['per_share', 'profitability', 'growth', 'cash_debt'])
const KNOWN_FUND_ROWS: ReadonlySet<string> = new Set([
  'bps', 'basic_eps', 'diluted_eps', 'dividend_ps', 'operating_cash_flow_ps',
  'gross_margin', 'net_margin', 'roe', 'roa', 'revenue', 'net_profit', 'deduct_net_profit', 'debt_to_asset_ratio',
])

export function FundamentalsStage({ t, useSelection }: FundamentalsStageProps) {
  const numLocale = scaleLocaleOf(t)
  const fv = (val: number | undefined, unit?: string, isRatio = false): string => formatVal(val, unit, isRatio, numLocale)
  const holdersWan = (count: number): string => t('fund.unit.holders', { n: (count / (numLocale === 'zh' ? 1e4 : 1e3)).toFixed(2) })

  const hookInstrument = useSelection?.(s => s.instrument)
  const [storedInstrument] = useState(() => readJson<Instrument | null>('dshtrading.selection.v1', null))
  const instrument = hookInstrument ?? storedInstrument
  const market = (instrument?.market || 'cn') as MarketId
  const symbol = instrument?.symbol || ''

  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<FundamentalsPackage | undefined>(undefined)
  const [activeNav, setActiveNav] = useState<NavSubCategory>('financials_key')
  const [selectedIndicatorId, setSelectedIndicatorId] = useState<string>('bps')
  const [showYoY, setShowYoY] = useState(true)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [navCollapsed, setNavCollapsed] = useState<boolean>(() => {
    try { return typeof localStorage !== 'undefined' && localStorage.getItem('dshtrading.fundamentals.navCollapsed') === '1' }
    catch { return false }
  })
  const toggleNavCollapsed = (): void => {
    setNavCollapsed(prev => {
      const next = !prev
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('dshtrading.fundamentals.navCollapsed', next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }
  const [segmentFilter, setSegmentFilter] = useState<'all' | 'product' | 'industry' | 'region'>('all')

  useEffect(() => {
    if (!symbol) return
    let cancelled = false
    // BUG-058: clear previous symbol data immediately so error paths never leak symbolA onto symbolB.
    setData(undefined)
    setSelectedIndicatorId('bps')
    setCollapsedGroups({})
    setSegmentFilter('all')
    setLoading(true)

    fetchFundamentals(market, symbol)
      .then((pkg) => {
        if (cancelled) return
        setData(pkg)
        setLoading(false)
        const firstRow = pkg?.matrix?.groups?.[0]?.rows?.[0]
        if (firstRow) setSelectedIndicatorId(firstRow.id)
      })
      .catch(() => { if (!cancelled) setLoading(false) })

    return () => { cancelled = true }
  }, [market, symbol])

  const matrix = data?.matrix
  const stock = (data?.stock ?? data) as unknown as StockFundamentals
  const { crypto, profile, forecast, reports, mainOperations, shareholders, dividends, splits, buybacks, holderSummary, efficiency, insiderTrades, institutionalHoldings } = data ?? {}
  const currency = resolveFundamentalsCurrency(market, matrix?.currency, (stock as { currency?: string } | undefined)?.currency)
  const yiCur = (amount: number): string => t('fund.unit.yiCny', { sym: currency.symbol, n: (amount / (numLocale === 'zh' ? 1e8 : 1e6)).toFixed(2) })
  const wanCur = (amount: number): string => t('fund.unit.wanCny', { sym: currency.symbol, n: (amount / (numLocale === 'zh' ? 1e4 : 1e3)).toFixed(2) })
  const groupTitleOf = (g: FinancialReportGroup): string => (KNOWN_FUND_GROUPS.has(g.id) ? t(`fund.group.${g.id}` as MarketLocaleKey) : g.title)
  const rowNameOf = (r: FinancialIndicatorRow): string => (KNOWN_FUND_ROWS.has(r.id) ? t(`fund.row.${r.id}` as MarketLocaleKey) : r.name)
  const rowUnitOf = (unit?: string): string | undefined => {
    if (!unit) return undefined
    if (numLocale === 'en' && (unit === '元' || unit === 'CNY')) return 'CNY' // i18n-allow: 数据源货币单位规范化匹配键
    return unit
  }

  const displayGroups = useMemo<FinancialReportGroup[]>(() => {
    if (!matrix?.groups) return []
    if (activeNav === 'financials_income') return matrix.groups.filter(g => g.id === 'growth' || g.id === 'profitability')
    if (activeNav === 'financials_balance') return matrix.groups.filter(g => g.id === 'cash_debt' || g.id === 'per_share')
    if (activeNav === 'financials_cashflow') {
      return matrix.groups
        .filter(g => g.id === 'cash_debt' || g.id === 'per_share')
        .map(g => ({ ...g, rows: g.rows.filter(r => r.id.includes('cash') || r.id.includes('flow')) }))
        .filter(g => g.rows.length > 0)
    }
    return matrix.groups
  }, [matrix, activeNav])

  const switchNav = (nav: NavSubCategory) => {
    setActiveNav(nav)
    if (!matrix?.groups) return
    const targetRows: FinancialIndicatorRow[] =
      nav === 'financials_income' ? (matrix.groups.find(g => g.id === 'growth')?.rows ?? [])
        : nav === 'financials_balance' ? (matrix.groups.find(g => g.id === 'cash_debt')?.rows ?? [])
          : nav === 'financials_cashflow' ? (matrix.groups.find(g => g.id === 'per_share')?.rows.filter(r => r.id.includes('cash')) ?? [])
            : nav === 'financials_key' ? (matrix.groups[0]?.rows ?? []) : []
    if (targetRows[0]) setSelectedIndicatorId(targetRows[0].id)
  }

  const activeIndicatorRow = useMemo<FinancialIndicatorRow | undefined>(() => {
    for (const group of displayGroups) {
      const found = group.rows.find(r => r.id === selectedIndicatorId)
      if (found) return found
    }
    return displayGroups[0]?.rows[0]
  }, [displayGroups, selectedIndicatorId])

  const filteredSegments = useMemo(() => {
    if (!mainOperations) return []
    return segmentFilter === 'all' ? mainOperations : mainOperations.filter(s => s.classification === segmentFilter)
  }, [mainOperations, segmentFilter])

  if (!symbol) return <div className={cx(prim.emptyState, css.fullEmpty)}><span>{t('fund.page.empty')}</span></div>
  if (loading && !data) {
    return <div className={cx(prim.emptyState, css.fullEmpty)}><div className={css.spinner} /><span>{t('fund.page.loading', { symbol })}</span></div>
  }

  const divYieldText = (v?: number) => (v !== undefined ? `${(v * (v < 1 ? 100 : 1)).toFixed(2)}%` : '--')
  const topPills: Array<[MarketLocaleKey, string]> = [
    ...(stock?.peTtm !== undefined ? [['fund.pill.peTtm', stock.peTtm.toFixed(2)] as [MarketLocaleKey, string]] : []),
    ...(stock?.peDynamic !== undefined ? [['fund.pill.peDynamic', stock.peDynamic.toFixed(2)] as [MarketLocaleKey, string]] : []),
    ...(stock?.pb !== undefined ? [['fund.pill.pb', stock.pb.toFixed(2)] as [MarketLocaleKey, string]] : []),
    ...(stock?.marketCap !== undefined ? [['fund.pill.marketCap', fv(stock.marketCap)] as [MarketLocaleKey, string]] : []),
    ...(stock?.dividendYield !== undefined ? [['fund.pill.dividendYield', divYieldText(stock.dividendYield)] as [MarketLocaleKey, string]] : []),
    ...(stock?.turnoverRate !== undefined ? [['fund.pill.turnover', `${stock.turnoverRate.toFixed(2)}%`] as [MarketLocaleKey, string]] : []),
    ...(crypto?.marketCapUsd !== undefined ? [['fund.pill.floatCap', `$${fv(crypto.marketCapUsd)}`] as [MarketLocaleKey, string]] : []),
    ...(crypto?.rank !== undefined ? [['fund.pill.rank', `#${crypto.rank}`] as [MarketLocaleKey, string]] : []),
  ]

  const emptyNote = (key: MarketLocaleKey) => <p className={css.descText}>{t(key)}</p>

  const renderTable = <R,>(rows: readonly R[] | undefined, columns: readonly DataColumn<R>[], keyOf: (r: R, i: number) => string, emptyKey: MarketLocaleKey, marginTop?: number) => (
    <MetricTable
      rows={rows ?? []}
      columns={columns}
      keyOf={keyOf}
      empty={emptyNote(emptyKey)}
      wrapClassName={marginTop ? css.mt14 : undefined}
      tableClassName={css.matrixTable}
      rowClassName={css.indicatorRow}
    />
  )

  return (
    <div className={cx(prim.panel, css.root)} data-dshtrading-fundamentals="">
      <div className={css.topBar}>
        <div className={css.symbolInfo}>
          <button
            type="button"
            className={css.navToggleBtn}
            aria-expanded={!navCollapsed}
            aria-label={t(navCollapsed ? 'fund.nav.expand' : 'fund.nav.collapse')}
            title={t(navCollapsed ? 'fund.nav.expand' : 'fund.nav.collapse')}
            data-dshtrading-fund-nav-toggle=""
            onClick={toggleNavCollapsed}
          >
            {navCollapsed ? '›' : '‹'}
          </button>
          <span className={css.symbolCode}>{symbol}</span>
          <span className={css.symbolName}>{resolveDisplayName({ market, symbol, name: stock?.name ?? profile?.name, ...(profile?.nameEn ? { nameEn: profile.nameEn } : {}) }, undefined, symbol, numLocale)}</span>
          <span className={cx(ui.badge('accent'), css.marketBadge)}>{market}</span>
        </div>
        <div className={css.valuationPills}>
          {topPills.map(([key, val]) => (
            <div key={key} className={css.pillItem}>
              <span className={css.pillLabel}>{t(key)}</span>
              <span className={css.pillValue}>{val}</span>
            </div>
          ))}
        </div>
      </div>

      <div className={css.mainContainer} data-nav-collapsed={navCollapsed ? 'true' : 'false'}>
        {!navCollapsed && (
          <div className={css.navTree} role="tablist">
            {NAV_GROUPS.map((grp, gi) => (
              <div key={grp.title} className={gi > 0 ? css.navGroupSpaced : undefined}>
                <div className={css.navGroupTitle}><span className={css.navGroupDot} /><span>{t(grp.title)}</span></div>
                {grp.items.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={css.navItem}
                    data-active={activeNav === item.id}
                    onClick={() => switchNav(item.id)}
                  >
                    {activeNav === item.id && <span className={css.navDotActive} />}
                    <span>{t(item.label)}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}

        <div className={css.stageContent}>
          {FINANCIAL_NAVS.has(activeNav) && (
            <>
              {matrix && matrix.periods.length > 0 && activeIndicatorRow && (
                <div className={cx(prim.surfaceCard, css.chartCard)}>
                  <div className={css.chartHeader}>
                    <div className={css.reportLink}>
                      <IconReport size={14} />
                      <span>{matrix.latestReportTitle ?? t('fund.chart.reportTitle', { period: matrix.periods[matrix.periods.length - 1] ?? '' })} &gt;</span>
                    </div>
                    <button type="button" className={ui.button('default', 'sm')} onClick={() => setShowYoY(v => !v)}>
                      {t('fund.chart.showYoy', { state: showYoY ? t('fund.switch.on') : t('fund.switch.off') })}
                    </button>
                  </div>
                  <div className={css.chartLegend}>
                    <div className={css.legendItem}><span className={css.legendBarBox} /><span>{rowNameOf(activeIndicatorRow)} {rowUnitOf(activeIndicatorRow.unit) ? `(${rowUnitOf(activeIndicatorRow.unit)})` : ''}</span></div>
                    {showYoY && <div className={css.legendItem}><span className={css.legendLineBox} /><span>{t('fund.chart.yoyLegend')}</span></div>}
                  </div>
                  <FundamentalsSvgChart
                    row={activeIndicatorRow}
                    periods={matrix.periods}
                    showYoY={showYoY}
                    valueLabel={rowNameOf(activeIndicatorRow)}
                    unitLabel={rowUnitOf(activeIndicatorRow.unit)}
                    formatValue={fv}
                    yoyLabel={t('fund.chart.yoyLegend')}
                  />
                </div>
              )}

              {matrix && matrix.periods.length > 0 ? (
                <div className={css.tableCard}>
                  <div className={css.tableHeaderBar}>
                    <span>{t('fund.matrix.currency', { currency: matrix.currency })}</span>
                    <span>{t('fund.matrix.clickHint')}</span>
                  </div>
                  <div className={prim.tableWrap}>
                    <table className={cx(prim.table, css.matrixTable)}>
                      <thead>
                        <tr>
                          <th>{t('fund.matrix.indicator')}</th>
                          {matrix.periods.map(p => <th key={p}>{p}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {displayGroups.map(group => (
                          <GroupFragment
                            key={group.id}
                            group={group}
                            periods={matrix.periods}
                            isCollapsed={collapsedGroups[group.id] === true}
                            selectedIndicatorId={selectedIndicatorId}
                            onToggleGroup={() => setCollapsedGroups(prev => ({ ...prev, [group.id]: !prev[group.id] }))}
                            onSelectIndicator={setSelectedIndicatorId}
                            formatValue={fv}
                            groupTitleOf={groupTitleOf}
                            rowNameOf={rowNameOf}
                            rowUnitOf={rowUnitOf}
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <SectionCard title={t('fund.matrix.emptyTitle')}>{emptyNote('fund.matrix.emptyHint')}</SectionCard>
              )}
            </>
          )}

          {activeNav === 'forecast' && (
            <SectionCard title={t('fund.forecast.title')} subtitle={t('fund.forecast.subtitle')}>
              {forecast?.items && forecast.items.length > 0 ? (
                <>
                  <StatBoxes compact items={[
                    { label: t('fund.forecast.epsCurrent'), value: forecast.epsCurrentYear !== undefined ? `${currency.symbol}${forecast.epsCurrentYear.toFixed(2)}` : '--', accent: 'accent' },
                    { label: t('fund.forecast.epsNext'), value: forecast.epsNextYear !== undefined ? `${currency.symbol}${forecast.epsNextYear.toFixed(2)}` : '--', accent: 'warn' },
                    { label: t('fund.forecast.targetPrice'), value: forecast.targetPriceAvg !== undefined ? `${currency.symbol}${fmtPrice(forecast.targetPriceAvg)}` : '--' },
                    { label: t('fund.forecast.orgCount'), value: `${forecast.totalOrgs ?? forecast.items.length} ${t('fund.unit.orgs')}` },
                  ]} />
                  {renderTable(forecast.items, [
                    { key: 'year', header: t('fund.forecast.col.year'), render: it => <strong>{it.year}</strong> },
                    { key: 'eps', header: t('fund.forecast.col.eps', { currency: currency.code }), render: it => <span className={css.valAccent}>{currency.symbol}{it.eps.toFixed(2)}</span> },
                    { key: 'rev', header: t('fund.forecast.col.revenue', { currency: currency.code }), format: it => fv(it.revenue * 1e8) },
                    { key: 'np', header: t('fund.forecast.col.netProfit', { currency: currency.code }), format: it => fv(it.netProfit * 1e8) },
                    { key: 'orgs', header: t('fund.forecast.col.orgs'), format: it => `${it.orgCount ?? '--'} ${t('fund.unit.orgs')}` },
                  ], it => String(it.year), 'fund.forecast.empty', 14)}
                </>
              ) : emptyNote('fund.forecast.empty')}
            </SectionCard>
          )}

          {activeNav === 'reports' && (() => {
            const reportDist = computeReportRatingDistribution(reports)
            const consensusDist = computeConsensusRatingDistribution(forecast, t)
            const hasAnyBar = reportDist.segments.length > 0 || consensusDist.segments.length > 0
            const hasReports = Boolean(reports && reports.length > 0)
            return (
              <SectionCard title={t('fund.reports.title')} subtitle={t('fund.reports.subtitle')}>
                {hasAnyBar && (
                  <div className={css.ratingSummaryCard} data-dshtrading-rating-summary="">
                    {reportDist.segments.length > 0 && (
                      <RatingDistributionBar
                        title={t('fund.reports.ratingDist.title')}
                        meta={reportDist.totalFirms === reportDist.totalReports
                          ? t('fund.reports.ratingDist.firms', { firms: reportDist.totalFirms })
                          : t('fund.reports.ratingDist.firmsAndReports', { firms: reportDist.totalFirms, reports: reportDist.totalReports })}
                        segments={reportDist.segments}
                        noBreakdownText={t('fund.reports.ratingDist.noBreakdown')}
                      />
                    )}
                    {reportDist.segments.length > 0 && consensusDist.segments.length > 0 && (
                      <hr className={css.ratingDivider} />
                    )}
                    {consensusDist.segments.length > 0 && (
                      <RatingDistributionBar
                        title={t('fund.reports.ratingDist.consensus')}
                        meta={t('fund.reports.ratingDist.analysts', { n: consensusDist.total })}
                        segments={consensusDist.segments}
                        noBreakdownText={t('fund.reports.ratingDist.noBreakdown')}
                      />
                    )}
                  </div>
                )}
                {hasReports ? (
                  <div className={css.reportsList}>
                    {reports!.map(rep => (
                      <div key={rep.id} className={css.reportItemCard}>
                        <div className={css.reportTopRow}>
                          <span className={css.reportOrg}>{rep.orgName}</span>
                          {rep.rating && <span className={ui.badge('accent')}>{rep.rating}</span>}
                          <span className={css.reportDate}>{rep.publishDate}</span>
                        </div>
                        <div className={css.reportTitle}>
                          {rep.url ? <a href={rep.url} target="_blank" rel="noreferrer" className={css.inheritLink}>{rep.title} ↗</a> : rep.title}
                        </div>
                        {rep.summary && <p className={css.reportSummary}>{rep.summary}</p>}
                        {rep.author && <div className={css.reportAuthor}>{t('fund.reports.analyst', { author: rep.author })}</div>}
                      </div>
                    ))}
                  </div>
                ) : emptyNote('fund.reports.empty')}
              </SectionCard>
            )
          })()}

          {activeNav === 'valuation' && (
            <SectionCard title={t('fund.valuation.title')} subtitle={t('fund.valuation.subtitle')}>
              {stock?.fiftyTwoWeekLow !== undefined && stock?.fiftyTwoWeekHigh !== undefined && (
                <div className={css.rangeGaugeWrap}>
                  <div className={css.rangePointerInfo}>
                    <span>{t('fund.valuation.range52w')}</span>
                    <span>{fmtPrice(stock.fiftyTwoWeekLow)} ~ {fmtPrice(stock.fiftyTwoWeekHigh)}</span>
                  </div>
                  <div className={css.rangeGaugeLabels}>
                    <span>{t('fund.valuation.low52w', { price: fmtPrice(stock.fiftyTwoWeekLow) })}</span>
                    <span>{t('fund.valuation.peNote', { note: stock.peTtm !== undefined ? (stock.peTtm < 15 ? t('fund.valuation.undervalued') : stock.peTtm < 30 ? t('fund.valuation.fair') : t('fund.valuation.overvalued')) : t('fund.valuation.assessing') })}</span>
                    <span>{t('fund.valuation.high52w', { price: fmtPrice(stock.fiftyTwoWeekHigh) })}</span>
                  </div>
                </div>
              )}
              <StatBoxes items={[
                { label: t('fund.valuation.peTtm'), value: stock?.peTtm !== undefined ? stock.peTtm.toFixed(2) : '--' },
                { label: t('fund.valuation.peDynamic'), value: stock?.peDynamic !== undefined ? stock.peDynamic.toFixed(2) : '--' },
                { label: t('fund.valuation.peStatic'), value: stock?.peStatic !== undefined ? stock.peStatic.toFixed(2) : '--' },
                { label: t('fund.valuation.pb'), value: stock?.pb !== undefined ? stock.pb.toFixed(2) : '--' },
                { label: t('fund.valuation.marketCap'), value: fv(stock?.marketCap) },
                { label: t('fund.valuation.floatCap'), value: fv(stock?.floatMarketCap) },
                { label: t('fund.valuation.dividendYield'), value: divYieldText(stock?.dividendYield) },
                { label: t('fund.valuation.turnover'), value: stock?.turnoverRate !== undefined ? `${stock.turnoverRate.toFixed(2)}%` : '--' },
              ]} />
            </SectionCard>
          )}

          {activeNav === 'biz_segments' && (
            <SectionCard title={t('fund.segments.title')} subtitle={t('fund.segments.subtitle')}>
              <div className={prim.row}>
                {([['all', 'fund.segments.all'], ['product', 'fund.segments.byProduct'], ['industry', 'fund.segments.byIndustry'], ['region', 'fund.segments.byRegion']] as const).map(([id, key]) => (
                  <button key={id} type="button" className={prim.pillBtn} data-active={segmentFilter === id} onClick={() => setSegmentFilter(id)}>
                    {t(key)}
                  </button>
                ))}
              </div>
              {renderTable(filteredSegments, [
                { key: 'seg', header: t('fund.segments.col.segment'), render: s => <strong>{s.segmentName}</strong> },
                { key: 'rev', header: t('fund.segments.col.revenue', { currency: currency.code }), format: s => fv(s.revenue) },
                {
                  key: 'ratio',
                  header: t('fund.segments.col.revenueRatio'),
                  render: s => (
                    <div className={css.ratioBarWrap}>
                      <div className={css.ratioBar} style={{ width: `${Math.min(100, Math.max(2, s.revenueRatio))}%` }} />
                      <span>{s.revenueRatio.toFixed(2)}%</span>
                    </div>
                  ),
                },
                { key: 'gp', header: t('fund.segments.col.profit', { currency: currency.code }), format: s => (s.grossProfit ? fv(s.grossProfit) : '--') },
                {
                  key: 'gm',
                  header: t('fund.segments.col.grossMargin'),
                  render: s => <span className={s.grossMargin && s.grossMargin > 0 ? css.valUp : undefined}>{s.grossMargin ? `${s.grossMargin.toFixed(2)}%` : '--'}</span>,
                },
              ], s => s.segmentName + s.classification, 'fund.segments.empty')}
            </SectionCard>
          )}

          {activeNav === 'biz_efficiency' && (
            <SectionCard title={t('fund.efficiency.title')} subtitle={t('fund.efficiency.subtitle')}>
              <StatBoxes items={[
                { label: t('fund.efficiency.inventoryDays'), value: efficiency?.inventoryTurnoverDays ? t('fund.unit.days', { n: efficiency.inventoryTurnoverDays.toFixed(1) }) : '--', accent: 'accent' },
                { label: t('fund.efficiency.receivableDays'), value: efficiency?.accountsReceivableTurnoverDays ? t('fund.unit.days', { n: efficiency.accountsReceivableTurnoverDays.toFixed(1) }) : '--', accent: 'accent' },
                { label: t('fund.efficiency.operatingCycle'), value: efficiency?.operatingCycleDays ? t('fund.unit.days', { n: efficiency.operatingCycleDays.toFixed(1) }) : '--' },
                { label: t('fund.efficiency.assetTurnover'), value: efficiency?.totalAssetTurnover ? t('fund.unit.times', { n: efficiency.totalAssetTurnover.toFixed(2) }) : '--' },
                { label: t('fund.efficiency.grossMargin'), value: efficiency?.grossProfitMargin ? `${efficiency.grossProfitMargin.toFixed(2)}%` : '--' },
                { label: t('fund.efficiency.netMargin'), value: efficiency?.netProfitMargin ? `${efficiency.netProfitMargin.toFixed(2)}%` : '--' },
                { label: t('fund.efficiency.currentRatio'), value: efficiency?.currentRatio ? efficiency.currentRatio.toFixed(2) : '--' },
                { label: t('fund.efficiency.quickRatio'), value: efficiency?.quickRatio ? efficiency.quickRatio.toFixed(2) : '--' },
              ]} />
              <p className={css.descText}>
                {efficiency?.inventoryTurnoverDays !== undefined && efficiency?.accountsReceivableTurnoverDays !== undefined
                  ? t('fund.efficiency.summary', {
                    inventory: efficiency.inventoryTurnoverDays.toFixed(1),
                    receivable: efficiency.accountsReceivableTurnoverDays.toFixed(1),
                    cycle: efficiency.operatingCycleDays !== undefined ? efficiency.operatingCycleDays.toFixed(1) : '--',
                  })
                  : t('fund.efficiency.empty')}
              </p>
            </SectionCard>
          )}

          {activeNav === 'smart_shareholders' && (
            <SectionCard title={t('fund.holders.title')} subtitle={t('fund.holders.subtitle')}>
              {holderSummary && (
                <StatBoxes compact items={[
                  { label: t('fund.holders.totalHolders'), value: holderSummary.totalHolders ? holdersWan(holderSummary.totalHolders) : '--', accent: 'accent' },
                  { label: t('fund.holders.avgShares'), value: holderSummary.avgFreeShares ? t('fund.unit.shares', { n: holderSummary.avgFreeShares.toLocaleString() }) : '--' },
                  { label: t('fund.holders.avgValue'), value: holderSummary.avgHoldAmount ? wanCur(holderSummary.avgHoldAmount) : '--' },
                  { label: t('fund.holders.concentration'), value: holderSummary.concentration ?? t('fund.holders.moderate'), accent: 'warn' },
                ]} />
              )}
              {renderTable(shareholders, [
                { key: 'rank', header: t('fund.holders.col.rank'), width: 40, render: (_, i) => <span className={css.holderRank}>{i + 1}</span> },
                { key: 'name', header: t('fund.holders.col.name'), cellClassName: css.holderName, format: sh => sh.name },
                { key: 'shares', header: t('fund.holders.col.shares'), format: sh => (sh.shares !== undefined ? fv(sh.shares) : '--') },
                { key: 'ratio', header: t('fund.holders.col.ratio'), format: sh => (sh.ratio !== undefined ? `${sh.ratio.toFixed(2)}%` : '--') },
                {
                  key: 'chg',
                  header: t('fund.holders.col.change'),
                  render: sh => <ChangeBadge text={sh.change} up={Boolean(sh.change?.includes('+') || Number(sh.change) > 0)} down={Boolean(sh.change?.includes('-') || Number(sh.change) < 0)} fallback={t('fund.holders.unchanged')} />,
                },
              ], sh => sh.name, 'fund.holders.empty')}
            </SectionCard>
          )}

          {activeNav === 'smart_insider' && (
            <SectionCard title={t('fund.insider.title')} subtitle={t('fund.insider.subtitle')}>
              {renderTable(insiderTrades, [
                { key: 'holder', header: t('fund.insider.col.holder'), cellClassName: css.holderName, format: it => it.holderName },
                {
                  key: 'type',
                  header: t('fund.insider.col.type'),
                  render: it => {
                    const up = it.changeType.includes('+') || it.changeType === '新进' || it.changeType.includes('增') // i18n-allow: 数据源中文枚举值匹配谓词，非 UI 文案
                    const down = it.changeType.includes('-') || it.changeType.includes('减') // i18n-allow: 数据源中文枚举值匹配谓词，非 UI 文案
                    return <ChangeBadge text={it.changeType} up={up} down={down} />
                  },
                },
                { key: 'shares', header: t('fund.insider.col.shares'), format: it => (it.changeShares ? fv(it.changeShares) : '--') },
                { key: 'ratio', header: t('fund.insider.col.ratio'), format: it => (it.postHoldingRatio !== undefined ? `${it.postHoldingRatio.toFixed(2)}%` : '--') },
                { key: 'date', header: t('fund.insider.col.date'), format: it => it.date ?? '--' },
              ], (it, idx) => it.holderName + idx, 'fund.insider.empty')}
            </SectionCard>
          )}

          {activeNav === 'smart_institutional' && (
            <SectionCard title={t('fund.institutional.title')} subtitle={t('fund.institutional.subtitle')}>
              {renderTable(institutionalHoldings, [
                { key: 'org', header: t('fund.institutional.col.org'), cellClassName: css.holderName, format: i => i.orgName ?? '--' },
                { key: 'type', header: t('fund.institutional.col.type'), render: i => <span className={ui.badge('accent')}>{i.orgType}</span> },
                { key: 'shares', header: t('fund.institutional.col.shares'), format: i => (i.holdingShares ? fv(i.holdingShares) : '--') },
                { key: 'ratio', header: t('fund.institutional.col.ratio'), format: i => (i.holdingRatio ? `${i.holdingRatio.toFixed(2)}%` : '--') },
                { key: 'val', header: t('fund.institutional.col.value', { currency: currency.code }), format: i => (i.marketCap ? yiCur(i.marketCap) : '--') },
                {
                  key: 'chg',
                  header: t('fund.institutional.col.change'),
                  render: i => <ChangeBadge text={i.change} up={Boolean(i.change?.includes('+') || Number(i.change) > 0)} down={Boolean(i.change?.includes('-') || Number(i.change) < 0)} fallback={t('fund.holders.unchanged')} />,
                },
              ], (inst, idx) => inst.orgName ?? String(idx), 'fund.institutional.empty')}
            </SectionCard>
          )}

          {activeNav === 'profile_overview' && (
            <SectionCard title={t('fund.profile.title')} subtitle={t('fund.profile.subtitle')}>
              <StatBoxes items={[
                { label: t('fund.profile.fullName'), value: profile?.fullName ?? profile?.name ?? stock?.name ?? symbol },
                ...(profile?.nameEn ? [{ label: t('fund.profile.nameEn'), value: profile.nameEn }] : []),
                ...(profile?.industry ? [{ label: t('fund.profile.industry'), value: profile.industry }] : []),
                ...(profile?.registeredCapital ? [{ label: t('fund.profile.registeredCapital'), value: profile.registeredCapital }] : []),
                ...(profile?.employeeCount ? [{ label: t('fund.profile.employees'), value: profile.employeeCount }] : []),
                ...(profile?.address ? [{ label: t('fund.profile.address'), value: profile.address, valueClass: css.addrVal }] : []),
                {
                  label: t('fund.profile.website'),
                  value: profile?.website ? <a href={profile.website} target="_blank" rel="noreferrer" className={css.accentLink}>{profile.website} ↗</a> : '--',
                },
              ]} />
              <div>
                <span className={css.descLabel}>{t('fund.profile.description')}</span>
                <p className={css.descText}>{profile?.description ?? t('fund.profile.descriptionFallback', { symbol })}</p>
              </div>
            </SectionCard>
          )}

          {activeNav === 'profile_executives' && (
            <SectionCard title={t('fund.executives.title')} subtitle={t('fund.executives.subtitle')}>
              <StatBoxes items={[
                ...(profile?.chairman ? [{ label: t('fund.executives.chairman'), value: profile.chairman }] : []),
                ...(profile?.generalManager ? [{ label: t('fund.executives.generalManager'), value: profile.generalManager }] : []),
                ...(profile?.legalRepresentative ? [{ label: t('fund.executives.legalRep'), value: profile.legalRepresentative }] : []),
                ...(profile?.boardSecretary ? [{ label: t('fund.executives.boardSecretary'), value: profile.boardSecretary }] : []),
              ]} />
            </SectionCard>
          )}

          {activeNav === 'action_dividends' && (
            <SectionCard title={t('fund.dividends.title')} subtitle={t('fund.dividends.subtitle')}>
              {renderTable(dividends, [
                { key: 'year', header: t('fund.dividends.col.year'), render: d => <strong>{d.planYear}</strong> },
                { key: 'plan', header: t('fund.dividends.col.plan'), format: d => d.dividendPlan },
                { key: 'cash', header: t('fund.dividends.col.cash', { currency: currency.code }), render: d => <span className={css.valAccent}>{d.cashDividend !== undefined ? `${currency.symbol}${d.cashDividend.toFixed(3)}` : '--'}</span> },
                { key: 'ex', header: t('fund.dividends.col.exDate'), format: d => d.exDividendDate ?? '--' },
                { key: 'rec', header: t('fund.dividends.col.recordDate'), format: d => d.recordDate ?? '--' },
              ], (d, i) => d.planYear + i, 'fund.dividends.empty')}
            </SectionCard>
          )}

          {activeNav === 'action_buybacks' && (
            <SectionCard title={t('fund.buybacks.title')} subtitle={t('fund.buybacks.subtitle')}>
              {renderTable(buybacks, [
                { key: 'date', header: t('fund.buybacks.col.date'), render: b => <strong>{b.date}</strong> },
                { key: 'amt', header: t('fund.buybacks.col.amount'), format: b => (b.buybackAmount ? yiCur(b.buybackAmount) : '--') },
                { key: 'sh', header: t('fund.buybacks.col.shares'), format: b => (b.buybackShares ? fv(b.buybackShares) : '--') },
                { key: 'pr', header: t('fund.buybacks.col.priceRange'), format: b => b.priceRange ?? '--' },
                { key: 'st', header: t('fund.buybacks.col.status'), render: b => <span className={ui.badge('accent')}>{b.status}</span> },
              ], (b, i) => b.date + i, 'fund.buybacks.empty')}
            </SectionCard>
          )}

          {activeNav === 'action_splits' && (
            <SectionCard title={t('fund.splits.title')} subtitle={t('fund.splits.subtitle')}>
              {renderTable(splits, [
                { key: 'date', header: t('fund.splits.col.date'), render: s => <strong>{s.date}</strong> },
                { key: 'ratio', header: t('fund.splits.col.ratio'), render: s => <span className={css.valAccent}>{s.ratio}</span> },
                { key: 'desc', header: t('fund.splits.col.description'), format: s => s.description },
              ], (s, i) => s.date + i, 'fund.splits.empty')}
            </SectionCard>
          )}
        </div>
      </div>
    </div>
  )
}

function GroupFragment({ group, periods, isCollapsed, selectedIndicatorId, onToggleGroup, onSelectIndicator, formatValue, groupTitleOf, rowNameOf, rowUnitOf }: {
  group: FinancialReportGroup
  periods: string[]
  isCollapsed?: boolean
  selectedIndicatorId: string
  onToggleGroup: () => void
  onSelectIndicator: (id: string) => void
  formatValue: (val: number | undefined, unit?: string, isRatio?: boolean) => string
  groupTitleOf: (group: FinancialReportGroup) => string
  rowNameOf: (row: FinancialIndicatorRow) => string
  rowUnitOf: (unit?: string) => string | undefined
}) {
  return (
    <>
      <tr className={css.groupRow} onClick={onToggleGroup}>
        <td colSpan={periods.length + 1}><span>{isCollapsed ? '▶' : '▼'} {groupTitleOf(group)}</span></td>
      </tr>
      {!isCollapsed && group.rows.map(row => {
        const unitLabel = rowUnitOf(row.unit)
        return (
        <tr key={row.id} className={css.indicatorRow} data-active={row.id === selectedIndicatorId ? 'true' : undefined} onClick={() => onSelectIndicator(row.id)}>
          <td>
            <div className={css.indicatorName}>
              <span className={css.indicatorDot} />
              <span>{rowNameOf(row)} {unitLabel ? `(${unitLabel})` : ''}</span>
            </div>
          </td>
          {periods.map(p => {
            const cell = row.values[p]
            const changeInfo = formatChange(cell?.changePercent)
            return (
              <td key={p}>
                <div className={css.cellValue}>{formatValue(cell?.value, row.unit)}</div>
                {cell?.changePercent !== undefined && <div className={cx(css.cellChange, changeInfo.cls)}>{changeInfo.text}</div>}
              </td>
            )
          })}
        </tr>
        )
      })}
    </>
  )
}

export function FundamentalsSvgChart({
  row,
  periods,
  showYoY,
  valueLabel,
  unitLabel,
  formatValue,
  yoyLabel,
}: {
  row: FinancialIndicatorRow
  periods: string[]
  showYoY: boolean
  valueLabel?: string | undefined
  unitLabel?: string | undefined
  formatValue?: ((val: number | undefined, unit?: string, isRatio?: boolean) => string) | undefined
  yoyLabel?: string | undefined
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const vals = periods.map(p => row.values[p]?.value ?? 0)
  const yoys = periods.map(p => row.values[p]?.changePercent ?? 0)
  const valRange = Math.max(...vals, 0.001) - Math.min(...vals, 0) || 1
  const minYoy = Math.min(...yoys, -10)
  const yoyRange = Math.max(...yoys, 10) - minYoy || 1
  const width = 600, height = 150, padX = 40, padTop = 20, padBottom = 25
  const chartW = width - padX * 2, chartH = height - padTop - padBottom
  const step = periods.length > 1 ? chartW / (periods.length - 1) : chartW / 2
  const barW = Math.min(24, Math.max(12, step * 0.45))
  const hitW = periods.length > 1 ? Math.max(barW + 8, step) : chartW
  const yoyY = (i: number) => padTop + chartH - (((yoys[i] ?? 0) - minYoy) / yoyRange) * chartH
  const points = periods.map((_, i) => `${padX + i * step},${yoyY(i)}`).join(' ')
  const hoveredPeriod = hoverIdx !== null && hoverIdx >= 0 && hoverIdx < periods.length ? periods[hoverIdx] : undefined
  const hoveredCell = hoveredPeriod !== undefined ? row.values[hoveredPeriod] : undefined
  const hoveredPct = hoverIdx !== null ? ((padX + hoverIdx * step) / width) * 100 : 50
  const popoverStyle: React.CSSProperties = hoveredPct > 65
    ? { right: 8 }
    : hoveredPct < 35
      ? { left: 8 }
      : { left: `${hoveredPct}%`, transform: 'translateX(-50%)' }
  const fmtVal = formatValue ?? ((v: number | undefined) => (v === undefined ? '--' : formatScaled(v, 'en')))
  const formattedVal = hoveredCell !== undefined
    ? `${fmtVal(hoveredCell.value, row.unit)}${unitLabel && unitLabel !== '%' ? ` ${unitLabel}` : ''}`
    : '--'
  const changeInfo = formatChange(hoveredCell?.changePercent)

  return (
    <div className={css.svgChartWrap} onMouseLeave={() => setHoverIdx(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} className={css.svgChart} preserveAspectRatio="none">
        <line x1={padX} y1={padTop + chartH} x2={width - padX} y2={padTop + chartH} stroke="var(--dsw-futu-border-default)" strokeWidth="1" />
        <line x1={padX} y1={padTop + chartH / 2} x2={width - padX} y2={padTop + chartH / 2} stroke="var(--dsw-futu-border-default)" strokeWidth="1" strokeDasharray="3,3" />
        {hoverIdx !== null && hoveredPeriod !== undefined && (
          <rect
            className={css.svgHitBand}
            x={padX + hoverIdx * step - Math.min(hitW, barW + 16) / 2}
            y={padTop}
            width={Math.min(hitW, barW + 16)}
            height={chartH}
            rx="3"
          />
        )}
        {periods.map((p, i) => {
          const cxPos = padX + i * step
          const barH = Math.max(2, ((vals[i] ?? 0) / valRange) * chartH)
          const active = hoverIdx === i
          return (
            <g key={`bar-${p}`}>
              <rect
                className={css.svgBar}
                x={cxPos - barW / 2}
                y={padTop + chartH - barH}
                width={barW}
                height={barH}
                fill="var(--dsw-futu-accent)"
                rx="3"
                opacity={hoverIdx === null ? 0.85 : active ? 1 : 0.45}
              />
              <text x={cxPos} y={height - 6} fontSize="10" textAnchor="middle" fill={active ? 'var(--dsw-futu-text-primary)' : 'var(--dsw-futu-text-muted)'}>{p}</text>
            </g>
          )
        })}
        {showYoY && periods.length > 1 && (
          <>
            <polyline points={points} fill="none" stroke="var(--dsw-futu-vwap)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
            {periods.map((p, i) => {
              const active = hoverIdx === i
              return (
                <circle
                  key={`dot-${p}`}
                  cx={padX + i * step}
                  cy={yoyY(i)}
                  r={active ? 5 : 3.5}
                  fill={active ? 'var(--dsw-futu-vwap)' : 'var(--dsw-futu-bg-surface)'}
                  stroke="var(--dsw-futu-vwap)"
                  strokeWidth="2"
                  pointerEvents="none"
                />
              )
            })}
          </>
        )}
        {periods.map((p, i) => (
          <rect
            key={`hit-${p}`}
            className={css.svgHitRect}
            data-period-hit={p}
            x={padX + i * step - hitW / 2}
            y={padTop}
            width={hitW}
            height={chartH + padBottom}
            tabIndex={0}
            aria-label={`${p}: ${fmtVal(row.values[p]?.value, row.unit)}`}
            onMouseEnter={() => setHoverIdx(i)}
            onFocus={() => setHoverIdx(i)}
            onBlur={() => setHoverIdx(cur => (cur === i ? null : cur))}
          />
        ))}
      </svg>
      {hoveredPeriod !== undefined && (
        <div className={css.svgHoverCard} style={popoverStyle} role="tooltip" data-dshtrading-fund-chart-tooltip="">
          <div className={css.svgHoverPeriod}>{hoveredPeriod}</div>
          <div className={css.svgHoverRow}>
            <span className={css.svgHoverLabel}>{valueLabel ?? row.name}</span>
            <span className={css.svgHoverVal}>{formattedVal}</span>
          </div>
          <div className={css.svgHoverRow}>
            <span className={css.svgHoverLabel}>{yoyLabel ?? 'YoY (%)'}</span>
            <span className={cx(css.svgHoverVal, changeInfo.cls)}>{changeInfo.text}</span>
          </div>
        </div>
      )}
    </div>
  )
}
