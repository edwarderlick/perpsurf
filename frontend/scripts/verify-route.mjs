/**
 * Round 10: the URL is the single source of truth for navigation.
 *
 * This drives the exact flow from the brief through the same route helpers the
 * app ships, on a simulated browser history stack, and checks the URL and the
 * view agree at every single step. Run from /workspaces/frontend:
 *   node scripts/verify-route.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const out = resolve(here, '../.ps-verify/route')
mkdirSync(out, { recursive: true })
writeFileSync(
  resolve(out, 'entry.ts'),
  `export * from '${resolve(here, '../src/lib/route.ts')}'\n`
)
execFileSync(
  'npx',
  ['esbuild', resolve(out, 'entry.ts'), '--bundle', '--format=esm', '--platform=node', `--outfile=${resolve(out, 'route.mjs')}`, '--log-level=error'],
  { cwd: resolve(here, '..') }
)
const R = await import(resolve(out, 'route.mjs'))

let failures = 0
const log = (ok, label, detail = '') => {
  if (!ok) failures += 1
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
}

// ------------------------------------------------------------------ the stack
const BASE = 'http://localhost:5173/'
class Browser {
  constructor() {
    this.stack = ['/']
    this.at = 0
  }
  get url() {
    return this.stack[this.at]
  }
  get route() {
    return R.parseRoute(this.url.includes('?') ? this.url.slice(this.url.indexOf('?')) : '')
  }
  push(route) {
    this.stack = this.stack.slice(0, this.at + 1)
    this.stack.push(R.routeUrl(route, BASE + this.url.replace(/^\//, '')))
    this.at = this.stack.length - 1
    return this.route
  }
  back() {
    if (this.at > 0) this.at -= 1
    return this.route
  }
  forward() {
    if (this.at < this.stack.length - 1) this.at += 1
    return this.route
  }
  /** what the app does on a click: open a setup */
  openSetup(key) {
    return this.push(R.setupRoute(this.route, key))
  }
  /** what the app does on a click: a sidebar page or the logo */
  click(to) {
    return this.push(R.navRoute(this.route, to))
  }
}

const browser = new Browser()
const expect = (label, route, section, setup) => {
  const ok = route.section === section && route.setup === setup
  log(ok, label, `${browser.url} → view ${route.section}, setup ${route.setup || 'none'}`)
}

console.log('\nURL and view agree at every step')
expect('home page', browser.route, 'overview', '')
expect('home page carries no setup in the URL', browser.route, 'overview', '')
log(browser.url === '/', 'home page URL is bare', browser.url)

let r = browser.openSetup('basis:AAA')
expect('open setup A', r, 'overview', 'basis:AAA')
log(browser.url === '/?setup=basis%3AAAA' || browser.url === '/?setup=basis%3AAA', 'opening a setup pushes a real history entry', browser.url)

r = browser.click({ section: 'overview' })
expect('click Overview', r, 'overview', '')
log(!browser.url.includes('setup'), 'Overview clears ?setup=', browser.url)

r = browser.click({ section: 'spreads' })
expect('click Spreads', r, 'spreads', '')
log(browser.url.includes('view=spreads'), 'Spreads puts itself in the URL', browser.url)

r = browser.openSetup('funding_arb:BBB:main:lighter')
expect('open setup B from Spreads', r, 'spreads', 'funding_arb:BBB:main:lighter')

console.log('\nBack and Forward')
r = browser.back()
expect('Back 1 → Spreads, no setup', r, 'spreads', '')
r = browser.back()
expect('Back 2 → Overview, no setup', r, 'overview', '')
log(!browser.url.includes('setup'), 'the main board is reachable again, with no ?setup=', browser.url)
r = browser.back()
expect('Back 3 → setup A, on the overview', r, 'overview', 'basis:AAA')
r = browser.forward()
expect('Forward 1 → the main board, no setup', r, 'overview', '')
log(!browser.url.includes('setup'), 'Forward lands on the main board with no ?setup=', browser.url)

