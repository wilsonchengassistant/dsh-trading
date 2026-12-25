/**
 * 指标输出着色的单一实现（2026-10-14 提取自 TvChart）：输出的可选「主题双色」
 * themeColor 是 packages/indicators 侧扩展的字段，这里以本地结构类型承载入参——
 * 本包 typecheck 与对方的落地时序解耦，且存量输出（只有 color）行为逐字不变。
 *
 * 取色语义：themeColor 存在时按当前宿主主题取 light/dark，否则回落 color。
 * 例外：histogramBySign 的逐根柱色是符号色（红涨绿跌），与主题无关，优先级最高。
 */

import { getColorPalette, type ColorMode } from './color-mode.ts'

/** 消费侧的结构化着色入参（IndicatorOutput 的着色子集）。 */
export type ThemedOutputColor = {
  /** 输出键名（可选：用于将预置成交量的 上涨量/下跌量 映射到当前涨跌配色）。 */
  key?: string
  /** 单色回退值（存量指标与自定义指标只有它）。 */
  color: string
  /** 主题双色；缺省 = 不随主题变化。 */
  themeColor?: { light: string; dark: string }
}

const VOLUME_UP_KEY = '上涨量' // i18n-allow: 指标输出键名匹配（源自 @dshtrading/indicators），非 UI 文案
const VOLUME_DOWN_KEY = '下跌量' // i18n-allow: 指标输出键名匹配（源自 @dshtrading/indicators），非 UI 文案

/** 按当前主题与涨跌配色解析输出色：成交量方向柱跟随 colorMode，有 themeColor 取对应主题色，否则回落 color。 */
export function resolveOutputColor(output: ThemedOutputColor, dark: boolean, colorMode: ColorMode = 'red-up'): string {
  if (output.key === VOLUME_UP_KEY) return getColorPalette(colorMode).upAlpha(0.55)
  if (output.key === VOLUME_DOWN_KEY) return getColorPalette(colorMode).downAlpha(0.55)
  if (output.themeColor === undefined) return output.color
  return dark ? output.themeColor.dark : output.themeColor.light
}

/**
 * 单根柱色：histogramBySign === true 时按符号着色并跟随 colorMode（themeColor 不参与），
 * 否则按主题与涨跌配色解析输出色。
 */
export function resolveHistogramBarColor(
  output: ThemedOutputColor & { histogramBySign?: boolean },
  value: number,
  dark: boolean,
  colorMode: ColorMode = 'red-up',
): string {
  if (output.histogramBySign === true) {
    const palette = getColorPalette(colorMode)
    return value >= 0 ? palette.upAlpha(0.75) : palette.downAlpha(0.75)
  }
  return resolveOutputColor(output, dark, colorMode)
}
