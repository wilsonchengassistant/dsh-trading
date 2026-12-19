/**
 * Persisted chart signal-rule settings (localStorage dshtrading.signalRules.v1).
 * Visibility of the Signals toggle stays in marker-state.ts; this store owns only
 * the ordered rule list. Missing storage seeds the original EMA(12/26) preset.
 */
import { createObservable, readJson, writeJson, type Observable } from './store.ts'
import {
  createSignalRule, normalizeSignalRule, normalizeSignalRules,
  type SignalParamValue, type SignalRule, type SignalRuleType,
} from './signal-rules.ts'

export const SIGNAL_RULES_KEY = 'dshtrading.signalRules.v1'

export type SignalRulePatch = Partial<Pick<SignalRule, 'name' | 'enabled' | 'entryColor' | 'exitColor' | 'closedBarsOnly'>> & {
  params?: Record<string, SignalParamValue>
}

export interface SignalRulesStore extends Observable<SignalRule[]> {
  add(type: SignalRuleType): SignalRule
  edit(id: string, patch: SignalRulePatch): void
  remove(id: string): void
}

export function createSignalRulesStore(storageKey: string = SIGNAL_RULES_KEY): SignalRulesStore {
  const stored: unknown = readJson<unknown>(storageKey, null)
  const base = createObservable<SignalRule[]>(normalizeSignalRules(stored))
  let seq = 0
  const commit = (next: SignalRule[]): void => {
    base.set(next)
    writeJson(storageKey, next)
  }
  return {
    getSnapshot: base.getSnapshot,
    subscribe: base.subscribe,
    add(type) {
      seq += 1
      const id = `signal-${type}-${Date.now().toString(36)}-${seq}`
      const rule = createSignalRule(type, id)
      commit([...base.getSnapshot(), rule])
      return rule
    },
    edit(id, patch) {
      commit(base.getSnapshot().map(rule => {
        if (rule.id !== id) return rule
        const merged = normalizeSignalRule({
          ...rule,
          ...patch,
          id: rule.id,
          type: rule.type,
          params: { ...rule.params, ...(patch.params ?? {}) },
        })
        return merged ?? rule
      }))
    },
    remove(id) { commit(base.getSnapshot().filter(rule => rule.id !== id)) },
  }
}

let singleton: SignalRulesStore | undefined

export function signalRulesStore(): SignalRulesStore {
  singleton ??= createSignalRulesStore()
  return singleton
}
