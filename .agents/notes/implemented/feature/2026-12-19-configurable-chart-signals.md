# Agent Note: Configurable indicator-backed chart signal rules

Status: implemented

## Problem

The Quote chart’s Signals button always drew one hard-coded EMA(12/26) crossover computed directly in `QuoteStage`. Users could not change the periods, choose another indicator, distinguish multiple rules or suppress an unstable signal on the still-forming bar. The tooltip title “Strategy signal markers” also suggested a configurability that did not exist.

## Decision

Signals become an ordered, persisted list of declarative rules evaluated by a pure client module against the active chart bars and outputs from the existing `@dshtrading/indicators` registry.

### Rule engine (`signal-rules.ts`)

- `SignalRule` fields: id, type, optional custom name (blank = localized default), enabled, numeric/string params, entryColor, exitColor, closedBarsOnly (default true).
- Six built-in rule types:
  - `ma-cross`: EMA or SMA fast/slow periods; fast crossing above slow = entry, below = exit.
  - `macd-cross`: fast/slow/signal periods; DIF crossing DEA, with DIF/DEA values in the reason.
  - `rsi-levels`: period plus entry level (cross above, default 30) and exit level (cross below, default 70).
  - `kdj-cross`: period; K crossing D.
  - `price-ma-cross`: period plus EMA/SMA method; close crossing the average.
  - `supertrend-flip`: period and ATR multiplier; bearish→bullish = entry, bullish→bearish = exit. Available only while the SuperTrend plugin definition is registered.
- The engine never reimplements indicator math: it resolves definitions from the registry, clamps params through `registry.clampParams`, calls `compute`, and maps outputs (MA/EMA, MACD DIF/DEA, RSI, KDJ K/D, SuperTrend UP/DN) to crossover events. Missing definitions emit nothing.
- Persisted values are schema-normalized: unknown rule types are dropped, numeric fields clamped/rounded, select values validated, colours restricted to six-digit hex and duplicate ids disambiguated. A non-array value falls back to the default rule; an explicitly stored empty array remains empty.
- Fresh installation seeds `signal-ema-12-26`: the original EMA(12/26) crossover as the only enabled rule, with the original green entry/red exit colours. All other types are opt-in additions.
- `closedBarsOnly` skips the right-most bar only if `isLastBarForming(bars, now)` says its `[openTime, closeTime]` window contains now. Closed sessions evaluate every bar; the live forming bar can be previewed by unchecking the option. This prevents markers flickering before a bar closes.
- Evaluated events carry time, close price, action, rule id/name/type and entry/exit colour. The tooltip reason is localized and includes the rule plus trigger values, e.g. `EMA9: EMA9 crossed above EMA21 (490.12 vs 488.03)`.

### Persistence (`signal-rules-store.ts`)

- LocalStorage key `dshtrading.signalRules.v1` stores the ordered rule list. Store operations: `add(type)` (duplicates allowed with different parameters), `edit(id, patch)` (deep-merges params then normalizes), `remove(id)`.
- Existing `marker-state.ts` keeps ownership of the global Signals visibility toggle and Events toggle, so existing `showSignals`/knowledge preferences migrate unchanged. Default visibility remains off; turning Signals on with no rule edits still shows EMA(12/26).

### UI (`SignalSettings.tsx`)

- The single Signals button becomes a split control: the label still toggles marker visibility; the adjoining chevron opens a popover (`data-dshtrading-signal-settings`).
- When hidden, the popover shows a hint and a `Show signals` action (the modal backdrop intentionally blocks toolbar clicks while open). Escape, the × button or clicking outside closes it; opening the indicator picker closes it and vice versa.
- Each rule card provides enable checkbox, custom-name input, delete, type-specific number/select fields, closed-bars-only checkbox and native entry/exit colour pickers. An Add row selects any of the six types and appends a default enabled rule.
- Numeric fields are buffered editors: they never autocorrect or clamp what is typed. Valid complete values commit live so chart previews update; invalid drafts stay visible with a red border and an accessible red message below the field (`role="alert"`, wired through `aria-invalid`/`aria-describedby`). Messages distinguish required (`Enter a number`), whole-number fields (`Enter a whole number`), below minimum (`Minimum is 3`) and above maximum (`Maximum is 500`). Invalid drafts never enter the rule store; leaving/refocusing the field keeps the draft and message for correction, and only a valid edit commits the new value.
- All new strings are in zh and en dictionaries under `signal.*`; the toolbar tooltip title becomes “Chart signal rules”. The add button uses only ASCII symbols to satisfy the i18n scanner.

### Chart markers (`TvChart.tsx`, `QuoteStage.tsx`)

- `ChartSignalMarkerInput.color` is optional; omission keeps legacy green/red. Signal arrows use the firing rule’s configured colour/shape while text remains Buy/Sell and tooltip header remains action-coloured.
- QuoteStage’s hard-coded EMA loop and its currency constant are removed. `signalMarkers` now calls `evaluateSignalRules` on `seriesKlines` with the shared registry, market/symbol and `Date.now()` forming check; it recomputes when bars/rules/visibility/registry version change.
- Rules use whichever interval is displayed: daily bars produce daily crosses, Intraday produces one-minute crosses, and the calculated markers are deterministic for the same bars/params. The Signals toggle only controls drawing.

