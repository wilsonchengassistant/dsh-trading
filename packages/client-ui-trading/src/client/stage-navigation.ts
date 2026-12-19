/**
 * Cross-panel navigation requests for the middle stage.
 *
 * MarketDock (left watchlist) and MiddleStage (center) are separate shell overlays,
 * so selecting an instrument in the sidebar asks the stage to show Quote through
 * a small window event instead of lifting the stage's local view state.
 */
export const STAGE_VIEW_REQUEST_EVENT = 'dshtrading:stage-view-request'

export function requestStageView(view: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<string>(STAGE_VIEW_REQUEST_EVENT, { detail: view }))
}
