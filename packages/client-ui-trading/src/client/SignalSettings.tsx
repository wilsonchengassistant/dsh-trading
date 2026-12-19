/**
 * Chart signal-rule configuration popover opened from the Quote toolbar's Signals chevron.
 */
import { useEffect, useRef, useState } from 'react'
import type { MarketLocaleKey } from './contract.ts'
import {
  SIGNAL_RULE_FIELDS, SIGNAL_RULE_TYPES, signalRuleLabel, signalRuleTypeLabel,
  type SignalParamValue, type SignalRule, type SignalRuleType,
} from './signal-rules.ts'
import type { SignalRulePatch } from './signal-rules-store.ts'
import { cx } from './ui-kit.tsx'
import css from './signal-settings.module.css'

export interface SignalSettingsProps {
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string
  rules: readonly SignalRule[]
  showSignals: boolean
  onToggleSignals(): void
  onAdd(type: SignalRuleType): void
  onEdit(id: string, patch: SignalRulePatch): void
  onRemove(id: string): void
  onClose(): void
}

/**
 * Buffered numeric editor for rule parameters.
 *
 * The input never rewrites what the user typed. Valid complete numbers commit
 * live; an invalid draft (below minimum, above maximum, non-integer for an
 * integer field, empty) stays visible with a red message under the box until
 * corrected. Invalid drafts never reach the persisted rule; leaving the field
 * or closing the panel discards only the uncommitted draft, not the last valid
 * value in the store.
 */
function SignalNumberField({ value, min, max, step, integer, paramKey, inputId, t, onCommit }: {
  value: number
  min?: number | undefined
  max?: number | undefined
  step?: number | undefined
  integer?: boolean | undefined
  paramKey: string
  inputId: string
  t: (key: MarketLocaleKey, params?: Record<string, unknown>) => string
  onCommit(value: number): void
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
          // Only valid values reach the rule store, so previews update live.
          onCommit(candidate)
        }}
        onBlur={() => {
          focusedRef.current = false
          // Canonical formatting for an accepted value only; invalid drafts stay untouched.
          if (parsed !== null) setDraft(String(parsed))
        }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
      {errorText !== undefined && <span id={errorId} className={css.fieldError} role="alert">{errorText}</span>}
    </>
  )
}

export function SignalSettings({ t, rules, showSignals, onToggleSignals, onAdd, onEdit, onRemove, onClose }: SignalSettingsProps): React.JSX.Element {
  const [newType, setNewType] = useState<SignalRuleType>('macd-cross')

  return (
    <>
      <div className={css.backdrop} onClick={onClose} aria-hidden="true" />
      <div className={css.panel} role="dialog" aria-label={t('signal.panelTitle')} data-dshtrading-signal-settings="">
        <div className={css.head}>
          <strong className={css.title}>{t('signal.panelTitle')}</strong>
          <span className={css.spacer} />
          <button type="button" className={css.close} aria-label={t('signal.configure')} title={t('signal.configure')} onClick={onClose}>×</button>
        </div>
        {!showSignals && (
          <div className={css.hiddenHint}>
            <span>{t('signal.hiddenHint')}</span>
            <button type="button" className={css.smallPrimary} onClick={onToggleSignals}>{t('signal.show')}</button>
          </div>
        )}
        <div className={css.list}>
          {rules.length === 0 && <div className={css.empty}>{t('signal.noRules')}</div>}
          {rules.map(rule => {
            const fallbackName = signalRuleLabel({ ...rule, name: '' }, t)
            return (
              <section key={rule.id} className={css.rule} data-signal-rule={rule.id} data-rule-type={rule.type} data-rule-enabled={rule.enabled ? 'true' : 'false'}>
                <div className={css.ruleHead}>
                  <input
                    type="checkbox"
                    className={css.check}
                    checked={rule.enabled}
                    data-signal-enabled=""
                    aria-label={t('signal.enableRule')}
                    title={t('signal.enableRule')}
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
      </div>
    </>
  )
}
