# Agent Note: Resizable watchlist dock, quote return on stock selection, enabled-only symbol type

Status: implemented

## Problem

Three daily-driver friction points remained in the trading UI:

1. The left watchlist dock was fixed at 272px; long instrument names and wide watchlists could not be widened, and narrow-screen users could not reclaim centre space.
2. Clicking a watchlist stock updated the shared selection but left the middle stage on Strategies, Knowledge or Multi-Chart. The user had to click the Quote tab manually after every stock pick.
3. The symbol-type button above the add/search box cycled a hard-coded six-market list beginning with crypto, so Crypto still appeared after its connector was disabled. Prefetch and online suggestions also scanned markets that were not installed.

## Decision

### Persistent watchlist width

- `market-width-store.ts` mirrors the existing chat width store: localStorage key `dshtrading.market.width.v1`, clamp 220–560px, default 272px, rounded integer.
- `MarketDock` owns the live width as React state (ref updated synchronously for pointer events). The expanded dock renders an accessible `role="separator"` strip on its right edge inside the dock's overflow boundary.
- Pointer down captures the pointer and marks `body[data-dshtrading-market-resizing='on']`; movement adjusts state, release/cancel persists through the store. ArrowLeft/ArrowRight nudge 16px (Shift 40px). A second press at the same spot within 400ms resets to 272px; this is detected in the pointer handler because pointer capture can suppress native `dblclick`.
- The rail remains fixed at 44px and has no handle. The handle is hidden below 768px where the dock is a phone drawer. QuotePane already observes the dock with ResizeObserver, so the middle surface follows the actual right edge on every drag frame.

### Sidebar selection returns to Quote

- `stage-navigation.ts` defines `dshtrading:stage-view-request`, a small window event carrying a view id.
- In the plugin entry, only the `MarketDock` selection injection calls `requestStageView(RESERVED_STAGE_VIEW_ID)` after updating the shared selection. Adding an instrument through the same sidebar path also returns to Quote.
- `MiddleStage` validates the requested id against the live registry, updates its local view state and persists it with the existing `dshtrading.stage.v1` writer. Pin/group/remove row controls stop propagation and do not emit the request; QuotePane's own selection wiring is unchanged.

### Enabled-market symbol selector

- `MarketSidebar` derives `enabledMarkets` from `fetchMarkets()` (the routed `/markets` response). The add-market type button renders only when that list is non-empty and cycles only inside it; its initial target is US when present, otherwise the first enabled market (so a US+HK profile shows US Stocks ↔ Hong Kong, never Crypto).
- Dynamic catalog prefetch and online symbol enrichment iterate only enabled markets. For Watchlist search, the enabled subset is passed to `searchAllMarkets` and filtered again client-side so a stale backend bundle cannot leak disabled-market suggestions.
- `@dshtrading/router/catalog`'s `searchAllMarkets(query, limit, form, markets = ALL_MARKETS)` adds an optional fourth argument; existing three-argument callers are unchanged.
- Locale hint text now says the cycle covers enabled markets only; `sidebar.resize` documents the drag/reset/keyboard gesture in zh/en.

## Verification

- `pnpm build`: 62 packages built. Strict client TypeScript check passes; router build passes.
- `pnpm exec vitest run packages/router packages/client-ui-trading`: 96 files, 842 tests passed. `pnpm i18n:check` passes with the new key in both dictionaries.
- Headless Chrome at 1440x900, dark theme:
  - Initial dock outer width 273px (272 + 1px border), QuotePane at x=273. Dragging the handle +120px gives dock 393px and QuotePane x=393, width 1003; local storage records 392 content px. Reload restores 393px. ArrowRight → 409px, ArrowLeft → 393px, two rapid clicks reset to 273px. Dragging far right clamps at outer 561px (560 content px, stored 560). During drag the body flag is `on`, afterwards cleared.
  - Selecting Strategies sets `dshtrading.stage.v1` to `"strategy"`; clicking watchlist row TLS returns it to `"quote"`, selects TLS and shows the Quote surface. Multi-Chart encodes `"multi-quote"`; clicking NVDA likewise returns to Quote. Clicking a pin control while on Strategies stays on Strategies.
  - Fresh US+HK profile: symbol type button reads US Stocks; clicks cycle to Hong Kong and back to US Stocks. Typing `BTC` shows only US-listed instruments tagged US Stocks (for example bitcoin-related ETFs), no crypto-market entries.
- Mobile regression at 390x844: chat starts visible at x=44 width=302, fold/unfold and rotation metrics unchanged, no page errors; handle hidden in the phone media query.
- Live profile backup of pre-enhancement artifacts: `.config-backups/ui-enhancements-20261219/`.

## Alternatives considered

- **CSS `resize: horizontal` on the dock**: rejected because it does not give a controlled right-edge hit target inside a fixed overlay, cannot share the 220–560 clamp/persistence contract cleanly, and keyboard reset semantics would be missing.
- **Deriving the active middle view from selection changes in MiddleStage**: rejected because programmatic/host selection sync and remounts would override a deliberately persisted Strategies/Knowledge view; the explicit sidebar request limits the behaviour to user stock picks.
- **Filtering markets only in the React button**: rejected because prefetch and suggestions would still probe disabled connectors and could surface crypto matches. The subset flows through prefetch, suggestions and the router catalog query.

## Consequences

- The dock width is a per-origin browser preference like the chat width; it does not travel across devices or profiles.
- The watchlist resize handle is intentionally unavailable on phone-width drawers; persisted desktop widths remain untouched there.
- Disabled markets cannot be targeted from the watchlist quick-add box. Re-enabling a connector and refreshing `/markets` restores its chip automatically; existing watchlist rows for unavailable markets stay stored but hidden as before.
