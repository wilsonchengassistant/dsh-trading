/**
 * Left docked watchlist container (expanded MarketSidebar or 44px folded rail) + update badge sync.
 */
import { useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { MarketSidebar, type MarketSidebarProps } from './MarketSidebar.tsx'
import type { FoldStore } from './fold-store.ts'
import { IconFoldPanel, IconQuotes, IconSettings, IconUpdate, IconWatchlist } from './icons.tsx'
import { fetchUpdateBadge, type UpdateBadgeState, type UpdateBadgeStatus } from './api.ts'
import { clampMarketWidth, MARKET_WIDTH_DEFAULT, MARKET_WIDTH_MAX, MARKET_WIDTH_MIN, marketWidthStore } from './market-width-store.ts'
import { shellColumnEl } from './shell-columns.ts'
import type { Observable, SelectionState, WatchlistGroupOpResult, WatchlistGroupsState, Watchlists } from './store.ts'
import type { Instrument, MarketId } from './types.ts'
import { cx } from './ui-kit.tsx'
import css from './market-dock.module.css'

export interface MarketDockInjected {
  hooks: {
    selection: Observable<SelectionState>
    watchlists: Observable<Watchlists>
    marketFolded: FoldStore
    groups: Observable<WatchlistGroupsState>
  }
  addInstrument(market: MarketId, instrument: Instrument): void
  removeInstrument(market: MarketId, symbol: string): void
  selectInstrument(instrument: Instrument): void
  toggleFold(): void
  openSettings(): void
  createGroup(name: string): Promise<WatchlistGroupOpResult>
  renameGroup(id: string, name: string): Promise<WatchlistGroupOpResult>
  deleteGroup(id: string): Promise<boolean>
  assignGroupMember(id: string, market: string, symbol: string, member: boolean, name?: string): Promise<boolean>
  setActiveGroup(id: string | null): void
}

export type MarketDockProps = PropsRuntime<'shell.overlay'> & PropsLocale<'dshtrading.market'> & InjectFace<MarketDockInjected>

const UPDATE_TITLE_KEY = {
  ready: 'entry.updateReadyTitle', updating: 'entry.updating', available: 'entry.updateAvailable', idle: 'entry.update',
} as const

export function MarketDock(props: MarketDockProps) {
  const { t, useMarketFolded, toggleFold, openSettings } = props
  const folded = useMarketFolded(v => v)
  const [left, setLeft] = useState(0)
  const [width, setWidth] = useState(() => marketWidthStore().getSnapshot())
  const widthRef = useRef(width)
  const lastResizeDownRef = useRef<{ time: number; x: number } | null>(null)
  const [updateBadge, setUpdateBadge] = useState<UpdateBadgeState>({ status: 'idle', available: false })
  const openUpdater = (): void => { window.dispatchEvent(new CustomEvent('dshtrading-updater-open')) }

  const applyWidth = (next: number, persist: boolean): void => {
    const clamped = clampMarketWidth(next)
    widthRef.current = clamped
    setWidth(clamped)
    if (persist) marketWidthStore().set(clamped)
  }

  useEffect(() => () => { delete document.body.dataset.dshtradingMarketResizing }, [])

  const onResizePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    // Pointer capture + rapid drags can suppress the browser's native dblclick;
    // recognize a second press on the same spot ourselves for the reset gesture.
    const now = Date.now()
    const previous = lastResizeDownRef.current
    if (previous !== null && now - previous.time < 400 && Math.abs(e.clientX - previous.x) <= 6) {
      lastResizeDownRef.current = null
      applyWidth(MARKET_WIDTH_DEFAULT, true)
      return
    }
    lastResizeDownRef.current = { time: now, x: e.clientX }
    const handle = e.currentTarget
    const startX = e.clientX
    const startWidth = widthRef.current
    handle.setPointerCapture(e.pointerId)
    document.body.dataset.dshtradingMarketResizing = 'on'
    const finish = (finalWidth: number): void => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onCancel)
      delete document.body.dataset.dshtradingMarketResizing
      applyWidth(finalWidth, true)
    }
    const onMove = (m: PointerEvent): void => { applyWidth(startWidth + (m.clientX - startX), false) }
    const onUp = (u: PointerEvent): void => { finish(startWidth + (u.clientX - startX)) }
    const onCancel = (): void => { finish(widthRef.current) }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onCancel)
  }

  const onResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const delta = (e.shiftKey ? 40 : 16) * (e.key === 'ArrowLeft' ? -1 : 1)
    applyWidth(widthRef.current + delta, true)
  }

  useEffect(() => {
    document.body.dataset.dshtradingMarketFolded = folded ? 'on' : 'off'
    return () => { delete document.body.dataset.dshtradingMarketFolded }
  }, [folded])

  useEffect(() => {
    let disposed = false
    let lastReadAt = 0
    const read = async (): Promise<void> => {
      lastReadAt = Date.now()
      const badge = await fetchUpdateBadge()
      if (!disposed && badge !== null) setUpdateBadge(badge)
    }
    void read()
    const initialFollowup = setTimeout(() => { void read() }, 25_000)
    const onVisibility = (): void => { if (document.visibilityState === 'visible' && Date.now() - lastReadAt >= 30_000) void read() }
    const onUpdateEvent = (event: Event): void => {
      const detail = (event as CustomEvent<{ available?: boolean; status?: UpdateBadgeStatus; version?: string }>).detail
      if (detail === undefined) return
      const status: UpdateBadgeStatus = detail.status ?? (detail.available === true ? 'available' : 'idle')
      setUpdateBadge({ status, available: detail.available ?? (status === 'available' || status === 'ready'), ...(detail.version !== undefined ? { version: detail.version } : {}) })
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('dshtrading-update-available', onUpdateEvent)
    return () => {
      disposed = true; clearTimeout(initialFollowup)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('dshtrading-update-available', onUpdateEvent)
    }
  }, [])

  useEffect(() => {
    let disposed = false
    const timer = setInterval(async () => {
      const badge = await fetchUpdateBadge()
      if (!disposed && badge !== null) setUpdateBadge(badge)
    }, updateBadge.status === 'updating' ? 2_000 : 5 * 60 * 1000)
    return () => { disposed = true; clearInterval(timer) }
  }, [updateBadge.status])

  useEffect(() => {
    let raf = 0
    const measure = (): void => {
      const frame = document.querySelector<HTMLElement>('div:has(> [data-shell-overlay])')
      const details = shellColumnEl(frame, 'rightbarCol')
      setLeft(details && !details.hasAttribute('data-rightbar-col') ? Math.max(0, details.getBoundingClientRect().right) : 0)
    }
    measure()
    const observer = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure) })
    const frame = document.querySelector('div:has(> [data-shell-overlay])')
    if (frame !== null) { for (const child of Array.from(frame.children)) observer.observe(child); observer.observe(frame) }
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); cancelAnimationFrame(raf) }
  }, [])

  const desktopApi = typeof window !== 'undefined' && 'desktop' in window ? (window as { desktop?: { relaunch?: () => void } }).desktop : undefined
  const relaunchFn = typeof desktopApi?.relaunch === 'function' ? () => desktopApi.relaunch?.() : undefined

  return (
    <div className={css.dock} data-dshtrading-market-dock="" data-folded={folded ? 'true' : undefined} style={{ left, ...(folded ? {} : { width }) }}>
      {!folded && (
        <div
          className={css.resizeHandle}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('sidebar.resize')}
          aria-valuemin={MARKET_WIDTH_MIN}
          aria-valuemax={MARKET_WIDTH_MAX}
          aria-valuenow={width}
          tabIndex={0}
          data-dshtrading-market-resize-handle=""
          onPointerDown={onResizePointerDown}
          onDoubleClick={() => { applyWidth(MARKET_WIDTH_DEFAULT, true) }}
          onKeyDown={onResizeKeyDown}
        />
      )}
      {folded ? (
        <div className={css.rail} role="toolbar" aria-orientation="vertical">
          <button type="button" className={css.railButton} aria-label={t('sidebar.expand')} title={t('sidebar.expand')} onClick={toggleFold}><IconFoldPanel size={16} /></button>
          <button type="button" className={css.railButton} aria-label={t('tab.watch')} title={t('tab.watch')} data-active="true" onClick={toggleFold}><IconWatchlist size={16} /></button>
          <div className={css.railDivider} aria-hidden="true" />
          <button type="button" className={css.railButton} aria-label={t('stage.quote')} title={t('stage.quote')} onClick={toggleFold}><IconQuotes size={16} /></button>
          <button type="button" className={cx(css.railButton, css.railUpdate)} aria-label={t('entry.update')} title={t(UPDATE_TITLE_KEY[updateBadge.status])} onClick={openUpdater}>
            <IconUpdate size={16} />
            {updateBadge.status !== 'idle' && <span className={css.badgeDot} data-status={updateBadge.status} aria-hidden="true" />}
          </button>
          <button type="button" className={cx(css.railButton, css.railSettings)} aria-label={t('entry.settings')} title={t('entry.settings')} onClick={openSettings}><IconSettings size={16} /></button>
        </div>
      ) : (
        <MarketSidebar
          {...(props as unknown as MarketSidebarProps)}
          onFold={toggleFold}
          updateAvailable={updateBadge.available}
          updateBadge={updateBadge}
          onOpenUpdater={openUpdater}
          {...(relaunchFn !== undefined ? { onRestartToUpdate: relaunchFn } : {})}
        />
      )}
    </div>
  )
}
