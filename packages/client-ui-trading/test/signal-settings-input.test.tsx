/**
 * Signal rule numeric editors keep an in-progress draft so minimums/clamps do not
 * rewrite partial keystrokes before the user finishes typing.
 *
 * @vitest-environment jsdom
 */
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { MarketLocaleKey } from '../src/client/contract.ts'
import { en } from '../src/client/locales.ts'
import { SignalSettings } from '../src/client/SignalSettings.tsx'
import { createSignalRulesStore, type SignalRulesStore } from '../src/client/signal-rules-store.ts'
import { DEFAULT_SIGNAL_CONFIG } from '../src/client/signal-strategy-store.ts'
import { strategyParadigms } from '@dshtrading/strategies'

afterEach(() => { cleanup() })

const t = (key: MarketLocaleKey, params?: Record<string, unknown>): string => {
  let text: string = en[key] ?? key
  for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value))
  return text
}

function Harness({ store }: { store: SignalRulesStore }): React.JSX.Element {
  const rules = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return (
    <SignalSettings
      t={t}
      mode="rules"
      onModeChange={() => {}}
      rules={rules}
      showSignals
      onToggleSignals={() => {}}
      onAdd={() => {}}
      onEdit={(id, patch) => { store.edit(id, patch) }}
      onRemove={() => {}}
      strategies={strategyParadigms}
      strategyConfig={DEFAULT_SIGNAL_CONFIG}
      strategyEval={null}
      chartInterval="1d"
      barCount={300}
      onApplyStrategy={() => {}}
      onClose={() => {}}
    />
  )
}

function slowInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('[data-signal-rule] [data-signal-param="slow"]')
  expect(input).not.toBeNull()
  return input!
}

describe('SignalSettings buffered number input', () => {
  it('user: can type the two-digit slow period 20 even though the first keystroke is below the minimum', () => {
    // Given the default EMA rule whose slow period is 26 and minimum is 3
    const store = createSignalRulesStore('__signal_input_ui_test_a__')
    const { container, getByRole, queryByRole } = render(<Harness store={store} />)
    const input = slowInput(container)
    // When the user focuses the field and types "2" followed by "0"
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '2' } })
    // Then the partial input stays visible, is not clamped, and explains the minimum in red
    expect(input.value).toBe('2')
    expect(store.getSnapshot()[0]!.params.slow).toBe(26)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(getByRole('alert').textContent).toBe('Minimum is 3')
    expect(getByRole('alert').className).toMatch(/fieldError/)
    // When the second digit completes the valid value
    fireEvent.change(input, { target: { value: '20' } })
    // Then 20 is displayed, the error clears, and it commits live and remains after blur
    expect(input.value).toBe('20')
    expect(store.getSnapshot()[0]!.params.slow).toBe(20)
    expect(queryByRole('alert')).toBeNull()
    expect(input.getAttribute('aria-invalid')).toBeNull()
    fireEvent.blur(input)
    expect(input.value).toBe('20')
    expect(store.getSnapshot()[0]!.params.slow).toBe(20)
  })

  it('user: sees invalid drafts kept in the box with a specific error until corrected, without changing the stored rule', () => {
    // Given a fresh rule store with the default 26 slow period
    const store = createSignalRulesStore('__signal_input_ui_test_b__')
    const { container, getByRole, queryByRole } = render(<Harness store={store} />)
    const input = slowInput(container)
    // When a below-minimum value is typed and the field loses focus
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '2' } })
    expect(input.value).toBe('2')
    fireEvent.blur(input)
    // Then the box keeps 2 with the minimum error, and the persisted rule still has 26
    expect(input.value).toBe('2')
    expect(store.getSnapshot()[0]!.params.slow).toBe(26)
    expect(getByRole('alert').textContent).toBe('Minimum is 3')
    expect(getByRole('alert').getAttribute('id')).toBe(input.getAttribute('aria-describedby'))
    // When the user returns to correct it to 20
    fireEvent.focus(input)
    expect(input.value).toBe('2')
    fireEvent.change(input, { target: { value: '20' } })
    // Then the error clears and the accepted value is stored
    expect(input.value).toBe('20')
    expect(store.getSnapshot()[0]!.params.slow).toBe(20)
    expect(queryByRole('alert')).toBeNull()
    fireEvent.blur(input)
    // When an above-maximum draft is typed
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '999' } })
    // Then it stays 999 with the maximum error and never overwrites the stored 20
    expect(input.value).toBe('999')
    expect(store.getSnapshot()[0]!.params.slow).toBe(20)
    expect(getByRole('alert').textContent).toBe('Maximum is 500')
    fireEvent.blur(input)
    expect(input.value).toBe('999')
    expect(store.getSnapshot()[0]!.params.slow).toBe(20)
    // When the field is cleared
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '' } })
    expect(input.value).toBe('')
    expect(getByRole('alert').textContent).toBe('Enter a number')
    expect(store.getSnapshot()[0]!.params.slow).toBe(20)
    fireEvent.blur(input)
    // Then the empty draft and required error remain; the stored rule is untouched
    expect(input.value).toBe('')
    expect(store.getSnapshot()[0]!.params.slow).toBe(20)
    expect(getByRole('alert').textContent).toBe('Enter a number')
    // When a decimal is entered into an integer field
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '20.5' } })
    // Then it stays visible with a whole-number error and is not rounded into storage
    expect(input.value).toBe('20.5')
    expect(store.getSnapshot()[0]!.params.slow).toBe(20)
    expect(getByRole('alert').textContent).toBe('Enter a whole number')
    // When corrected to a valid whole number the error clears and the value commits
    fireEvent.change(input, { target: { value: '21' } })
    expect(queryByRole('alert')).toBeNull()
    expect(store.getSnapshot()[0]!.params.slow).toBe(21)
    fireEvent.blur(input)
    expect(input.value).toBe('21')
  })
})
