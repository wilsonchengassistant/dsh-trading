# Agent Note: researcher delegation produced empty turns (bootstrap filtered agent-message)

Status: implemented

## Problem

Spawning `researcher_subagent` always finished instantly with no output ("It left no closing
message"). Child session logs (`~/.dsh-trading/sessions/.../<uuid>/session.v4.jsonl.zstd`) showed
only 10 events: `turn/start`, the inbox splice removing the brief, then `turn/end { completed }` —
no `step/start`, no model request, no tool call.

Cause: the delegated brief arrives as a user-role message whose `source.kind` is
`agent-message` (relay from the parent session). The `@dshtrading/base/tool-bootstrap` plugin
filters pre-step messages in phase 1 down to a whitelist, and the researcher preset configured
`messageSources: ['user', 'goal']` (the plugin default was the same). The only message of a
delegated researcher session was filtered out, so the loop had nothing to send and completed
the turn empty. Only `instrument-researcher` mounts the bootstrap row, which is why
`risk_reviewer_subagent` (working, 99-event session) and `trader_subagent` were unaffected while
every researcher delegation (22:10 on 12-25, all nine runs on 12-26) died silently.

## Decision

- `packages/base/assets/tool-bootstrap.mjs`: `DEFAULT_MESSAGE_SOURCES` becomes
  `['user', 'goal', 'agent-message']`; comments record the same trap as the goal-round fix
  (#578) — a whitelist that omits a direct-task source kind silently starves the first step.
- `packages/base/src/presets.ts`: `BOOTSTRAP['instrument-researcher'].messageSources` becomes
  `['user', 'goal', 'agent-message']` (the delegate preset reuses the same rows via
  `composeRole(role, DELEGATE_RULE)`, so both are covered).
- Tests: `tool-bootstrap-assemble.test.ts` runs the `agent/pre-step` hook with user / goal /
  agent-message / agent-instructions / source-less messages and expects exactly the first three
  through — once with the configured whitelist and once on the plugin default (no
  `messageSources`). `presets.test.ts` asserts both the researcher role and its delegate preset
  list `agent-message` in the bootstrap row config.

## Verification

- `pnpm vitest run test/tool-bootstrap-assemble.test.ts test/presets.test.ts` in `packages/base`:
  2 files, 19 tests pass.
- `./reload-fork.sh` built all packages, packed 59 `@dshtrading/*` tarballs (tag
  `f769284-dirty-…`), reinstalled `trading-web` (56 local tarballs, 0 non-local); installed
  `@dshtrading/base` grep confirms `agent-message` in `lib/presets.js` and
  `assets/tool-bootstrap.mjs` (`node --check` OK).
- Live effect requires a `trading-web` restart (the running process still holds the old module).

## Alternatives considered

- Allowing every non-injected source kind in phase 1: rejected; the phase-1 quarantine exists to
  keep the first request minimal (`agent-instructions`, `skill-catalog` stay deferred by design).
- Dropping `messageSources` from the researcher config and relying on the default only: kept both
  explicit so a future config edit cannot silently re-narrow the whitelist.

## Consequences

- Any future message source kind that carries a direct task (not injection) must be added to the
  bootstrap whitelist, or delegated sessions using that kind will again complete empty.
- One-off symptom to remember: a subagent "finished, left no closing message" with a ~10-event
  child session means the first-step message filter dropped its brief, not that the model failed.
