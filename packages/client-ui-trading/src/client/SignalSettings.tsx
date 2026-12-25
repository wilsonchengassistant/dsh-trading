/**
 * Chart signal configuration popover opened from the Quote toolbar's Signals chevron.
 * Supports two mutually exclusive calculation modes:
 *   - Rules: live indicator-based entry/exit rules (existing editor).
 *   - Strategy: select a built-in or custom strategy, edit buffered draft params,
 *     and click Apply to plot its simulated arrows (hover-only details) on the chart.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { StrategyDefinition } from '@dshtrading/strategies'
import type { MarketLocaleKey } from './contract.ts'
import {
  SIGNAL_RULE_FIELDS, SIGNAL_RULE_TYPES, signalRuleLabel, signalRuleTypeLabel,
  type SignalParamValue, type SignalRule, type SignalRuleType,
} from './signal-rules.ts'
import type { SignalRulePatch } from './signal-rules-store.ts'
import type { SignalMode, SignalStrategyConfig } from './signal-strategy-store.ts'
import {
  buildStrategyDisplayName, buildStrategyParamLabel, buildStrategySummary, resolveStrategyParams, strategyWarmupBars,
  type StrategySignalEvaluation,
} from './signal-strategy-eval.ts'
import { cx } from './ui-kit.tsx'
import css from './signal-settings.module.css'

export interface SignalSettingsProps {
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string
  mode: SignalMode
  onModeChange(mode: SignalMode): void
  rules: readonly SignalRule[]
  showSignals: boolean
  onToggleSignals(): void
  onAdd(type: SignalRuleType): void
  onEdit(id: string, patch: SignalRulePatch): void
  onRemove(id: string): void
  strategies: readonly StrategyDefinition[]
  strategyConfig: SignalStrategyConfig
  strategyEval: StrategySignalEvaluation | null
  chartInterval: string
  barCount: number
  onApplyStrategy(strategyId: string, params: Record<string, number>): void
  onOpenInStrategies?(strategy: StrategyDefinition, params: Record<string, number>): void
  onClose(): void
}

/**
 * Buffered numeric editor for rule and strategy parameters.
 *
 * The input never rewrites what the user typed. Valid complete numbers commit
 * live; an invalid draft (below minimum, above maximum, non-integer for an
 * integer field, empty) stays visible with a red message under the box until
 * corrected. Invalid drafts never reach the persisted rule or draft state;
 * leaving the field or closing the panel discards only the uncommitted draft.
 */
function SignalNumberField({ value, min, max, step, integer, paramKey, inputId, t, onCommit, onValidityChange }: {
  value: number
  min?: number | undefined
  max?: number | undefined
  step?: number | undefined
  integer?: boolean | undefined
  paramKey: string
  inputId: string
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string
  onCommit(value: number): void
  onValidityChange?(key: string, valid: boolean): void
}): React.JSX.Element {
  const [draft, setDraft] = useState(() => String(value))
  const focusedRef = useRef(false)

  useEffect(() => {
    if (!focusedRef.current) setDraft(String(value))
  }, [value])

  let parsed: number | null = null
  let validationKey: 'signal.error.required' | 'signal.error.integer' | 'signal.error.min' | 'signal.error.max' | null = null
  if (draft.trim() === '') validationKey = 'signal.error.required'
  else {
    const candidate = Number(draft)
    if (!Number.isFinite(candidate)) validationKey = 'signal.error.required'
    else if (integer === true && !Number.isInteger(candidate)) validationKey = 'signal.error.integer'
    else if (min !== undefined && candidate < min) validationKey = 'signal.error.min'
    else if (max !== undefined && candidate > max) validationKey = 'signal.error.max'
    else parsed = candidate
  }
  const isValid = validationKey === null
  useEffect(() => {
    onValidityChange?.(paramKey, isValid)
  }, [onValidityChange, paramKey, isValid])

  const errorId = `${inputId}-error`
  const errorText = validationKey === null ? undefined
    : t(validationKey, { min: min ?? '', max: max ?? '' })

  return (
    <>
      <input
        id={inputId}
        type="number"
        className={cx(css.number, errorText !== undefined && css.numberInvalid)}
        value={draft}
        data-signal-param={paramKey}
        min={min}
        max={max}
        step={step}
        aria-invalid={errorText !== undefined ? true : undefined}
        aria-describedby={errorText !== undefined ? errorId : undefined}
        onFocus={() => { focusedRef.current = true }}
        onChange={e => {
          const raw = e.target.value
          setDraft(raw)
          if (raw.trim() === '') return
          const candidate = Number(raw)
          if (!Number.isFinite(candidate)) return
          if (integer === true && !Number.isInteger(candidate)) return
          if (candidate < (min ?? Number.NEGATIVE_INFINITY) || candidate > (max ?? Number.POSITIVE_INFINITY)) return
          onCommit(candidate)
        }}
        onBlur={() => {
          focusedRef.current = false
          if (parsed !== null) setDraft(String(parsed))
        }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
      {errorText !== undefined && <span id={errorId} className={css.fieldError} role="alert">{errorText}</span>}
    </>
  )
}

function paramsEqual(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    if (a[k] !== b[k]) return false
  }
  return true
}

