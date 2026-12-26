/**
 * Title-adjacent chat/session switcher dropdown registered in `conversation.session.header.actions`.
 * Lists every workspace and its active (non-archived) sessions so users can jump between chats in one click.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { MarketLocaleKey } from './contract.ts'
import { currentSessionId } from './current-session.ts'
import css from './chat-switcher.module.css'

type Translate = (key: MarketLocaleKey, params?: Record<string, string | number>) => string

interface WorkspaceItemLike {
  workspaceId?: unknown
  title?: unknown
  sessionIds?: unknown
}

interface WorkspaceSnapshotLike {
  items?: readonly WorkspaceItemLike[]
  archivedSessionIds?: readonly string[]
}

export interface ChatSwitcherProps {
  t: Translate
  sessionId?: string
  useWorkspaces?: <T>(selector: (value: WorkspaceSnapshotLike) => T) => T
  useSessions?: <T>(selector: (value: SessionListState) => T) => T
  openSession(sessionId: string): void
  startNewSession(workspaceId?: string): void
}

interface SessionRow {
  id: string
  title: string
  updatedAt: number
}

interface WorkspaceGroup {
  workspaceId: string
  title: string
  sessions: SessionRow[]
}

const POPOVER_WIDTH = 300

function lookupSession(byId: SessionListState['byId'] | undefined, id: string): { displayTitle?: string; title?: string; updatedAt?: number; blank?: boolean; origin?: string } | undefined {
  if (byId === undefined) return undefined
  return (byId as Record<string, { displayTitle?: string; title?: string; updatedAt?: number; blank?: boolean; origin?: string } | undefined>)[id]
}

export function ChatSwitcher(props: ChatSwitcherProps): React.JSX.Element {
  const { t, useWorkspaces, useSessions, openSession, startNewSession } = props
  const workspacesSnap = useWorkspaces ? useWorkspaces(v => v) : undefined
  const sessionsSnap = useSessions ? useSessions(v => v) : undefined

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number }>({ left: 8, top: 44, maxHeight: 400 })
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const activeId = props.sessionId ?? currentSessionId()

  const groups = useMemo<WorkspaceGroup[]>(() => {
    const archived = new Set(workspacesSnap?.archivedSessionIds ?? [])
    const items = workspacesSnap?.items ?? []
    const byId = sessionsSnap?.byId
    const out: WorkspaceGroup[] = []
    for (const item of items) {
      const wsId = typeof item.workspaceId === 'string' ? item.workspaceId : ''
      if (!wsId) continue
      const wsTitle = typeof item.title === 'string' && item.title.trim() !== '' ? item.title.trim() : wsId
      const ids = Array.isArray(item.sessionIds) ? item.sessionIds.filter((s): s is string => typeof s === 'string' && s !== '') : []
      const sessions: SessionRow[] = []
      for (const id of ids) {
        if (archived.has(id)) continue
        const rec = lookupSession(byId, id)
        if (rec === undefined || rec.blank === true || rec.origin === 'subagent') continue
        const rawTitle = rec.displayTitle?.trim() || rec.title?.trim() || id
        sessions.push({ id, title: rawTitle, updatedAt: rec.updatedAt ?? 0 })
      }
      sessions.sort((a, b) => b.updatedAt - a.updatedAt)
      out.push({ workspaceId: wsId, title: wsTitle, sessions })
    }
    return out
  }, [workspacesSnap, sessionsSnap])

  const filteredGroups = useMemo<WorkspaceGroup[]>(() => {
    const q = query.trim().toLowerCase()
    if (!q) return groups
    const out: WorkspaceGroup[] = []
    for (const g of groups) {
      const wsMatch = g.title.toLowerCase().includes(q)
      const matched = wsMatch ? g.sessions : g.sessions.filter(s => s.title.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
      if (wsMatch || matched.length > 0) out.push({ ...g, sessions: matched })
    }
    return out
  }, [groups, query])

  const activeSessionTitle = useMemo(() => {
    if (!activeId) return t('chat.switcher.title')
    for (const g of groups) {
      const hit = g.sessions.find(s => s.id === activeId)
      if (hit !== undefined) return hit.title
    }
    const rec = lookupSession(sessionsSnap?.byId, activeId)
    return rec?.displayTitle?.trim() || rec?.title?.trim() || activeId
  }, [groups, activeId, sessionsSnap?.byId, t])

  const computePos = (): void => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect || typeof window === 'undefined') return
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - 8))
    const top = Math.max(8, rect.bottom + 6)
    const maxHeight = Math.max(180, Math.min(460, window.innerHeight - top - 16))
    setPos({ left, top, maxHeight })
  }

  useEffect(() => {
    if (!open) return
    computePos()
    const focusId = requestAnimationFrame(() => { inputRef.current?.focus() })
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) }
    }
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target as Node
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onResize = (): void => { computePos() }
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(focusId)
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={css.trigger}
        data-open={open ? 'true' : undefined}
        data-dshtrading-chat-switcher=""
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('chat.switcher.title')}
        onClick={() => {
          setQuery('')
          setOpen(prev => !prev)
        }}
      >
        <span className={css.triggerTitle}>{activeSessionTitle}</span>
        <svg className={css.chevron} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          className={css.popover}
          role="menu"
          aria-label={t('chat.switcher.title')}
          data-dshtrading-chat-switcher-popover=""
          style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight }}
        >
          <div className={css.searchRow}>
            <input
              ref={inputRef}
              type="text"
              className={css.searchInput}
              value={query}
              placeholder={t('chat.switcher.search')}
              onChange={e => setQuery(e.target.value)}
            />
            <button
              type="button"
              className={css.newBtn}
              onClick={() => {
                setOpen(false)
                startNewSession()
              }}
            >
              + {t('chat.switcher.new')}
            </button>
          </div>
          <div className={css.list}>
            {filteredGroups.length === 0 ? (
              <div className={css.empty}>{t('chat.switcher.empty')}</div>
            ) : (
              filteredGroups.map(group => (
                <div key={group.workspaceId} className={css.group}>
                  <div className={css.groupHeader}>
                    <span className={css.groupTitle}>{group.title}</span>
                    <button
                      type="button"
                      className={css.groupNewBtn}
                      title={t('chat.switcher.newInWs', { workspace: group.title })}
                      onClick={() => {
                        setOpen(false)
                        startNewSession(group.workspaceId)
                      }}
                    >
                      +
                    </button>
                  </div>
                  {group.sessions.length === 0 ? (
                    <div className={css.groupEmpty}>{t('chat.switcher.noSessions')}</div>
                  ) : (
                    group.sessions.map(session => {
                      const isActive = session.id === activeId
                      return (
                        <button
                          key={session.id}
                          type="button"
                          role="menuitem"
                          className={css.item}
                          data-active={isActive ? 'true' : undefined}
                          onClick={() => {
                            setOpen(false)
                            if (!isActive) openSession(session.id)
                          }}
                        >
                          <span className={css.itemTitle}>{session.title}</span>
                          {isActive && <span className={css.check} aria-hidden="true">✓</span>}
                        </button>
                      )
                    })
                  )}
                </div>
              ))
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
