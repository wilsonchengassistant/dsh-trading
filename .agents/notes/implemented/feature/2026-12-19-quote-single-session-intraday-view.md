# Agent Note: Single-session Intraday view in the normal Quote window

Status: implemented

## Problem

Multi-Chart cells offer an `intraday` view that plots only the latest trading session as a VWAP-anchored area chart. The normal Quote window exposed only connector intervals (`5m`, `15m`, `30m`, `1h`, daily, weekly, monthly, five-day), so the same one-session view was unavailable unless the user opened Multi-Chart.

## Decision

`QuoteStage` adopts the same synthetic `INTRADAY_VIEW_INTERVAL` (`'intraday'`) already used by Multi-Chart and puts it first in the normal interval toolbar (label reuses `multiQuote.interval.intraday`: 分时 / Intraday). The synthetic value is never sent to a connector; it is persisted per market with the existing `dshtrading.interval.<market>` key and accepted by `readInterval` like the five-day client-side view.

### Data path

- Selecting Intraday runs the shared `intradayCandidates` / `intradayRequest` policy: US/HK/CN try `1m` first (500 bars), falling back to `5m` (200 bars) when the routed connector cannot serve `1m`; crypto uses `5m` × 288.
- Successful bars pass through `selectIntradayKlines(market, raw)`, keeping only the market-local calendar day of the last bar. On a weekend or holiday this naturally shows the latest completed trading session. For example, fresh US 1m data on 19 Dec HKT contained 500 bars across sessions; the view kept the 391 bars of 18 Dec New York time from 09:30 to 16:00.
- The chosen granularity is remembered for the life of the interval selection. Terminal symbol/auth errors stop immediately; other errors fall through to the next candidate.
- Ticker snapshots merge only when they belong to the same market-local day as the last intraday bar; a new session or weekend ticker never contaminates the last completed session's line before the next resync.

### Rendering semantics

- Only bars whose `klinesInterval` equals the active interval feed the chart, so an older daily series cannot flash as an intraday area during the first fetch.
- `TvChart` is rendered with `chartType='intraday'`, `intraday=true`, and `percentRef=stats.prevClose`: area series, VWAP/prev-close reference, symmetric coloured price/percent axes, future-session whitespace at the adapter granularity, and session-break markers for CN/HK midday breaks. These are the same props a Multi-Chart intraday cell passes.
- Main-pane overlays are suppressed in Intraday just like Multi-Chart; the orange VWAP line is the only main overlay. It is computed by `computeIntradayVwap` and appears in the standard indicator readout as `Avg VWAP`. Sub-pane indicators (for example MACD/RSI/KDJ/volume) remain available. The quick indicator bar and picker hide main-pane definitions while Intraday is active, and all indicators return on switching back to a candle interval.
- Idle OHLCV statistics summarize the whole session (open = first bar open, high/low envelopes, summed volume), while hovering a point still shows that bar's OHLCV. Header price/change continues to use the live ticker and official previous close.
- KDAS right-click actions stay disabled for Intraday because they are day-anchored.

No new locale keys or dependencies were required; interval labelling and VWAP text reuse existing dictionary entries.

## Verification

- `pnpm build`: 62 packages succeed. Strict `client-ui-trading` TypeScript check passes. `pnpm exec vitest run packages/client-ui-trading`: 90 files, 783 tests passed. `pnpm i18n:check` passes.
- Headless Chrome 1440×900, dark theme, live trading-web bridge, US symbol MSFT:
  - Toolbar reads Intraday · 5m · 15m · 30m · 1H · D · 5D · W · M. Intraday is first and was absent before this change.
  - Capture showed the bridge returned 500 raw 1m bars (`market=us&symbol=MSFT&interval=1m&limit=500`). Applying the market-local filter produced 391 bars for 2026-12-18 New York time, first 09:30, last 16:00. Chart rendered an area line, orange VWAP, and coloured percent ticks (e.g. +3.31% / +1.66% / 0.00% / −1.66% / −3.31%); readout `Avg VWAP: 448.72` matched the volume-weighted typical price computed independently from those 391 bars.
  - Idle stats reported session Open 445.00, High 453.75, Low 441.780, Vol 26.17M against Prev close 439.20 instead of the last minute's OHLCV.
  - Quick bar during Intraday listed only sub-pane candidates (MACD, RSI, KDJ, volume families); main-pane MA/EMA/BOLL/DV-ZScore/SuperTrend were absent. Switching to D restored them and removed the VWAP readout; switching back restored Intraday.
  - Reload restored Intraday from `dshtrading.interval.us = intraday`. No page errors.
- A separate HK attempt during the verification window hit `TRADING_NETWORK` from an unavailable local gateway (FutuOpenD not reachable) and produced no VWAP; that is an upstream/provider availability issue, not a rendering fallback to another provider. The same adaptive candidate loop already backs Multi-Chart intraday cells.
- Live profile deployed artifact backed up at `.config-backups/intraday-quote-20261219/client.js`; only `client-ui-trading/lib/client.js` changed.

## Alternatives considered

- **Add a literal 1m/5m button that simply returns today's bars**: rejected because connector minutes often span multiple sessions (500 Yahoo 1m bars covered more than one day), and plain candles do not reproduce the symmetric VWAP intraday surface users already know from Multi-Chart.
- **Extend `INTRADAY_INTERVALS` or `MARKET_INTERVALS` with the synthetic id**: rejected because those sets are also used for connector capability/scoping decisions; `intraday` is a client-side view, not a connector interval. QuoteStage checks it explicitly and only `readInterval` accepts it for persistence.
- **Keep main-pane candle indicators over the area chart**: rejected for parity with Multi-Chart's clean intraday surface and to avoid eight overlays crowding a symmetric area chart. Sub-pane indicators still work and all main indicators return immediately on another interval.
- **Always merge live tickers into the last intraday bar**: rejected because weekend/pre-market snapshots belong to another local day and would corrupt the last completed session; the market-local-day guard matches Multi-Chart.

## Consequences

- Users can now open a stock in the normal Quote window, click Intraday, and see only the latest session with VWAP and day-range statistics; the chosen interval is remembered per market.
- Main-pane indicator lines are intentionally hidden while Intraday is selected; they remain configured and reappear on any candle interval.
- Crypto Intraday is the existing rolling 24-hour 5m series, since crypto has no market-local trading day; equities use their latest market-local session.
