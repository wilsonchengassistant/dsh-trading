/**
 * 双侧栏折叠状态持久化 Store（富途式双栏折叠规范）：
 *
 * - 左侧栏（自选 MarketDock）：marketFoldStore ↔ dshtrading.market.folded.v1（默认展开）
 * - 右侧栏（会话 SessionRail）：foldStore ↔ dshtrading.chat.folded.v1（默认折叠）
 * - 左右各自独立持久化，各自支持 toggle()/set()/update()，可观察变化。
 */
import { createObservable, readJson, writeJson, type WritableObservable } from './store.ts'

export const RIGHT_FOLD_KEY = 'dshtrading.chat.folded.v1'
export const LEFT_FOLD_KEY = 'dshtrading.market.folded.v1'

export type FoldStore = WritableObservable<boolean> & { toggle(): void }

/** 创建独立的侧栏折叠持久化 Store（缺键或非布尔值时回落 defaultFolded）。 */
export function createFoldStore(storageKey: string, defaultFolded: boolean): FoldStore {
  const saved = readJson<unknown>(storageKey, defaultFolded)
  const initial = typeof saved === 'boolean' ? saved : defaultFolded
  const base = createObservable<boolean>(initial)
  const write = (next: boolean): void => {
    base.set(next)
    writeJson(storageKey, next)
  }
  return {
    getSnapshot: base.getSnapshot,
    subscribe: base.subscribe,
    set: write,
    update(mutator) {
      write(mutator(base.getSnapshot()))
    },
    toggle() {
      write(!base.getSnapshot())
    },
  }
}

let rightStore: FoldStore | undefined
let leftStore: FoldStore | undefined

/** 手机竖屏等窄视口（宿主在 <768px 启用抽屉布局）的默认布局与桌面相反。 */
function isPhoneLayout(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 768
}

/** 会话列（右侧栏）折叠 Store（桌面默认折叠留出行情；窄屏手机默认展开，保证进入即可对话）。 */
export function foldStore(): FoldStore {
  if (rightStore !== undefined) return rightStore
  rightStore = createFoldStore(RIGHT_FOLD_KEY, !isPhoneLayout())
  return rightStore
}

/** 自选侧栏（左侧栏）折叠 Store（桌面默认展开；窄屏手机默认折叠为 44px 轨道，避免遮住对话）。 */
export function marketFoldStore(): FoldStore {
  if (leftStore !== undefined) return leftStore
  leftStore = createFoldStore(LEFT_FOLD_KEY, isPhoneLayout())
  return leftStore
}
