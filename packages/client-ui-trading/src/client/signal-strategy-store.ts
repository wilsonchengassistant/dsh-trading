/**
 * Persisted chart signal mode & applied strategy configuration
 * (localStorage dshtrading.signalConfig.v1).
 *
 * Rules mode and Strategy mode are mutually exclusive: the Quote chart plots
 * arrows from whichever mode is active. Visibility of the Signals button stays
 * in marker-state.ts; the rule list stays in signal-rules-store.ts.
 */
import { createObservable, readJson, writeJson, type Observable } from './store.ts'

export const SIGNAL_CONFIG_KEY = 'dshtrading.signalConfig.v1'
export const DEFAULT_SIGNAL_STRATEGY_ID = 'sma-baseline'

export type SignalMode = 'rules' | 'strategy'

export interface SignalStrategyConfig {
  readonly mode: SignalMode
  readonly strategyId: string
  readonly paramsMap: Readonly<Record<string, Readonly<Record<string, number>>>>
}

export const DEFAULT_SIGNAL_CONFIG: SignalStrategyConfig = {
  mode: 'rules',
  strategyId: DEFAULT_SIGNAL_STRATEGY_ID,
  paramsMap: {},
}

function normalizeParamsMap(raw: unknown): Record<string, Record<string, number>> {
  if (typeof raw !== 'object' || raw === null) return {}
  const out: Record<string, Record<string, number>> = {}
  for (const [stratId, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!stratId || typeof entry !== 'object' || entry === null) continue
    const clean: Record<string, number> = {}
    for (const [key, value] of Object.entries(entry as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value
    }
    if (Object.keys(clean).length > 0) out[stratId] = clean
  }
  return out
}

export function normalizeSignalConfig(raw: unknown): SignalStrategyConfig {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_SIGNAL_CONFIG
  const obj = raw as Record<string, unknown>
  const mode: SignalMode = obj.mode === 'strategy' ? 'strategy' : 'rules'
  const strategyId = typeof obj.strategyId === 'string' && obj.strategyId.trim().length > 0
    ? obj.strategyId.trim()
    : DEFAULT_SIGNAL_STRATEGY_ID
  return { mode, strategyId, paramsMap: normalizeParamsMap(obj.paramsMap) }
}

export interface SignalConfigStore extends Observable<SignalStrategyConfig> {
  setMode(mode: SignalMode): void
  applyStrategy(strategyId: string, params: Readonly<Record<string, number>>): void
  reload(): void
}

export const SIGNAL_CONFIG_SYNC_EVENT = 'dshtrading:signal-config-sync'

export function createSignalConfigStore(storageKey: string = SIGNAL_CONFIG_KEY): SignalConfigStore {
  const stored: unknown = readJson<unknown>(storageKey, null)
  const base = createObservable<SignalStrategyConfig>(normalizeSignalConfig(stored))
  const commit = (next: SignalStrategyConfig): void => {
    base.set(next)
    writeJson(storageKey, next)
  }
  const api: SignalConfigStore = {
    getSnapshot: base.getSnapshot,
    subscribe: base.subscribe,
    setMode(mode) {
      const cur = base.getSnapshot()
      if (cur.mode === mode) return
      commit({ ...cur, mode })
    },
    applyStrategy(strategyId, params) {
      const cur = base.getSnapshot()
      const cleanParams: Record<string, number> = {}
      for (const [k, v] of Object.entries(params)) {
        if (typeof v === 'number' && Number.isFinite(v)) cleanParams[k] = v
      }
      commit({
        mode: 'strategy',
        strategyId,
        paramsMap: { ...cur.paramsMap, [strategyId]: cleanParams },
      })
    },
    reload() {
      base.set(normalizeSignalConfig(readJson<unknown>(storageKey, null)))
    },
  }
  return api
}

let singleton: SignalConfigStore | undefined
let syncListenerAttached = false

export function signalConfigStore(): SignalConfigStore {
  if (singleton === undefined) singleton = createSignalConfigStore()
  if (!syncListenerAttached && typeof window !== 'undefined') {
    syncListenerAttached = true
    window.addEventListener(SIGNAL_CONFIG_SYNC_EVENT, (event: Event) => {
      const detail = (event as CustomEvent<{ strategyId?: string; params?: Record<string, number> }>).detail
      if (detail && typeof detail.strategyId === 'string' && detail.strategyId) {
        singleton?.applyStrategy(detail.strategyId, detail.params ?? {})
      } else {
        singleton?.reload()
      }
    })
  }
  return singleton
}
