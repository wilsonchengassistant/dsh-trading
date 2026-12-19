/**
 * Locate a semantic column of the host AppFrame.
 *
 * The host inserts a mobile drawer mask ahead of its columns below 768px, so
 * raw child indices drift between portrait and landscape. CSS-module class
 * names carry a build hash but always end in `_sidebarCol` / `_centerCol` /
 * `_rightbarCol`; match those stable suffixes among direct children only.
 */
export type ShellColumnName = 'sidebarCol' | 'centerCol' | 'rightbarCol'

export function shellColumnEl(frame: ParentNode | null | undefined, name: ShellColumnName): HTMLElement | null {
  if (frame === null || frame === undefined) return null
  for (const child of Array.from(frame.children ?? [])) {
    if (child instanceof HTMLElement && child.matches(`[class*="_${name}"]`)) return child
  }
  return null
}