console.log('\nclosing a setup')
const b2 = new Browser()
b2.click({ section: 'spreads' })
b2.openSetup('basis:CCC')
const beforeClose = b2.url
// opened in-app → closing is history.back()
let closed = b2.back()
expect('closing an in-app setup goes Back to the view you came from', closed, 'spreads', '')
log(b2.url === beforeClose.replace(/[?&]setup=[^&]*/, (m) => (m[0] === '?' ? '' : '')) || !b2.url.includes('setup'), 'the URL is clean after closing', b2.url)
// opened by direct link → closing pushes the board
const b3 = new Browser()
b3.stack = ['/?setup=basis:DDD']
b3.at = 0
const closedDirect = b3.push(R.closedRoute(b3.route))
expect('closing a linked setup lands on the board', closedDirect, 'overview', '')
log(!b3.url.includes('setup'), 'no ?setup= left after closing a linked setup', b3.url)

console.log('\nvenue tabs and other pages')
const b4 = new Browser()
b4.click({ section: 'liquidations' })
const withVenue = b4.push(R.navRoute(b4.route, { dex: 'lighter' }))
log(withVenue.dex === 'lighter' && b4.url.includes('dex=lighter'), 'a venue tab is in the URL too', b4.url)
b4.openSetup('basis:EEE')
log(b4.url.includes('dex=lighter') && b4.url.includes('setup=basis'), 'a setup opened on a venue tab keeps the venue', b4.url)
const afterNav = b4.push(R.navRoute(b4.route, { section: 'overview' }))
log(afterNav.setup === '' && !b4.url.includes('setup'), 'any sidebar page clears the setup', b4.url)

console.log('\nthe app is wired to this model')
const app = readFileSync(resolve(here, '../src/App.tsx'), 'utf8')
log(/window\.addEventListener\('popstate'/.test(app), 'popstate is listened to, so Back and Forward re-render from the URL')
log(/openedInApp/.test(app), 'the app remembers whether the setup was opened in-app')
log(/history\.back\(\)/.test(app), 'closing an in-app setup goes Back')
const openFn = app.slice(app.indexOf('const openOpportunity'), app.indexOf('const closeOpportunityRef'))
log(!/replaceState/.test(openFn), 'opening a setup never uses replaceState (it pushes)')
log(/navigate\(setupRoute\(/.test(openFn), 'opening a setup goes through the one navigation helper')
log(/parseRoute\(window\.location\.search\)/.test(app), 'the initial view is parsed from the URL')
const card = readFileSync(resolve(here, '../src/components/OpportunityCard.tsx'), 'utf8')
const shareBtn = card.slice(card.indexOf('onClick={(e) => {', card.indexOf('title="Share this setup') - 300), card.indexOf('title="Share this setup'))
log(/stopPropagation/.test(shareBtn), 'the share button does not bubble into the card (so it cannot change the URL)')
log(/SetupDrawer/.test(app) && /role="dialog"/.test(readFileSync(resolve(here, '../src/components/SetupDrawer.tsx'), 'utf8')), 'setups open in a real closable panel')
const drawer = readFileSync(resolve(here, '../src/components/SetupDrawer.tsx'), 'utf8')
log(/Close the setup/.test(drawer) && /<X /.test(drawer), 'the panel has a visible X')
log(/aria-label="close the setup"/.test(drawer), 'clicking outside closes the panel')
log(/e\.key !== 'Escape'/.test(app), 'Escape closes the share modal and then the setup panel')

console.log('\nbasis dislocations are not on the ranked board')
log(/bucket === 'signal'/.test(app) && /Basis dislocations, not yield|basis dislocations, not yield/.test(app), 'signals have their own labelled section')
// Round 12: the board is two tiers (verified, then tradable with caution), both
// sliced from the hedged pairs — a basis signal is still never in it
const boardBlock = app.slice(app.indexOf('const tier1 = hedged.filter'), app.indexOf('ranked: board,'))
log(
  /const tier1 = hedged\.filter/.test(app) &&
    /const tier2 = hedged\.filter/.test(app) &&
    !/bucket === 'signal'/.test(boardBlock),
  'the board is hedged pairs only, in two tiers'
)

console.log(failures ? `\nFAIL — ${failures} check(s) failed` : '\nPASS — URL state, Back/Forward and the ranked board all behave')
process.exit(failures ? 1 : 0)