## Verification

- Strict `client-ui-trading` TypeScript check passes; `pnpm build` succeeds; `pnpm i18n:check` passes with 1205 zh keys; `pnpm test:audit` passes with no new test debt; docs links pass.
- New pure test file `test/signal-rules.test.ts`: 13 tests covering default seed, normalization/clamping, EMA and SMA crosses, MACD, RSI entry and exit, KDJ, price-vs-MA, SuperTrend flip, disabled/unregistered plugins, closed-bar exclusion vs provisional preview, forming-bar detection and store add/edit/clamp/remove. A second jsdom file `test/signal-settings-input.test.tsx` adds 2 tests reproducing the Slow-period typing flow and all invalid-draft error states.
- `pnpm exec vitest run packages/client-ui-trading`: 92 files, 798 tests passed.
- Headless Chrome 1440×900 dark, live US MSFT quote, fresh browser state:
  - Signals starts off. Opening the chevron shows one enabled MA rule with EMA 12/26, closed-bars-only checked and green/red colours; hidden hint offers Show signals.
  - Show signals sets `aria-pressed=true`, persists `showSignals=true`, and produces markers (chart-only screenshot hash differs from off). Clean unobstructed screenshot shows the default green Buy/red Sell markers on daily bars.
  - Editing fast→9, slow→21 and name→`Fast EMA` immediately updates marker positions; editing entry colour to `#00aaff` and exit to `#ff00aa` changes marker colours. Both survive reload.
  - Adding MACD crossover yields a second enabled rule with defaults 12/26/9 and blue/orange colours; enabling it changes the chart, disabling the EMA rule leaves only MACD markers. Adding RSI/KDJ/price-MA/SuperTrend produces six cards with their type-specific defaults; RSI period input `1` clamps to `2` in state and storage.
  - Deleting four rules leaves the renamed MA plus MACD; outside click and Escape close the panel. After reload both rules, names, params and colours plus Signals-on state restore. Turning Signals off hides markers while preserving both stored rules. No page errors or failed requests.
- Numeric input follow-up verified with real keyboard typing: typing `2` into Slow period leaves the box showing `2` with a red border/message `Minimum is 3`, does not change stored slow (still 26/20); typing the second digit `0` shows `20`, clears the error and commits 20. A below-minimum draft remains `2` with its error after blur and refocus until corrected. `999` remains displayed as `999` with `Maximum is 500`; that final invalid draft is never committed, though the earlier valid keystroke prefix `99` may already have updated the live preview normally. Correcting to `500` commits it. An empty draft shows `Enter a number` and stays empty until fixed; `20.5` in an integer field shows `Enter a whole number` and is not rounded into storage. Computed error/border colour is the theme red `rgb(230,69,69)`; no page errors.
- Live profile backup `.config-backups/signal-rules-20261219/`; deployed `client-ui-trading/lib/client.js` and `lib/client/locales.js`, no other runtime packages changed.

## Alternatives considered

- **Keep extending the hard-coded function with switch cases inside QuoteStage**: rejected because it mixes rule schema, math, persistence and rendering; a pure module is directly unit-testable and reusable by future panels.
- **Arbitrary JavaScript expressions per rule**: rejected for the first release because of sandbox/security and UI complexity. Declarative typed rules cover the common indicators; the existing custom-indicator/strategy authoring paths remain the place for arbitrary logic.
- **Persist rules inside `marker-state.ts`**: rejected to avoid migrating the existing visibility/knowledge blob; separate key plus the unchanged showSignals flag is backward compatible.
- **Drop the latest bar unconditionally for closed-bars-only**: rejected because after market close the final bar is legitimate and would lose its signal. Forming detection uses the bar’s own time window, with unknown/missing closeTime treated as closed.
- **Draw every rule with the legacy green/red palette**: rejected because multiple simultaneous rules would be indistinguishable; per-rule entry/exit colours solve that while defaults preserve legacy colours for EMA.

## Consequences

- Users can configure standard EMA/SMA crossovers, MACD, RSI levels, KDJ, price-vs-MA and SuperTrend rules with immediate chart feedback and persistence.
- Default behaviour remains familiar (Signals still off until clicked; first enabled rule is EMA12/26), but a forming-bar crossover now waits for the bar to close unless the user explicitly disables closed-bars-only.
- Rules are technical alerts, not complete strategies: no position state, fees, stop-loss, shorting semantics or order placement. Any future automation must consume them through an explicit strategy/risk/approval design.
- Main indicators and signals are independent: signal evaluation computes only what enabled rules need even if those indicator lines are not drawn. Adding a future indicator rule requires one evaluator case, schema fields, preset/default colours and localized labels/reasons.