const fmtPct = (v: number, signed = false): string => (
  Number.isFinite(v) ? `${signed && v > 0 ? '+' : ''}${v.toFixed(1)}%` : '--'
)

export function SignalSettings({
  t, mode, onModeChange, rules, showSignals, onToggleSignals, onAdd, onEdit, onRemove,
  strategies, strategyConfig, strategyEval, chartInterval, barCount, onApplyStrategy, onOpenInStrategies, onClose,
}: SignalSettingsProps): React.JSX.Element {
  const [newType, setNewType] = useState<SignalRuleType>('macd-cross')

  const initialStratId = strategies.some(s => s.id === strategyConfig.strategyId)
    ? strategyConfig.strategyId
    : (strategies[0]?.id ?? '')
  const [draftStratId, setDraftStratId] = useState<string>(initialStratId)
  const draftStrategy = useMemo(
    () => strategies.find(s => s.id === draftStratId) ?? strategies[0] ?? null,
    [strategies, draftStratId],
  )
  const [draftParams, setDraftParams] = useState<Record<string, number>>(() => (
    draftStrategy ? resolveStrategyParams(draftStrategy, strategyConfig.paramsMap[draftStrategy.id]) : {}
  ))
  const [invalidKeys, setInvalidKeys] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (strategies.length === 0) return
    if (!strategies.some(s => s.id === draftStratId)) {
      const next = strategies.find(s => s.id === strategyConfig.strategyId) ?? strategies[0]!
      setDraftStratId(next.id)
      setDraftParams(resolveStrategyParams(next, strategyConfig.paramsMap[next.id]))
      setInvalidKeys({})
    }
  }, [strategies, draftStratId, strategyConfig.strategyId, strategyConfig.paramsMap])

  const handleValidityChange = useMemo(() => (key: string, valid: boolean) => {
    setInvalidKeys(prev => {
      if ((prev[key] ?? false) === !valid) return prev
      const next = { ...prev }
      if (valid) delete next[key]
      else next[key] = true
      return next
    })
  }, [])

  const appliedForSelected = useMemo(
    () => (draftStrategy ? resolveStrategyParams(draftStrategy, strategyConfig.paramsMap[draftStrategy.id]) : {}),
    [draftStrategy, strategyConfig.paramsMap],
  )
  const hasInvalidDraft = Object.keys(invalidKeys).length > 0
  const isDirty = draftStrategy !== null && (
    strategyConfig.mode !== 'strategy'
    || strategyConfig.strategyId !== draftStrategy.id
    || !paramsEqual(draftParams, appliedForSelected)
  )
  const warmupNeed = draftStrategy ? strategyWarmupBars(draftStrategy, draftParams) : 0
  const showBarUnitNote = chartInterval !== '1d'
  const showWarmupWarn = draftStrategy !== null && barCount > 0 && warmupNeed > 0 && barCount < warmupNeed
  const showAppliedMetrics = strategyEval !== null && strategyEval.error === undefined
    && strategyConfig.mode === 'strategy'
    && draftStrategy !== null
    && strategyConfig.strategyId === draftStrategy.id

  return (
    <>
      <div className={css.backdrop} onClick={onClose} aria-hidden="true" />
      <div
        className={css.panel}
        role="dialog"
        aria-modal="false"
        aria-label={t(mode === 'strategy' ? 'signal.panelTitleStrategy' : 'signal.panelTitle')}
        data-dshtrading-signal-settings=""
      >
        <div className={css.head}>
          <span className={css.title}>{t(mode === 'strategy' ? 'signal.panelTitleStrategy' : 'signal.panelTitle')}</span>
          <span className={css.spacer} />
          <button type="button" className={css.close} aria-label={t('indicator.close')} title={t('indicator.close')} onClick={onClose}>×</button>
        </div>

        <div className={css.modeTabs} role="tablist" aria-label={t('signal.configure')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'rules'}
            data-active={mode === 'rules' ? 'true' : undefined}
            data-dshtrading-signal-mode="rules"
            className={css.modeTab}
            onClick={() => onModeChange('rules')}
          >
            {t('signal.mode.rules')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'strategy'}
            data-active={mode === 'strategy' ? 'true' : undefined}
            data-dshtrading-signal-mode="strategy"
            className={css.modeTab}
            onClick={() => onModeChange('strategy')}
          >
            {t('signal.mode.strategy')}
          </button>
        </div>

        {!showSignals && (
          <div className={css.hiddenHint} role="status">
            <span>{t('signal.hiddenHint')}</span>
            <button type="button" className={css.smallPrimary} onClick={onToggleSignals}>{t('signal.show')}</button>
          </div>
        )}

        {mode === 'rules' ? (
          <>
            <div className={css.list}>
              {rules.length === 0 ? (
                <div className={css.empty}>{t('signal.noRules')}</div>
              ) : rules.map(rule => {
                const fallbackName = signalRuleTypeLabel(rule.type, t)
                const displayName = signalRuleLabel(rule, t)
                return (
                  <section key={rule.id} className={css.rule} data-signal-rule={rule.id} data-rule-type={rule.type} data-rule-enabled={rule.enabled ? 'true' : 'false'}>
                    <div className={css.ruleHead}>
                      <input
                        type="checkbox"
                        className={css.check}
                        checked={rule.enabled}
                        data-signal-enabled=""
                        aria-label={`${t('signal.enableRule')} ${displayName}`}
                        onChange={e => { onEdit(rule.id, { enabled: e.target.checked }) }}
                      />
                      <input
                        type="text"
                        className={css.nameInput}
                        value={rule.name}
                        data-signal-name=""
                        maxLength={40}
                        placeholder={fallbackName}
                        aria-label={t('signal.ruleName')}
                        title={t('signal.ruleNamePlaceholder')}
                        onChange={e => { onEdit(rule.id, { name: e.target.value }) }}
                      />
                      <button type="button" className={css.remove} aria-label={t('signal.remove')} title={t('signal.remove')} onClick={() => { onRemove(rule.id) }}>×</button>
                    </div>
                    <div className={css.ruleType}>{fallbackName}</div>
                    <div className={css.params}>
                      {SIGNAL_RULE_FIELDS[rule.type].map(field => {
                        const current = rule.params[field.key]
                        if (field.kind === 'select') {
                          return (
                            <label key={field.key} className={css.field}>
                              <span>{t(field.labelKey)}</span>
                              <select
                                className={css.select}
                                value={typeof current === 'string' ? current : ''}
                                data-signal-param={field.key}
                                onChange={e => { onEdit(rule.id, { params: { [field.key]: e.target.value } }) }}
                              >
                                {(field.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                              </select>
                            </label>
                          )
                        }
                        return (
                          <label key={field.key} className={css.field}>
                            <span>{t(field.labelKey)}</span>
                            <SignalNumberField
                              value={typeof current === 'number' && Number.isFinite(current) ? current : 0}
                              paramKey={field.key}
                              inputId={`signal-${rule.id}-${field.key}`}
                              t={t}
                              min={field.min}
                              max={field.max}
                              step={field.step}
                              integer={field.integer}
                              onCommit={value => { onEdit(rule.id, { params: { [field.key]: value as SignalParamValue } }) }}
                            />
                          </label>
                        )
                      })}
                    </div>
                    <div className={css.options}>
                      <label className={css.closedOnly} title={t('signal.closedBarsOnly')}>
                        <input type="checkbox" className={css.check} checked={rule.closedBarsOnly} data-signal-closed="" onChange={e => { onEdit(rule.id, { closedBarsOnly: e.target.checked }) }} />
                        <span>{t('signal.closedBarsOnly')}</span>
                      </label>
                      <span className={css.colors}>
                        <label className={css.colorLabel} title={t('signal.entryColor')}>
                          <input type="color" className={css.color} value={rule.entryColor} data-signal-color="entry" aria-label={t('signal.entryColor')} onChange={e => { onEdit(rule.id, { entryColor: e.target.value }) }} />
                          <span>{t('signal.entryColor')}</span>
                        </label>
                        <label className={css.colorLabel} title={t('signal.exitColor')}>
                          <input type="color" className={css.color} value={rule.exitColor} data-signal-color="exit" aria-label={t('signal.exitColor')} onChange={e => { onEdit(rule.id, { exitColor: e.target.value }) }} />
                          <span>{t('signal.exitColor')}</span>
                        </label>
                      </span>
                    </div>
                  </section>
                )
              })}
            </div>
            <div className={css.addRow}>
              <select className={css.addSelect} data-dshtrading-signal-add-type="" aria-label={t('signal.addPlaceholder')} value={newType} onChange={e => { setNewType(e.target.value as SignalRuleType) }}>
                {SIGNAL_RULE_TYPES.map(type => <option key={type} value={type}>{signalRuleTypeLabel(type, t)}</option>)}
              </select>
              <button type="button" className={css.addBtn} data-dshtrading-signal-add="" onClick={() => { onAdd(newType) }}>+ {t('signal.add')}</button>
            </div>
            <div className={css.hint}>{t('signal.panelHint')}</div>
          </>
        ) : draftStrategy === null ? (
          <div className={css.empty}>{t('signal.strategy.none')}</div>
        ) : (
          <>
            <section className={css.strategyCard} data-dshtrading-signal-strategy-card="">
              <label className={css.field}>
                <span>{t('signal.strategy.select')}</span>
                <select
                  className={css.strategySelect}
                  data-dshtrading-signal-strategy-select=""
                  aria-label={t('signal.strategy.select')}
                  value={draftStrategy.id}
                  onChange={e => {
                    const next = strategies.find(s => s.id === e.target.value)
                    if (!next) return
                    setDraftStratId(next.id)
                    setDraftParams(resolveStrategyParams(next, strategyConfig.paramsMap[next.id]))
                    setInvalidKeys({})
                  }}
                >
                  {strategies.map(s => (
                    <option key={s.id} value={s.id}>{buildStrategyDisplayName(s, t)}</option>
                  ))}
                </select>
              </label>

              {draftStrategy.summary && (
                <div className={css.strategySummary}>{buildStrategySummary(draftStrategy, t)}</div>
              )}

              {draftStrategy.params.length > 0 && (
                <div className={css.params}>
                  {draftStrategy.params.map(spec => {
                    const isInt = Number.isInteger(spec.step) && spec.step >= 1
                    return (
                      <label key={`${draftStrategy.id}-${spec.key}`} className={css.field}>
                        <span>{buildStrategyParamLabel(draftStrategy, spec.key, spec.label, t)}</span>
                        <SignalNumberField
                          value={draftParams[spec.key] ?? spec.default}
                          paramKey={spec.key}
                          inputId={`signal-strat-${draftStrategy.id}-${spec.key}`}
                          t={t}
                          min={spec.min}
                          max={spec.max}
                          step={spec.step}
                          integer={isInt}
                          onCommit={val => {
                            setDraftParams(prev => ({ ...prev, [spec.key]: val }))
                          }}
                          onValidityChange={handleValidityChange}
                        />
                      </label>
                    )
                  })}
                </div>
              )}

              <div className={css.strategyActions}>
                <button
                  type="button"
                  className={css.applyBtn}
                  data-dshtrading-signal-strategy-apply=""
                  disabled={hasInvalidDraft}
                  onClick={() => {
                    onApplyStrategy(draftStrategy.id, draftParams)
                    if (!showSignals) onToggleSignals()
                  }}
                >
                  {t('signal.strategy.apply')}
                </button>
                <button
                  type="button"
                  className={css.resetBtn}
                  data-dshtrading-signal-strategy-reset=""
                  onClick={() => {
                    setDraftParams(resolveStrategyParams(draftStrategy, undefined))
                    setInvalidKeys({})
                  }}
                >
                  {t('signal.strategy.reset')}
                </button>
                {isDirty && <span className={css.dirtyNote}>{t('signal.strategy.unsaved')}</span>}
              </div>
            </section>

            {showBarUnitNote && (
              <div className={css.warnNote}>{t('signal.strategy.barUnitNote', { interval: chartInterval })}</div>
            )}
            {showWarmupWarn && (
              <div className={css.warnNote}>{t('signal.strategy.warmupWarn', { bars: barCount, need: warmupNeed })}</div>
            )}
            {strategyEval?.error !== undefined && (
              <div className={css.warnNote} role="alert">{t('signal.strategy.evalError', { error: strategyEval.error })}</div>
            )}

            {showAppliedMetrics && (
              <div className={css.metricsStrip} data-dshtrading-signal-strategy-metrics="">
                <div className={css.metricCell}>
                  <span className={css.metricLabel}>{t('signal.strategy.metric.return')}</span>
                  <span className={cx(css.metricValue, strategyEval.metrics.totalReturn >= 0 ? css.metricUp : css.metricDown)}>
                    {fmtPct(strategyEval.metrics.totalReturn, true)}
                  </span>
                </div>
                <div className={css.metricCell}>
                  <span className={css.metricLabel}>{t('signal.strategy.metric.maxDd')}</span>
                  <span className={cx(css.metricValue, css.metricDown)}>{fmtPct(strategyEval.metrics.maxDrawdown)}</span>
                </div>
                <div className={css.metricCell}>
                  <span className={css.metricLabel}>{t('signal.strategy.metric.trades')}</span>
                  <span className={css.metricValue}>
                    {strategyEval.tradeCount}{strategyEval.hasOpenEntry ? ' (+1)' : ''}
                  </span>
                </div>
                <div className={css.metricCell}>
                  <span className={css.metricLabel}>{t('signal.strategy.metric.exposure')}</span>
                  <span className={css.metricValue}>{fmtPct(strategyEval.metrics.exposure)}</span>
                </div>
                <div className={css.metricCell}>
                  <span className={css.metricLabel}>{t('signal.strategy.metric.sharpe')}</span>
                  <span className={css.metricValue}>{Number.isFinite(strategyEval.metrics.sharpe) ? strategyEval.metrics.sharpe.toFixed(2) : '--'}</span>
                </div>
                <div className={css.metricCell}>
                  <span className={css.metricLabel}>{t('signal.strategy.metric.winRate')}</span>
                  <span className={css.metricValue}>{fmtPct(strategyEval.metrics.winRate)}</span>
                </div>
              </div>
            )}

            <div className={css.hintRow}>
              <div className={css.hint}>{t('signal.strategy.hint')}</div>
              {onOpenInStrategies !== undefined && (
                <button
                  type="button"
                  className={css.openStrategiesBtn}
                  data-dshtrading-signal-open-strategies=""
                  disabled={hasInvalidDraft}
                  onClick={() => {
                    onOpenInStrategies(draftStrategy, draftParams)
                    onClose()
                  }}
                >
                  {t('signal.strategy.openInStrategies')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </>
  )
}
