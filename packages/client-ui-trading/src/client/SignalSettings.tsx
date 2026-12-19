/**
 * Chart signal-rule configuration popover opened from the Quote toolbar's Signals chevron.
 */
import { useState } from 'react'
import type { MarketLocaleKey } from './contract.ts'
import {
  SIGNAL_RULE_FIELDS, SIGNAL_RULE_TYPES, signalRuleLabel, signalRuleTypeLabel,
  type SignalParamValue, type SignalRule, type SignalRuleType,
} from './signal-rules.ts'
import type { SignalRulePatch } from './signal-rules-store.ts'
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
                        <input
                          type="number"
                          className={css.number}
                          value={typeof current === 'number' ? current : ''}
                          data-signal-param={field.key}
                          min={field.min}
                          max={field.max}
                          step={field.step}
                          onChange={e => {
                            const parsed = Number(e.target.value)
                            if (e.target.value !== '' && Number.isFinite(parsed)) onEdit(rule.id, { params: { [field.key]: parsed as SignalParamValue } })
                          }}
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
