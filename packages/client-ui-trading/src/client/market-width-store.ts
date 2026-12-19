/**
 * 自选列表（左侧 MarketDock）宽度持久化 Store。
 *
 * 与 chat-width-store 同款：数值夹紧后写 localStorage，松手/键盘调整才落库；
 * 拖拽过程由 MarketDock 本地状态即时反馈宽度（ResizeObserver 驱动 QuotePane 重排）。
 */
import { createObservable, readJson, writeJson, type WritableObservable } from './store.ts'

const WIDTH_KEY = 'dshtrading.market.width.v1'

/** 自选停靠栏宽度夹紧范围与默认值（px）：下限保证三列（名称/走势/价格）可读，上限给中栏留空间。 */
export const MARKET_WIDTH_MIN = 220
export const MARKET_WIDTH_MAX = 560
export const MARKET_WIDTH_DEFAULT = 272

/** 夹紧到合法宽度（取整）。 */
export function clampMarketWidth(width: number): number {
  return Math.min(MARKET_WIDTH_MAX, Math.max(MARKET_WIDTH_MIN, Math.round(width)))
}

export type MarketWidthStore = WritableObservable<number>

let store: MarketWidthStore | undefined

/** 自选停靠栏宽度 Store（px，持久化 dshtrading.market.width.v1）。 */
export function marketWidthStore(): MarketWidthStore {
  if (store !== undefined) return store
  const base = createObservable<number>(clampMarketWidth(readJson<number>(WIDTH_KEY, MARKET_WIDTH_DEFAULT)))
  store = {
    ...base,
    set(value: number) {
      base.set(clampMarketWidth(value))
      writeJson(WIDTH_KEY, base.getSnapshot())
    },
  }
  return store
}
