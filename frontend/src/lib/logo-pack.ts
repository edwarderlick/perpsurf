/**
 * The self-hosted logo pack resolver.
 *
 * Every mark the app can show is either shipped in `public/logos/` (the pack —
 * each file is the project's own published mark, never a look-alike with the
 * same ticker) or it is not, and then the UI shows a styled letter avatar. No
 * request is made for a mark we do not have, so a market row can never render a
 * broken frame, and no third-party icon CDN (jsDelivr, CoinCap) is hotlinked.
 *
 * Kept free of React so the resolution rules can be tested directly.
 */
import { CG_IDS, LOGO_GAPS, LOGO_PACK, LOGO_PACK_SVG } from './logos.gen'

/**
 * The app's own base path (a sub-path when it is served from a preview prefix).
 * Read defensively: a plain Node bundle of this module has no `import.meta.env`,
 * and a logo URL must never be the reason a surface fails to render.
 */
const BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || './'

const PNG = new Set(LOGO_PACK)
const SVG = new Set(LOGO_PACK_SVG)
const GAPS = new Set(LOGO_GAPS)

/**
 * Aliases from the pack: contracts that trade under a symbol the issuer does
 * not use. Applied only when the ticker itself has no mark, so a real ticker is
 * never replaced by its alias (LIGHTER keeps the Lighter mark, LIT is Litentry).
 */
const ALIASES: Record<string, string> = {
  ANTH: 'ANTHROPIC',
  SPCX: 'SPACEX',
  OAI: 'OPENAI',
  US100S: 'US100',
  GOLD: 'XAU',
  PUMPFUN: 'PUMP',
  LIGHTER: 'LIT',
  // Plasma lists as XPL on the venues
  PLASMA: 'XPL',
}

/** `xyz:SPACEX` / `io:ANTH` — venue-prefixed contract names */
const stripVenue = (s: string) => s.replace(/^[A-Z0-9]+:/, '')
/** `BTCUSD1`, `SNDKUSD1`, `CLPERP` — the venue's quote suffix */
const stripQuote = (s: string) => {
  const out = s.replace(/(USD1|USDT|USDC|PERP)$/, '')
  return out || s
}
/** `1000PEPE` / `1000000MOG` — a multiplier, the mark belongs to the underlying */
const stripMultiplier = (s: string) => s.replace(/^[1-9]0{3,}(?=[A-Z])/, '')
/** `KPEPE` — the venue's k-prefix contract */
const stripK = (s: string) => s.replace(/^K(?=[A-Z]{3,}\d*$)/, '')

/** the symbol as the pack would name it (used for lookups and for the avatar label) */
export function normaliseBase(base: string): string {
  let s = String(base || '').trim().toUpperCase()
  if (!s) return ''
  s = stripVenue(s)
  const noQuote = stripQuote(s)
  const noMult = stripMultiplier(noQuote)
  const noK = stripK(noMult)
  return noK || noMult || noQuote || s
}

/**
 * Candidate tickers in the order the pack should be asked for them: the ticker
 * exactly as the venue writes it first (so `1INCH` and `1000BONK` keep their own
 * marks), then the normalised symbol, then the aliases.
 */
export function logoCandidates(base: string): string[] {
  const raw = String(base || '').trim().toUpperCase()
  if (!raw) return []
  const out: string[] = []
  const push = (v: string) => {
    if (v && !out.includes(v)) out.push(v)
  }
  push(stripVenue(raw))
  push(stripQuote(stripVenue(raw)))
  push(normaliseBase(raw))
  // a `1`-prefixed contract of a coin that has its own mark (1NEIRO → NEIRO)
  for (const c of [...out]) push(c.replace(/^1(?=[A-Z]{3,}$)/, ''))
  for (const c of [...out]) push(ALIASES[c])
  return out
}

/** the shipped file for a ticker, or null when the pack does not carry it */
export function packFile(ticker: string): { name: string; ext: 'png' | 'svg' } | null {
  const t = String(ticker || '').toUpperCase()
  if (!t) return null
  if (PNG.has(t)) return { name: t, ext: 'png' }
  if (SVG.has(t)) return { name: t, ext: 'svg' }
  return null
}

/**
 * The self-hosted mark for a base symbol, as a URL relative to the app's base
 * (so it works under the preview prefix and at the site root alike), or null
 * when the ticker has no verified mark and the letter avatar should be used.
 */
export function localMark(base: string): string | null {
  const hit = logoCandidates(base)
    .map((c) => packFile(c))
    .find(Boolean)
  if (!hit) return null
  return `${BASE_URL}logos/${hit.name}.${hit.ext}`
}

/** the pack documents these as having no verified mark — avatar, no request */
export function isDocumentedGap(base: string): boolean {
  const cands = logoCandidates(base)
  return cands.length > 0 && cands.some((c) => GAPS.has(c))
}

/** verified CoinGecko id for a ticker the pack does not carry (never matched by ticker alone) */
export function coinGeckoId(base: string): string | null {
  for (const c of logoCandidates(base)) if (CG_IDS[c]) return CG_IDS[c]
  return null
}

/** the label the letter avatar shows — the underlying symbol, not the multiplier */
export function avatarLabel(base: string): string {
  const s = normaliseBase(base)
  return s || String(base || '').trim().toUpperCase() || '??'
}
