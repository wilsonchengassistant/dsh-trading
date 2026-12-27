/**
 * Title-adjacent chat/session switcher dropdown registered in `conversation.session.header.actions`.
 * Lists every workspace and its active (non-archived) sessions so users can jump between chats in one click.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { MarketLocaleKey } from './contract.ts'
import { currentSessionId } from './current-session.ts'
import { readJson, writeJson } from './store.ts'
import { IconArchive, IconPin, IconRename } from './icons.tsx'
import css from './chat-switcher.module.css'

const PINNED_KEY = 'dshtrading.home.history.pinned.v1'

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

interface SessionStatusEntryLike {
  readonly running?: unknown
  readonly completionUnread?: boolean
}

export interface ChatSwitcherProps {
  t: Translate
  sessionId?: string
  useWorkspaces?: <T>(selector: (value: WorkspaceSnapshotLike) => T) => T
  useSessions?: <T>(selector: (value: SessionListState) => T) => T
  useSessionStatus?: <T>(selector: (value: ReadonlyMap<string, SessionStatusEntryLike>) => T) => T
  openSession(sessionId: string): void
  startNewSession(workspaceId?: string): void
  renameSession?(sessionId: string, title: string): Promise<void>
  archiveSession?(sessionId: string): void
}

interface SessionRow {
  id: string
  title: string
  updatedAt: number
  running: boolean
  unread: boolean
  pinned: boolean
}

interface WorkspaceGroup {
  workspaceId: string
  title: string
  sessions: SessionRow[]
}

const POPOVER_WIDTH = 300

function lookupSession(byId: SessionListState['byId'] | undefined, id: string): { displayTitle?: string; title?: string; updatedAt?: number; blank?: boolean; origin?: string; running?: boolean } | undefined {
  if (byId === undefined) return undefined
  return (byId as Record<string, { displayTitle?: string; title?: string; updatedAt?: number; blank?: boolean; origin?: string; running?: boolean } | undefined>)[id]
}

function readPinnedIds(): string[] {
  const raw = readJson<unknown>(PINNED_KEY, [])
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string' && id !== '') : []
}

export function ChatSwitcher(props: ChatSwitcherProps): React.JSX.Element {
  const { t, useWorkspaces, useSessions, useSessionStatus, openSession, startNewSession, renameSession, archiveSession } = props
  const workspacesSnap = useWorkspaces ? useWorkspaces(v => v) : undefined
  const sessionsSnap = useSessions ? useSessions(v => v) : undefined
  const statusMap = useSessionStatus ? useSessionStatus(v => v) : undefined

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [renaming, setRenaming] = useState<{ sessionId: string; value: string } | null>(null)
  const renamingRef = useRef<{ sessionId: string; value: string } | null>(null)
  renamingRef.current = renaming
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => readPinnedIds())
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number }>({ left: 8, top: 44, maxHeight: 400 })
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const togglePin = (sessionId: string): void => {
    setPinnedIds(prev => {
      const next = prev.includes(sessionId) ? prev.filter(id => id !== sessionId) : [sessionId, ...prev]
      writeJson(PINNED_KEY, next)
      return next
    })
  }

  const activeId = props.sessionId ?? currentSessionId()

  const groups = useMemo<WorkspaceGroup[]>(() => {
    const archived = new Set(workspacesSnap?.archivedSessionIds ?? [])
    const pinnedSet = new Set(pinnedIds)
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
        const status = statusMap?.get(id)
        const running = rec.running === true || status?.running === true
        const unread = !running && status?.completionUnread === true
        sessions.push({ id, title: rawTitle, updatedAt: rec.updatedAt ?? 0, running, unread, pinned: pinnedSet.has(id) })
      }
      sessions.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return b.updatedAt - a.updatedAt
      })
      out.push({ workspaceId: wsId, title: wsTitle, sessions })
    }
    return out
  }, [workspacesSnap, sessionsSnap, statusMap, pinnedIds])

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
    if (!open) { setRenaming(null); return }
    computePos()
    const focusId = requestAnimationFrame(() => { inputRef.current?.focus() })
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        if (renamingRef.current !== null) setRenaming(null)
        else setOpen(false)
      }
    }
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target as Node
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setRenaming(null)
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
          setPinnedIds(readPinnedIds())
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
                      const isRenaming = renaming?.sessionId === session.id
                      const commitRename = (): void => {
                        const draft = renamingRef.current
                        if (draft === null || draft.sessionId !== session.id) return
                        const next = draft.value.trim()
                        setRenaming(null)
                        if (next === '' || next === session.title || renameSession === undefined) return
                        renameSession(session.id, next).catch(err => console.warn('[dsh-trading] session rename rejected:', err))
                      }
                      return (
                        <div
                          key={session.id}
                          className={css.itemRow}
                          data-active={isActive ? 'true' : undefined}
                          data-pinned={session.pinned ? 'true' : undefined}
                        >
                          {isRenaming ? (
                            <div className={css.itemEditing}>
                              <span className={css.dot} data-running={session.running ? 'true' : undefined} data-unread={session.unread ? 'true' : undefined} aria-hidden="true" />
                              <input
                                type="text"
                                className={css.renameInput}
                                value={renaming.value}
                                aria-label={t('browser.menu.rename')}
                                data-dshtrading-chat-switcher-rename=""
                                autoFocus
                                onFocus={e => e.target.select()}
                                onChange={e => setRenaming({ sessionId: session.id, value: e.target.value })}
                                onKeyDown={e => {
                                  if (e.nativeEvent.isComposing) return
                                  if (e.key === 'Enter') { e.preventDefault(); commitRename() }
                                  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRenaming(null) }
                                }}
                              />
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                role="menuitem"
                                className={css.item}
                                onClick={() => {
                                  setOpen(false)
                                  if (!isActive) openSession(session.id)
                                }}
                              >
                                <span className={css.dot} data-running={session.running ? 'true' : undefined} data-unread={session.unread ? 'true' : undefined} aria-hidden="true" />
                                <span className={css.itemTitle}>{session.title}</span>
                                {isActive && <span className={css.check} aria-hidden="true">✓</span>}
                              </button>
                              <span className={css.itemActions}>
                                {renameSession !== undefined && (
                                  <button
                                    type="button"
                                    className={css.actionBtn}
                                    title={t('browser.menu.rename')}
                                    aria-label={t('browser.menu.rename')}
                                    data-dshtrading-chat-switcher-rename-btn=""
                                    onClick={e => {
                                      e.stopPropagation()
                                      setRenaming({ sessionId: session.id, value: session.title })
                                    }}
                                  >
                                    <IconRename size={13} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className={css.actionBtn}
                                  data-pinned={session.pinned ? 'true' : undefined}
                                  aria-pressed={session.pinned}
                                  title={t(session.pinned ? 'browser.menu.unpin' : 'browser.menu.pin')}
                                  aria-label={t(session.pinned ? 'browser.menu.unpin' : 'browser.menu.pin')}
                                  onClick={e => {
                                    e.stopPropagation()
                                    togglePin(session.id)
                                  }}
                                >
                                  <IconPin size={13} pressed={session.pinned} />
                                </button>
                                {archiveSession !== undefined && (
                                  <button
                                    type="button"
                                    className={css.actionBtn}
                                    title={t('browser.menu.archive')}
                                    aria-label={t('browser.menu.archive')}
                                    onClick={e => {
                                      e.stopPropagation()
                                      archiveSession(session.id)
                                    }}
                                  >
                                    <IconArchive size={13} />
                                  </button>
                                )}
                              </span>
                            </>
                          )}
                        </div>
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
