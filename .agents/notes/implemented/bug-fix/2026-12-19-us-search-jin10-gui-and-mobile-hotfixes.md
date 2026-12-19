# Agent Note: US search roster, Jin10 transport, GUI bridge, screener and phone portrait hotfixes

Status: implemented

## Problem

A local trading-web profile exposed six defects that made everyday use unreliable:

1. `instruments_search` for US only knew the curated catalog, so valid tickers outside it (including ETFs such as QQQ and stocks such as CRDO) returned nothing even though Yahoo quoted them.
2. On a Node 24 network where `mcp.jin10.com` IPv6 addresses were unreachable, every Jin10 MCP call failed with a fetch timeout. The web-only heat-filtered flash and macro-rate endpoints had the same transport defect.
3. The bot bridge captured Jin10/Polymarket feeds once at mount. Enabling or hot-reloading a connector later left `/flash`, `/macro` and `/prediction` reporting "source unavailable" until a process restart.
4. The Flash panel Refresh button called a same-value state setter and did nothing; the screener had no market selector and could fall back to the disabled crypto market when the selection hook was missing from plugin stage views; a no-query HK symbols request returned an empty universe.
5. Yahoo's fundamental endpoints returned HTTP 401 to the connector's direct quoteSummary calls, leaving US fundamentals blank. (The separately prepared experimental fundamentals rewrite is not part of this change; see Consequences.)
6. On an iPhone in portrait the chat column disappeared while landscape worked. The host AppFrame adds a drawer mask before its columns below 768px, shifting every raw child index the trading shell used; the conversation landed in a zero-width track. Desktop defaults also hid chat and expanded the watchlist on a fresh phone.

## Decision

### Market data and transport

- `connector-yahoo`: `YahooRestClient.listInstruments()` parses Nasdaq Trader's `nasdaqlisted.txt` and `otherlisted.txt`, keeps non-test common/class shares and ETFs, maps dot classes to hyphens and caches the merged roster for six hours. `YahooMarketDataService` exposes it to the router.
- `router`: US search collects curated catalog rows first (localized names such as 博通 win), then fills from the provider roster. If a Yahoo service predates `listInstruments()` or throws, a router-local copy of the directory loader supplies the dynamic roster. Other markets retain the established dynamic-first contract.
- `connector-jin10`: one undici `Agent({ connect: { family: 4 } })` backs both the MCP client and the web fetch passed to `Jin10Service` (heat-filtered flash and rates). A runtime replacement of `globalThis.fetch` is still honoured so existing stubbed-fetch tests and instrumentation keep working. `undici` is now an explicit dependency.

### Bot bridge and GUI

- `bot-api`: bridge feed properties are getters resolving the live web context; `createBridgeHost` forwards them with accessors. `symbols()` falls back to curated stock codes when a provider returns no universe, canonicalizes HK codes, unions watch-only rows (for example 02800.HK), and orders watchlist rows then curated liquid names before the rest so the screener's default 300-name cap covers names the user follows. `@dshtrading/router` is an explicit dependency.
- `client-ui-trading`: FlashPanel Refresh increments `refreshTick` in the load effect dependencies and restarts polling. `tradingBridge` exposes the already-existing `fetchMarkets()`. `StageViewProps` carries the optional live `useSelection` hook and MiddleStage passes it to plugin views.
- `client-ui-strategies`: ScreenerPane has a Market select (`data-dshtrading-screener-market`) populated from the bridge's registered markets, defaults to the selected chart's market (US or HK), and uses that choice for both symbols and K-lines. StrategyView falls back to US/SPY rather than crypto/BTCUSDT when there is no selection.
- Localization adds `sv.screener.market` for zh/en.

### Phone portrait layout

- `shell-pad.css` targets host columns by semantic CSS-module suffix (`_sidebarCol`, `_centerCol`, `_rightbarCol`) instead of `nth-child(1/2/3)`. The host's hashed class prefix may change; the exported key suffix is the stable part. Raw positional indexing remains only in comments where the host order is explained.
- A new `shellColumnEl(frame, name)` helper scans direct children for that suffix; QuotePane measures the conversation column with it and MarketDock finds the details column the same way.
- Fold-store defaults depend on initial viewport only when no user preference is saved: below 768px chat starts visible and the watchlist folded to its rail; desktop keeps chat folded and watchlist expanded. Explicit toggles persist as before.
- Below 768px, the chat width variable becomes `min(380px, calc(100vw - 88px))` (two 44px rails), and the desktop-only resize handle is hidden. Other fixed panels consuming `--dshtrading-chat-user-w` reuse the same bounded width.

## Verification

- `pnpm build` completes for all 62 packages.
- Targeted strict TypeScript checks are clean for `client-ui-trading` client config, `router`, `connector-jin10` and `bot-api`. `connector-yahoo` reports only the pre-existing `DryRunReference.volume` exact-optional issue in `index.ts`; `client-ui-strategies` reports only pre-existing host-augmentation errors in untouched files. No new error remains at changed lines.
- `pnpm exec vitest run packages/connector-yahoo packages/router packages/connector-jin10 packages/bot-api`: 65 files, 617 tests passed.
- `pnpm exec vitest run packages/client-ui-trading packages/client-ui-strategies`: 94 files, 804 tests passed after updating the StrategyView fallback property to expect SPY.
- Live trading-web smoke at the time of porting: US search returned 12,783 symbols; Jin10 flash/macro and bot bridge feeds returned data; GUI mobile checks at 390x844 showed chat at x=44 width=302, fold/unfold restored chat and quote geometry, widths 430/375/360 produced 342/287/272px chat columns, portrait→landscape→portrait kept chat visible, and 1440x900 desktop geometry was unchanged.

## Alternatives considered

- **Commit patched `node_modules` bundles only**: rejected as the durable fix because a fresh install rebuilds from source and would lose every hotfix; the compiled patches were only a live-profile bridge until sources were ported.
- **Patch the host AppFrame to remove the drawer mask**: rejected because the host is a separate product and its mobile drawer is legitimate; consumers must not depend on raw sibling positions.
- **Style-only mobile fix**: rejected because QuotePane and MarketDock also index frame children in JavaScript; both geometry readers need semantic lookup or the quote surface collapses behind chat.
- **Make IPv4 pinning unconditional at module level**: rejected after it broke the existing apply-path stubbed-fetch test; honouring an explicit global replacement keeps testability while native fetch stays IPv4-pinned.
- **Let Yahoo fundamentals be rewritten in this same change**: rejected because the experimental patch was not installed, validated or required for these fixes; mixing it would make the review and rollback boundary unclear. It remains a separate candidate once verified.

## Consequences

- US symbol search depends on the availability of Nasdaq Trader's public directories; listing failures leave the curated catalog usable, and successful listings are cached six hours per connector and per router fallback.
- The router intentionally diverges from an earlier patch build for non-US duplicates: only US prefers curated names; crypto dynamic rows remain authoritative.
- On phones, manually expanding the watchlist overlays chat like a drawer; collapsing it restores the chat. The quote stage remains desktop-dense at roughly 300px, so chat is the intended portrait surface.
- Existing profile preferences (US/HK-only markets, Jin10 token, updater disabled) are local configuration, not source, and are deliberately not committed. The fundamentals rewrite backup is excluded until it is independently installed and verified.
