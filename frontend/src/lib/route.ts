import type { SectionId } from '../components/SectionRail'

/**
 * Navigation state lives in the URL, not in React. Every view this app can show
 * is described by exactly three things — the page, the venue tab and the setup
 * that is open — and the browser's own history is what moves between them. That
 * is what makes Back, Forward, refresh and a pasted link all agree with what is
 * on screen.
 */
export type Route = {
  /** which page is open ('overview' is the main board and stays out of the URL) */
  section: SectionId
  /** venue tab id, '' for all venues */
  dex: string
  /** the setup open in the drawer, '' when none is */
  setup: string
}

export const ROUTE_SECTIONS: SectionId[] = [
  'overview',
  'hot',
  'simulator',
  'top',
  'funding',
  'spreads',
  'liquidations',
  'ranked',
  'detected',
]

export function parseRoute(search: string): Route {
  let params: URLSearchParams
  try {
    params = new URLSearchParams(search || '')
  } catch {
    params = new URLSearchParams()
  }
  const raw = (params.get('view') || '').toLowerCase()
  const section = (ROUTE_SECTIONS as string[]).includes(raw) ? (raw as SectionId) : 'overview'
  return {
    section,
    dex: params.get('dex') || '',
    setup: params.get('setup') || '',
  }
}

/** the query string for a route — Overview needs no view parameter */
export function routeSearch(route: Route): string {
  const params = new URLSearchParams()
  if (route.section && route.section !== 'overview') params.set('view', route.section)
  if (route.dex) params.set('dex', route.dex)
  if (route.setup) params.set('setup', route.setup)
  const s = params.toString()
  return s ? `?${s}` : ''
}

/** a full href for the route, keeping whatever base path the app is served from */
export function routeUrl(route: Route, href: string): string {
  let path = '/'
  let hash = ''
  try {
    const u = new URL(href)
    path = u.pathname
    hash = u.hash
  } catch {
    /* keep the defaults */
  }
  return `${path}${routeSearch(route)}${hash}`
}

export function sameRoute(a: Route, b: Route): boolean {
  return a.section === b.section && a.dex === b.dex && a.setup === b.setup
}

/**
 * A navigation click — sidebar page, the logo, a venue tab. It moves to the page
 * and closes any setup that was open, because a setup drawer belongs to the
 * board it was opened from.
 */
export function navRoute(from: Route, to: Partial<Route>): Route {
  return {
    section: to.section ?? from.section,
    dex: to.dex ?? from.dex,
    setup: to.setup ?? '',
  }
}

/** opening a setup keeps the page and venue you were on */
export function setupRoute(from: Route, key: string): Route {
  return { ...from, setup: key }
}

/** closing a setup keeps the page and venue, and drops only the setup */
export function closedRoute(from: Route): Route {
  return { ...from, setup: '' }
}


/**
 * Where the page should be after a setup panel closes.
 *
 *   · opened from a card  → back to that exact card (the saved scroll position)
 *   · arrived by a link   → the top of the board: there is no card to return to,
 *                           and leaving the page mid-board hides the context
 *
 * Pure so it can be tested without a browser, and so the rule lives in one place
 * rather than in an effect that has to guess.
 */
/**
 * Where a setup panel goes when it closes, and how.
 *
 * The panel is a history entry of its own, so closing it has to *remove* that
 * entry — not add a second copy of the page behind it. Replacing the drawer's
 * entry with `?view=spreads` left the stack holding two identical spreads
 * entries, and Back then needed two presses to leave the page.
 *
 *   · opened in the app    → pop it: Back lands on exactly the route the panel
 *                            was opened from, page and venue included
 *   · arrived at by a link → there is nothing of ours to pop, so the URL is
 *                            replaced with the board instead of pushing a new
 *                            entry the user never asked for
 *
 * `route` is always the route the panel came from, so a caller that cannot pop
 * can still put the URL back where it belongs.
 */
export function closeNavigation(
  current: Route,
  cameFrom: Route | null,
  openedInApp = false
): { route: Route; mode: 'replace' | 'back' } {
  const target: Route = cameFrom
    ? { section: cameFrom.section, dex: cameFrom.dex, setup: '' }
    : { section: current.section, dex: current.dex, setup: '' }
  return { route: target, mode: openedInApp ? 'back' : 'replace' }
}

export function closeScrollPlan(
  openedInApp: boolean,
  savedY: number | null
): { mode: 'restore'; y: number } | { mode: 'top' } {
  if (openedInApp && savedY !== null && savedY >= 0) return { mode: 'restore', y: savedY }
  return { mode: 'top' }
}
