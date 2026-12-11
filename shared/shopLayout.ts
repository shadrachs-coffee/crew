import { POSITION_LABEL, SHIFT_POSITIONS, type ShiftPosition } from './constants'

/**
 * How a shop is laid out, set by its manager (Store settings → Shop layout).
 * Some shops have one drive-thru lane (one Window, one Hot Bar); others have two, called Left and Right.
 * The schedule only offers the positions a shop uses.
 */
export interface ShopLayout {
  windows: 1 | 2
  hotBars: 1 | 2
  middle: boolean
  lineBuster: boolean
  floater: boolean
}

export const DEFAULT_SHOP_LAYOUT: ShopLayout = { windows: 1, hotBars: 1, middle: true, lineBuster: true, floater: true }

/** A stored layout with any missing or bad values filled from the default. */
export function shopLayout(v: unknown): ShopLayout {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ShopLayout>
  const d = DEFAULT_SHOP_LAYOUT
  return {
    windows: o.windows === 2 ? 2 : 1,
    hotBars: o.hotBars === 2 ? 2 : 1,
    middle: typeof o.middle === 'boolean' ? o.middle : d.middle,
    lineBuster: typeof o.lineBuster === 'boolean' ? o.lineBuster : d.lineBuster,
    floater: typeof o.floater === 'boolean' ? o.floater : d.floater,
  }
}

/** The positions a shop schedules, in display order. */
export function layoutPositions(layout: ShopLayout): ShiftPosition[] {
  const out: ShiftPosition[] = []
  out.push(...(layout.windows === 2 ? (['window_left', 'window_right'] as const) : (['window'] as const)))
  out.push(...(layout.hotBars === 2 ? (['hot_bar_left', 'hot_bar_right'] as const) : (['hot_bar'] as const)))
  if (layout.middle) out.push('middle')
  if (layout.lineBuster) out.push('line_buster')
  if (layout.floater) out.push('floater')
  return out
}

/** Checks a layout sent by a client. Returns error messages (empty when fine). */
export function validateLayout(v: unknown): string[] {
  if (!v || typeof v !== 'object') return ['Pick a layout.']
  const o = v as Record<string, unknown>
  const errors: string[] = []
  if (o.windows !== 1 && o.windows !== 2) errors.push('Pick one or two windows.')
  if (o.hotBars !== 1 && o.hotBars !== 2) errors.push('Pick one or two hot bars.')
  for (const k of ['middle', 'lineBuster', 'floater'] as const) if (typeof o[k] !== 'boolean') errors.push('Pick which other positions you use.')
  return [...new Set(errors)]
}

/** Positions in `used` (e.g. on upcoming shifts) that the layout no longer offers, in display order. */
export function positionsOutsideLayout(layout: ShopLayout, used: Iterable<string>): ShiftPosition[] {
  const allowed = new Set<string>(layoutPositions(layout))
  const u = new Set(used)
  return SHIFT_POSITIONS.filter((p) => u.has(p) && !allowed.has(p))
}

export const positionList = (ps: readonly ShiftPosition[]) => ps.map((p) => POSITION_LABEL[p]).join(', ')
