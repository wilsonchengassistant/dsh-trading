/**
 * Locale lookup helpers for indicator titles, parameter labels, output legend keys,
 * and indicator marker tooltips. Keeps @dshtrading/indicators definitions immutable
 * while letting the UI switch cleanly between Chinese and English.
 */
import type { MarketLocaleKey } from './contract.ts'
import type { CompactLocale } from './format.ts'

type Translate = (key: MarketLocaleKey, params?: Record<string, unknown>) => string

const translateOr = (key: string, fallback: string, t: Translate): string => {
  const translated = t(key as MarketLocaleKey)
  return translated !== undefined && translated !== '' && translated !== key ? translated : fallback
}

const KNOWN_INDICATOR_TITLES: ReadonlySet<string> = new Set([
  'vol',
  'vol-tier',
  'supertrend',
  'hk-connect-holding',
  'active-buy',
  'cn-etf-rescue',
  'dv-zscore',
])

const KNOWN_PARAM_KEYS: ReadonlySet<string> = new Set([
  'n', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6',
  'k', 'fast', 'slow', 'signal', 'period', 'mult',
  'side', 'triggerMode', 'budget', 'cycle', 'baseUnits', 'startDay', 'continuous',
])

const OUTPUT_KEY_LOCALE: Readonly<Record<string, MarketLocaleKey>> = {
  '上涨量': 'indicator.output.volUp', // i18n-allow: 指标输出键名匹配（源自 @dshtrading/indicators），非 UI 文案
  '下跌量': 'indicator.output.volDown', // i18n-allow: 指标输出键名匹配（源自 @dshtrading/indicators），非 UI 文案
  '净买': 'indicator.output.netActiveBuy', // i18n-allow: 指标输出键名匹配（源自 @dshtrading/indicators），非 UI 文案
  '买占': 'indicator.output.activeBuyShare', // i18n-allow: 指标输出键名匹配（源自 @dshtrading/indicators），非 UI 文案
  'ETF渗透%': 'indicator.output.etfPenetration', // i18n-allow: 指标输出键名匹配（源自 @dshtrading/indicators），非 UI 文案
  '非300渗透%': 'indicator.output.non300Penetration', // i18n-allow: 指标输出键名匹配（源自 @dshtrading/indicators），非 UI 文案
}

const INDICATOR_MARKER_TEXT_EN: Readonly<Record<string, string>> = {
  'T1 试探建仓': 'T1 Probe Entry', // i18n-allow: 上游 dv-zscore 标记文案匹配键（非 UI 文案）
  'T2 标准低吸': 'T2 Standard Buy', // i18n-allow: 上游 dv-zscore 标记文案匹配键（非 UI 文案）
  'T3 深度加码': 'T3 Deep Add', // i18n-allow: 上游 dv-zscore 标记文案匹配键（非 UI 文案）
  'T4 极值抄底': 'T4 Extreme Dip', // i18n-allow: 上游 dv-zscore 标记文案匹配键（非 UI 文案）
  'S1 试探做空': 'S1 Probe Short', // i18n-allow: 上游 dv-zscore 标记文案匹配键（非 UI 文案）
  'S2 标准逢高空': 'S2 Standard Short', // i18n-allow: 上游 dv-zscore 标记文案匹配键（非 UI 文案）
  'S3 深度加空': 'S3 Deep Short', // i18n-allow: 上游 dv-zscore 标记文案匹配键（非 UI 文案）
  'S4 极值沽空': 'S4 Extreme Short', // i18n-allow: 上游 dv-zscore 标记文案匹配键（非 UI 文案）
  '触发日期': 'Trigger date', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '成交 / 均价锚': 'Fill / anchor avg', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '单笔投入': 'Order size', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '累计已投': 'Cumulative invested', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '建仓均价': 'Avg entry cost', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '做空均价': 'Avg short price', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '对比周定投': 'vs weekly DCA', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '对比周定空': 'vs weekly short DCA', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '模型快照': 'Model snapshot', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '情绪状态': 'Regime', // i18n-allow: 上游 dv-zscore 行标签匹配键（非 UI 文案）
  '冰点窄幅震荡': 'Low-vol freeze', // i18n-allow: 上游 dv-zscore 状态值匹配键（非 UI 文案）
  '常态温和震荡': 'Normal range', // i18n-allow: 上游 dv-zscore 状态值匹配键（非 UI 文案）
  '情绪过热剧震': 'Overheated swings', // i18n-allow: 上游 dv-zscore 状态值匹配键（非 UI 文案）
  '极端恐慌减速': 'Panic deceleration', // i18n-allow: 上游 dv-zscore 状态值匹配键（非 UI 文案）
}

function translateMarkerValueEn(value: string): string {
  const exact = INDICATOR_MARKER_TEXT_EN[value]
  if (exact !== undefined) return exact
  return value
    .replace('（已满仓）', ' (Full)') // i18n-allow: 上游 dv-zscore 标记后缀匹配（非 UI 文案）
    .replace('(盘中)', '(intraday)') // i18n-allow: 上游 dv-zscore 标记后缀匹配（非 UI 文案）
    .replace('(恐慌收盘)', '(panic close)') // i18n-allow: 上游 dv-zscore 标记后缀匹配（非 UI 文案）
    .replace('(收盘)', '(close)') // i18n-allow: 上游 dv-zscore 标记后缀匹配（非 UI 文案）
    .replace('(自动)', '(auto)') // i18n-allow: 上游 dv-zscore 标记后缀匹配（非 UI 文案）
    .replace(/(\d+)股/g, '$1 sh') // i18n-allow: 上游 dv-zscore 数量单位匹配（非 UI 文案）
}

export function indicatorTitle(def: { id: string; title: string }, t: Translate): string {
  if (!KNOWN_INDICATOR_TITLES.has(def.id)) return def.title
  return translateOr(`indicator.title.${def.id}`, def.title, t)
}

export function indicatorParamLabel(defId: string, param: { key: string; label: string }, t: Translate): string {
  const scopedKey = `indicator.param.${defId}.${param.key}`
  const scoped = t(scopedKey as MarketLocaleKey)
  if (scoped !== undefined && scoped !== '' && scoped !== scopedKey) return scoped
  if (!KNOWN_PARAM_KEYS.has(param.key)) return param.label
  return translateOr(`indicator.param.${param.key}`, param.label, t)
}

export function indicatorOutputLabel(outputKey: string, t: Translate): string {
  const key = OUTPUT_KEY_LOCALE[outputKey]
  return key !== undefined ? t(key) : outputKey
}

export function localizeIndicatorTooltip<T extends {
  indicatorTitle: string
  title?: string | undefined
  text: string
  rows?: ReadonlyArray<{ readonly label: string; readonly value: string }> | undefined
}>(data: T, locale: CompactLocale): T {
  if (locale !== 'en') return data
  const title = data.title !== undefined ? translateMarkerValueEn(
    data.title.replace(/^(.+?)(（已满仓）)$/, (_, base: string, suffix: string) => `${INDICATOR_MARKER_TEXT_EN[base] ?? base}${suffix}`), // i18n-allow: 上游 dv-zscore 标记后缀匹配（非 UI 文案）
  ) : undefined
  const rows = data.rows?.map(r => ({
    label: INDICATOR_MARKER_TEXT_EN[r.label] ?? r.label,
    value: translateMarkerValueEn(r.value),
  }))
  return {
    ...data,
    ...(title !== undefined ? { title } : {}),
    ...(rows !== undefined ? { rows } : {}),
  }
}
