import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  Calculator,
  Clock,
  Flame,
  Gauge,
  Info,
  Rows3,
  Rows4,
  X,
  Pin,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Waves,
  Zap,
  TriangleAlert,
} from 'lucide-react'
import {
  C,
  KIND_LABEL,
  RANK_LABEL,
  RISK_ORDER,
  apr,
  carryTone,
  fundingView,
  agoLabel,
  dexColor,
  matchesQuery,
  netOf,
  qualityOf,
  tierOf,
  rankOpportunities,
  searchHaystack,
  latestSweepAt,
  sweepBehind,
  resolveDeepLink,
  RISK_DEPTH_FLOOR,
  thinOf,
  usd,
  utcClock,
} from './lib/format'
import {
  type Route,
  closeNavigation,
  navRoute,
  closeScrollPlan,
  parseRoute,
  routeUrl,
  sameRoute,
  setupRoute,
} from './lib/route'
import { MatchesTable } from './components/MatchesTable'
import { VenueDiagnosis, VenueFundingPanel } from './components/VenueDiagnosis'
import {
  useAsset,
  useAssetSearch,
  useCrossVenue,
  useFeed,
  useLiquidations,
  canonicalDex,
  marketsForVenue,
  useMarkets,
  useNow,
  useDebounced,
  useOpportunities,
  isSearchableQuery,
  useOverview,
  usePins,
  useSetupLookup,
} from './lib/hooks'
import { Ambient } from './components/Ambient'
import { DexMatrix, UniverseHeat } from './components/DexMatrix'
const DetailDrawer = lazy(() => import('./components/DetailDrawer').then((m) => ({ default: m.DetailDrawer })))
import { SetupDrawer } from './components/SetupDrawer'
import { DetectedPanel, LiquidationTape, LiveFeed } from './components/LiveFeed'
import { FundingTable } from './components/FundingTable'
import { SectionRail, type SectionId } from './components/SectionRail'
import { OpportunityCard, type Opportunity } from './components/OpportunityCard'
import { ShareBoundary, ShareSheet } from './components/ShareCard'
const Simulator = lazy(() => import('./components/Simulator').then((m) => ({ default: m.Simulator })))
import {
  CoverageStrip,
  DexTabs,
  NoFeedPanel,
  VenueHeader,
  type Venue,
} from './components/DexTabs'
import { Chip, LiveDot, Panel, SectionTitle, Segmented, Skeleton } from './components/ui-bits'
import { AssetLogo, SurfMark, VenueLogo } from './lib/logos'

const FONT_CSS = `
:root { --ps-font: 'Banana Grotesk', 'Cabinet Grotesk', 'General Sans', 'Archivo', 'Helvetica Neue', system-ui, sans-serif; }
html, body, #root { background: #0B0E13; }
body { color: #ffffff; font-family: var(--ps-font); -webkit-font-smoothing: antialiased; }
.ps-tabular { font-variant-numeric: tabular-nums; font-feature-settings: 'tnum' 1; }
.ps-ping { animation: ps-ping 2.6s cubic-bezier(0,0,.2,1) infinite; }
@keyframes ps-ping { 0% { transform: scale(1); opacity: .55 } 70% { transform: scale(2.7); opacity: 0 } 100% { opacity: 0 } }
.ps-bloom { background: radial-gradient(circle at 30% 30%, rgba(194,244,255,.18), transparent 62%); animation: ps-bloom 26s ease-in-out infinite; filter: blur(16px); }
.ps-bloom-2 { background: radial-gradient(circle at 60% 40%, rgba(198,192,255,.16), transparent 60%); animation: ps-bloom 34s ease-in-out infinite reverse; filter: blur(16px); }
.ps-bloom-3 { background: radial-gradient(circle at 50% 50%, rgba(177,255,194,.1), transparent 62%); animation: ps-bloom 44s ease-in-out infinite; filter: blur(16px); }
@keyframes ps-bloom { 0%,100% { transform: translate3d(0,0,0) scale(1) } 50% { transform: translate3d(6%,4%,0) scale(1.14) } }
.ps-grid { background-image: linear-gradient(rgba(255,255,255,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.035) 1px, transparent 1px); background-size: 64px 64px; mask-image: radial-gradient(120% 90% at 50% 8%, #000 28%, transparent 86%); -webkit-mask-image: radial-gradient(120% 90% at 50% 8%, #000 28%, transparent 86%); }
.ps-sweep { background: linear-gradient(90deg, transparent, rgba(194,244,255,.07), rgba(198,192,255,.05), transparent); animation: ps-sweep 19s linear infinite; }
.ps-sweep-late { animation-duration: 27s; animation-delay: 7s; }
@keyframes ps-sweep { 0% { transform: translateX(-45vw) skewX(-14deg); opacity: 0 } 10% { opacity: .55 } 60% { opacity: .2 } 100% { transform: translateX(150vw) skewX(-14deg); opacity: 0 } }
.ps-feed-item { animation: ps-in .55s cubic-bezier(.16,1,.3,1) both; }
@keyframes ps-in { from { opacity: 0; transform: translateY(12px) scale(.985) } to { opacity: 1; transform: none } }
.ps-new { animation: ps-new 1.7s ease-in-out infinite; }
@keyframes ps-new { 0%,100% { opacity: 1 } 50% { opacity: .42 } }
.ps-drawer { animation: ps-drawer .45s cubic-bezier(.16,1,.3,1) both; }
@keyframes ps-drawer { from { opacity: 0; transform: translateY(20px) scale(.986) } to { opacity: 1; transform: none } }
.ps-tilt { transform-style: preserve-3d; will-change: transform; }
.ps-row { transition: background .18s ease; }
.ps-row:nth-child(odd) { background: #0F1620; }
.ps-row:nth-child(even) { background: #131C26; }
.ps-row { transition: background .18s ease, box-shadow .18s ease; }
.ps-row:hover { background: #182430 !important; box-shadow: inset 0 0 0 1px rgba(194,244,255,.14), 0 10px 26px -20px rgba(0,0,0,.9); }
.ps-row:hover .ps-cell-sticky { background: #182430; }
/* ------------------------------------------------------------ readability
   Every size below 12px was replaced in the source, so no forced overrides are
   needed here. What stays is line-height and contrast, which is what actually
   makes dense tables readable. */
[class*="text-[12px]"] { line-height: 1.35 !important; }
[class*="text-white/25"] { color: rgba(255, 255, 255, 0.45) !important; }
[class*="text-white/30"] { color: rgba(255, 255, 255, 0.5) !important; }
[class*="text-white/35"] { color: rgba(255, 255, 255, 0.55) !important; }
[class*="text-white/40"] { color: rgba(255, 255, 255, 0.62) !important; }
[class*="text-white/45"] { color: rgba(255, 255, 255, 0.68) !important; }
[class*="placeholder:text-white/25"]::placeholder { color: rgba(255, 255, 255, 0.45) !important; }

/* scroll offsets: a card or row that gets scrolled to must never land under the
   sticky control bar */
:root { --ps-bar-h: 56px; }
/* 100% browser zoom should match the 75% command-center density the board
   was designed around. Chromium's zoom property is the same transform the
   browser uses for page zoom, so layout, type, and px sizes stay aligned.
   Phones keep 1:1 — they already have their own stacking rules. */
html { scroll-padding-top: calc(var(--ps-bar-h) + 16px); }
@media (min-width: 641px) {
  html { zoom: 0.75; }
}
section, .ps-panel, tr[id], div[id] { scroll-margin-top: calc(var(--ps-bar-h) + 20px); }

/* the control bar is one row, always: it scrolls sideways instead of wrapping */
.ps-filterrow { flex-wrap: nowrap; scrollbar-width: none; }
.ps-filterrow::-webkit-scrollbar { display: none; }
.ps-filterrow > * { flex: 0 0 auto; }

/* density toggle: the same rows, tighter or roomier */
html[data-density="compact"] .ps-row td { padding-top: 7px !important; padding-bottom: 7px !important; }
html[data-density="comfortable"] .ps-row td { padding-top: 12px !important; padding-bottom: 12px !important; }
/* the toggle also breathes through the panels, so the two modes are obvious */
html[data-density="compact"] .ps-panel { padding: 12px 14px; }
html[data-density="compact"] .ps-panel { padding-top: 12px; padding-bottom: 12px; }

/* phone widths: keep every control reachable and nothing overlapping */
@media (max-width: 640px) {
  .ps-filterbar { position: static !important; }
  .ps-marquee { animation-duration: 42s; }
}

/* the sweep status line keeps one height in every state, so the board never
   jumps down under a click when a sweep turns stale */
.ps-status-slot { min-height: 44px; }
.ps-setup-focus { box-shadow: 0 0 0 2px rgba(194,244,255,.55), 0 0 34px -6px rgba(194,244,255,.45) !important; }
.ps-howto { position: fixed; z-index: 90; }
.ps-drawer { animation: ps-drawer-in .28s cubic-bezier(.16,1,.3,1) both; }
@keyframes ps-drawer-in { from { transform: translateX(24px); opacity: .4 } to { transform: none; opacity: 1 } }
.ps-status-slot > div { min-height: 44px; }

.ps-panel { transition: box-shadow .3s ease, border-color .3s ease; }
.ps-panel:hover { border-color: rgba(194,244,255,.22) !important; background-color: #16202C; box-shadow: inset 0 1px 0 rgba(255,255,255,.06), inset 0 0 46px -22px rgba(194,244,255,.34), 0 26px 54px -46px rgba(0,0,0,.95) !important; }
.ps-cell-sticky { position: sticky; z-index: 3; background: #121A24; }
.ps-sticky-col { position: sticky; z-index: 4; background: #101823; backdrop-filter: blur(6px); }
.ps-sticky .ps-sticky-col { z-index: 6; background: #0D141E; }
.ps-live-pulse { animation: ps-live 2.4s ease-in-out infinite; }
@keyframes ps-live { 0%,100% { opacity: .45; transform: scale(.9) } 50% { opacity: 1; transform: scale(1.15) } }
.ps-sticky { position: sticky; top: 0; z-index: 5; background: linear-gradient(180deg, #060A0E 72%, rgba(6,10,14,.86)); backdrop-filter: blur(10px); }
.ps-leg { border-radius: 6px; padding: 2px 6px; transition: background .18s ease, box-shadow .18s ease; }
.ps-row:hover .ps-leg-long { background: rgba(0,229,176,.14); box-shadow: inset 0 0 0 1px rgba(0,229,176,.32); }
.ps-row:hover .ps-leg-short { background: rgba(198,192,255,.14); box-shadow: inset 0 0 0 1px rgba(198,192,255,.32); }
.ps-accent { position: relative; }
.ps-accent::before { content: ''; position: absolute; left: 0; top: 10px; bottom: 10px; width: 3px; border-radius: 99px; background: linear-gradient(180deg, #c2f4ff, #00E5B0); box-shadow: 0 0 16px rgba(0,229,176,.5); }
.ps-kinetic { color: #ffffff; }
@supports ((-webkit-background-clip: text) or (background-clip: text)) {
  .ps-kinetic { background: linear-gradient(100deg, #ffffff 8%, #c2f4ff 32%, #c6c0ff 52%, #ffffff 78%); background-size: 260% 100%; -webkit-background-clip: text; background-clip: text; color: transparent; animation: ps-kinetic 9s ease-in-out infinite; }
}
@keyframes ps-kinetic { 0%,100% { background-position: 0% 50% } 50% { background-position: 100% 50% } }
@media (prefers-reduced-motion: reduce) {
  .ps-kinetic, .ps-bloom, .ps-bloom-2, .ps-bloom-3, .ps-sweep, .ps-marquee, .ps-ping, .ps-new { animation: none !important; }
}
.ps-rise { animation: ps-rise .7s cubic-bezier(.16,1,.3,1) both; }
@keyframes ps-rise { from { opacity: 0; transform: translateY(14px) } to { opacity: 1; transform: none } }
.ps-watermark { position: absolute; right: -14px; bottom: -38px; font-size: 132px; font-weight: 900; letter-spacing: -0.05em; line-height: .8; opacity: .045; pointer-events: none; user-select: none; }
.ps-marquee { animation: ps-marquee 46s linear infinite; }
.ps-marquee:hover { animation-play-state: paused; }
@keyframes ps-marquee { from { transform: translateX(0) } to { transform: translateX(-50%) } }
* { scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.2) transparent; }
::-webkit-scrollbar { width: 7px; height: 7px; }
::-webkit-scrollbar-thumb { background: rgba(255,255,255,.16); border-radius: 99px; }
::selection { background: rgba(194,244,255,.3); color: #fff; }
input[type=number]::-webkit-inner-spin-button, input[type=number]::-webkit-outer-spin-button { opacity: .22; }
`

function useFonts() {
  useEffect(() => {
    document.title = 'PerpSurf · perpetual DEX command center'
    const links = [
      'https://api.fontshare.com/v2/css?f[]=cabinet-grotesk@400,500,700,800,900&f[]=general-sans@400,500,600,700&display=swap',
      'https://fonts.googleapis.com/css2?family=Archivo:wght@400;600;700;800;900&display=swap',
    ]
    const nodes = links.map((href) => {
      const l = document.createElement('link')
      l.rel = 'stylesheet'
      l.href = href
      document.head.appendChild(l)
      return l
    })
    const style = document.createElement('style')
    style.setAttribute('data-perpsurf', 'tokens')
    style.textContent = FONT_CSS
    document.head.appendChild(style)
    return () => {
      nodes.forEach((n) => n.remove())
      style.remove()
    }
  }, [])
}

/**
 * Shown when a search matches no ranked setup. If the query names an asset we
 * know (by ticker or alias), we show that asset across every venue that lists
 * it instead of a dead end.
 */
function AssetFallback({
  query,
  markets,
  loading,
  onFocus,
  onClear,
  venue,
  setups = [],
}: {
  query: string
  markets: any[] // eslint-disable-line @typescript-eslint/no-explicit-any
  loading: boolean
  onFocus: (key: string) => void
  onClear: () => void
  venue: string | null
  /** every setup in the frozen snapshot, so we can explain why none is ranked */
  setups?: Opportunity[]
}) {
  const q = query.trim()
  // why is this asset not on the board? Answer from the frozen snapshot itself.
  const matching = setups.filter((o) => matchesQuery(o, q))
  const reasons: string[] = []
  if (matching.length) {
    const verified = matching.filter((o) => qualityOf(o).verified)
    const unprofitable = matching.filter((o) => !o.profitable)
    const unverified = matching.filter((o) => !qualityOf(o).verified)
    if (unprofitable.length && verified.length) {
      const worst = unprofitable[0]
      reasons.push(
        `setup exists but loses money after fees at the sizes we check (${(worst.metrics?.net50k?.netPct ?? 0) <= 0 ? '$50k' : '$10k'})`
      )
    }
    if (unverified.length) reasons.push(...(qualityOf(unverified[0]).reasons.slice(0, 2) || ['unverified data']))
    if (!verified.length && !unverified.length) reasons.push('no hedged pair survives the quality gate')
  } else {
    const venues = new Set(markets.map((m: any) => m.dexName))
    if (venues.size < 2) reasons.push(`only ${venues.size || 'one'} venue lists it — no cross-venue pair to trade`)
    else reasons.push('funding is too close across venues to cover fees and slippage')
  }
  if (loading && !reasons.length) reasons.push('checking every venue…')
  if (!q) {
    return (
      <Panel padding="p-6" className="flex h-full flex-col justify-center">
        <div className="text-[12px] font-bold uppercase tracking-[0.2em]" style={{ color: C.cyan }}>
          {venue ? `no setups on ${venue}` : 'no setups in this sweep'}
        </div>
        <p className="mt-2 max-w-[560px] text-[12.5px] leading-relaxed text-white/55">
          {venue
            ? `No setup from ${venue} clears fees and slippage at the sizes we check in this sweep.`
            : 'Nothing in this sweep clears the scoring bar right now. The venues are live and the engine keeps sweeping.'}
        </p>
      </Panel>
    )
  }
  return (
    <Panel padding="p-5" className="flex h-full flex-col">
      <div className="flex items-center gap-2">
        <span className="text-[12px] font-bold uppercase tracking-[0.2em]" style={{ color: C.cyan }}>
          no ranked setup for “{q}”
        </span>
        <button
          type="button"
          onClick={onClear}
          className="rounded-lg px-2.5 py-1 text-[12px] font-black uppercase tracking-[0.12em]"
          style={{ background: `${C.cyan}1a`, color: C.cyan }}
        >
          clear search
        </button>
      </div>
      <p className="mt-2 max-w-[620px] text-[12.5px] leading-relaxed text-white/55">
        {loading
          ? 'Looking the asset up across every venue…'
          : markets.length
            ? 'The asset is listed — here is what each venue is doing with it, and why it is not on the ranked board.'
            : 'No venue in the roster lists this market, and no setup matches the name either.'}
      </p>
      {!loading && markets.length ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-bold uppercase tracking-[0.14em] text-white/40">why not ranked</span>
          {reasons.map((r) => (
            <span
              key={r}
              className="rounded-lg px-2.5 py-[4px] text-[12px] leading-tight"
              style={{ background: 'rgba(232,196,138,0.12)', color: C.warn, boxShadow: 'inset 0 0 0 1px rgba(232,196,138,0.32)' }}
            >
              {r}
            </span>
          ))}
        </div>
      ) : null}
      {markets.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {markets.slice(0, 10).map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => onFocus(m.key)}
              className="flex items-center gap-2.5 rounded-xl border-2 px-3 py-2 text-left transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: 'rgba(255,255,255,0.12)' }}
            >
              <VenueLogo id={m.dex} name={m.dexName} size={20} />
              <span className="min-w-0">
                <span className="block truncate text-[12.5px] font-black uppercase tracking-[0.06em]">{m.dexName}</span>
                <span className="ps-tabular text-[12px] text-white/55">
                  {fundingView(m).ratePct === null
                    ? 'no funding feed'
                    : `${fundingView(m).rateLabel} ${fundingView(m).intervalLabel}`}
                  {m.vol24h ? ` · ${usd(m.vol24h)} vol` : ''}
                  {m.oiUsd ? ` · ${usd(m.oiUsd)} OI` : ''}
                </span>
                <span className="ps-tabular block text-[12px] text-white/40">
                  {m.fundingApr !== null && m.fundingApr !== undefined ? `${apr(m.fundingApr, 1)} apr` : ''}
                  {m.intervalHours ? '' : ' · interval not published'}
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </Panel>
  )
}

/**
 * "Outliers (unhedged)" — single-leg funding outliers live here, never on the
 * hedged Real edge board. One leg means one-sided exposure, so they are labelled
 * as such instead of being ranked next to a delta-neutral pair.
 */
/**
 * The vocabulary, in one place. Every term the board prints — Real edge,
 * verified, unverified, net after fees — is defined here so a new reader can
 * tell what a number is claiming.
 */
function HowToRead() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  const rows: { term: string; tone: string; text: string }[] = [
    {
      term: 'real edge / day',
      tone: C.green,
      text: 'what the position actually earns per day after fees and slippage at the shown size, measured on live books. The default board is sorted by this, best first — it is the only number that decides the order.',
    },
    {
      term: 'net after fees',
      tone: C.cyan,
      text: 'funding collected minus both legs\u2019 taker fees and the slippage to get in and out. Shown as a percentage over the hold AND as an annualised APR — the two are labelled separately and never blended.',
    },
    {
      term: 'verified',
      tone: C.pos,
      text: 'every leg publishes real funding within 300% APR, AND we measured at least $25k of order book on every leg at the size you see. Verified setups are the only ones allowed on the Real edge board.',
    },
    {
      term: 'unverified / thin',
      tone: C.warn,
      text: 'a leg has no measured book (or the venue publishes none), the funding looks wrong, or the two venues disagree on price by more than 20%. Still listed, with the reason, never ranked.',
    },
    {
      term: 'unprofitable at $50k',
      tone: C.neg,
      text: 'measured on the live books, the trade loses money at $50k per leg — the book is too thin to carry that size. The same verdict appears on the card, the drawer, the spreads table and in the copied plan.',
    },
    {
      term: 'one-shot gap',
      tone: C.purple,
      text: 'a price difference between venues, not a yield. It is quoted as a single net percentage if the gap closes, and never annualised — a gap that big is usually a data problem, not free money.',
    },
  ]
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.14em] transition-all duration-300 hover:-translate-y-[2px]"
        style={{
          borderColor: open ? `${C.cyan}66` : 'rgba(255,255,255,0.12)',
          color: open ? C.cyan : 'rgba(255,255,255,0.6)',
          background: open ? `${C.cyan}12` : 'transparent',
        }}
        aria-expanded={open}
      >
        <Info size={12} /> how to read this
      </button>
      {open ? (
        <>
          {/* the panel used to be clipped by the sticky header; it is now pinned
              below the header, scrollable, and closable from anywhere */}
          <button
            type="button"
            aria-label="close how to read this"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[85] cursor-default bg-black/50"
          />
          <div
            role="dialog"
            aria-label="how to read this board"
            className="ps-howto flex max-h-[80vh] flex-col overflow-hidden rounded-3xl border-2 shadow-[0_28px_70px_rgba(0,0,0,0.75)]"
            style={{
              borderColor: C.border,
              background: '#0B0E13',
              top: 'calc(var(--ps-header-h, 64px) + 10px)',
              left: 'clamp(8px, 2vw, 24px)',
              right: 'clamp(8px, 2vw, 24px)',
              maxWidth: 620,
              marginLeft: 'auto',
            }}
          >
            <div
              className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3"
              style={{ borderColor: 'rgba(255,255,255,0.08)' }}
            >
              <span className="text-[13px] font-black uppercase tracking-[0.14em] text-white/85">
                how to read this board
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex items-center gap-1.5 rounded-lg border-2 px-2.5 py-1.5 text-[12px] font-black uppercase tracking-[0.1em] transition-colors duration-200"
                style={{ borderColor: `${C.cyan}66`, color: C.cyan }}
                title="close (Esc)"
              >
                <X size={13} /> close
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-4">
              {rows.map((r) => (
                <div key={r.term} className="flex flex-col gap-1 rounded-2xl border p-3" style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
                  <span className="text-[12px] font-black uppercase tracking-[0.12em]" style={{ color: r.tone }}>
                    {r.term}
                  </span>
                  <span className="text-[12px] leading-relaxed text-white/70">{r.text}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}

/**
 * Basis dislocations. A venue's mark drifting away from its oracle is a real,
 * measured thing — but it is a one-shot price gap, not a yield: there is no
 * funding to collect and no breakeven. They used to sit in the ranked list
 * showing "0.0% net APR", which made the top of the board look like free money
 * where there was none. They now live here, below the board, clearly labelled.
 */
function SignalSection({
  rows,
  total,
  onSelect,
  onSimulate,
  onShare,
  focusKey,
}: {
  rows: Opportunity[]
  total: number
  onSelect: (key: string) => void
  onSimulate: (key: string) => void
  onShare: (opp: Opportunity) => void
  focusKey?: string | null
}) {
  const PAGE = 6
  const [shown, setShown] = useState(PAGE)
  useEffect(() => setShown(PAGE), [total])
  const visible = rows.slice(0, shown)
  return (
    <section
      className="rounded-3xl border-2 p-4 sm:p-5"
      style={{ borderColor: 'rgba(198,192,255,0.26)', background: 'rgba(198,192,255,0.04)' }}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span
          className="rounded-full border-2 px-3 py-1 text-[12px] font-black uppercase tracking-[0.16em]"
          style={{ borderColor: `${C.purple}66`, color: C.purple, background: `${C.purple}12` }}
        >
          basis dislocations, not yield
        </span>
        <span className="text-[12px] text-white/55">
          {rows.length} of {total} in this sweep · one-shot price gaps between a venue and its oracle — no funding to
          collect, so they are never ranked against real net-positive setups
        </span>
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {visible.map((o) => (
          <OpportunityCard
            key={o.key}
            opp={o}
            variant="compact"
            highlight={!!focusKey && o.key === focusKey}
            onSelect={() => onSelect(o.key)}
            onSimulate={() => onSimulate(o.key)}
            onShare={() => onShare(o)}
          />
        ))}
      </div>
      {rows.length > shown ? (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mt-3 w-full rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em]"
          style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.7)' }}
        >
          show {Math.min(PAGE, rows.length - shown)} more
        </button>
      ) : null}
      {shown > PAGE ? (
        <button
          type="button"
          onClick={() => setShown(PAGE)}
          className="mt-2 w-full rounded-2xl border px-3 py-2 text-[12px] font-bold uppercase tracking-[0.12em] text-white/40"
          style={{ borderColor: 'rgba(255,255,255,0.08)' }}
        >
          collapse
        </button>
      ) : null}
    </section>
  )
}

function OutlierSection({
  rows,
  total,
  onSelect,
  onSimulate,
}: {
  rows: Opportunity[]
  total: number
  onSelect: (key: string) => void
  onSimulate: (key: string) => void
}) {
  const PAGE = 9
  const [shown, setShown] = useState(PAGE)
  useEffect(() => setShown(PAGE), [total])
  const visible = rows.slice(0, shown)
  return (
    <section
      className="rounded-3xl border-2 p-4 sm:p-5"
      style={{ borderColor: 'rgba(255,217,160,0.26)', background: 'rgba(255,217,160,0.04)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className="mt-[2px] flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
            style={{ background: 'rgba(255,217,160,0.16)', color: '#ffd9a0' }}
          >
            <Flame size={16} />
          </span>
          <div>
            <h2 className="text-[16px] font-black uppercase tracking-[0.12em] text-white">
              {rows.length} outlier{rows.length === 1 ? '' : 's'} (unhedged)
              {rows.length !== total ? <span className="text-white/40"> · {total} in this sweep</span> : null}
            </h2>
            <p className="mt-1 max-w-[76ch] text-[12px] leading-relaxed text-white/55">
              one venue, one side of the book, no hedge on the other leg. Kept out of the Real edge board on purpose:
              the carry is real, the price risk is not hedged away.
            </p>
          </div>
        </div>
        {rows.length > shown ? (
          <button
            type="button"
            onClick={() => setShown((v) => v + PAGE)}
            className="rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
            style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.7)' }}
          >
            show {Math.min(PAGE, rows.length - shown)} more
          </button>
        ) : null}
      </div>

      {!rows.length ? (
        <p className="mt-4 rounded-2xl border-2 border-white/[0.08] px-4 py-3 text-[12px] leading-relaxed text-white/50">
          {total === 0
            ? 'No single-leg outliers in this sweep — every venue is funding close to its own history.'
            : `${total} outlier${total === 1 ? '' : 's'} in this sweep, none matching the current filters.`}
        </p>
      ) : (
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((o) => {
            const q = qualityOf(o)
            const m = o.metrics || {}
            const leg = (o.legs || [])[0]
            return (
              <div
                key={o.key}
                className="flex flex-col gap-2.5 rounded-2xl border-2 p-3.5 transition-all duration-300 hover:-translate-y-[2px]"
                style={{ borderColor: 'rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.02)' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <AssetLogo base={o.base} size={26} />
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-black uppercase tracking-[0.04em]">{o.base}</div>
                      <div className="text-[12px] uppercase tracking-[0.1em] text-white/45">
                        {leg?.dexName ?? '—'} · {leg?.side === 'short' ? 'short the payer' : 'long the receiver'}
                      </div>
                    </div>
                  </div>
                  <span
                    className="rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                    style={{ background: 'rgba(255,217,160,0.16)', color: '#ffd9a0', boxShadow: 'inset 0 0 0 1px rgba(255,217,160,0.36)' }}
                  >
                    unhedged
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span className="rounded-md px-2 py-[3px] text-[12px] text-white/60" style={{ background: 'rgba(255,255,255,0.05)' }}>
                    {q.verified ? 'verified data' : (q.reasons[0] || 'unverified data')}
                  </span>
                  {o.unprofitable50k ? (
                    <span className="rounded-md px-2 py-[3px] text-[12px]" style={{ background: 'rgba(255,124,143,0.16)', color: C.neg }}>
                      unprofitable at $50k
                    </span>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-2 border-t border-white/[0.07] pt-2.5">
                  <div className="flex flex-col">
                    <span className="text-[12px] uppercase tracking-[0.1em] text-white/40">net edge / day</span>
                    <span className="ps-tabular text-[13px] font-black" style={{ color: carryTone(m.realEdgePerDay ?? 0) }}>
                      {(((m.realEdgePerDay as number) ?? 0) * 100).toFixed(3)}%
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[12px] uppercase tracking-[0.1em] text-white/40">breakeven</span>
                    <span className="ps-tabular text-[13px] font-black text-white/75">
                      {m.breakevenHours ? `${Math.round(m.breakevenHours as number)}h` : '—'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelect(o.key)}
                    className="flex-1 rounded-xl border-2 px-2.5 py-1.5 text-[12px] font-black uppercase tracking-[0.1em] transition-all duration-300 hover:-translate-y-[1px]"
                    style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.75)' }}
                  >
                    inspect
                  </button>
                  <button
                    type="button"
                    onClick={() => onSimulate(o.key)}
                    className="flex-1 rounded-xl border-2 px-2.5 py-1.5 text-[12px] font-black uppercase tracking-[0.1em] transition-all duration-300 hover:-translate-y-[1px]"
                    style={{ borderColor: `${C.cyan}55`, color: C.cyan }}
                  >
                    simulate
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

/**
 * The "Unverified / thin" list. These setups are deliberately kept out of TOP,
 * Hottest and the default rankings — each one shows exactly why it is here.
 */
/**
 * A count that must never flash 0 while its data is in flight. It keeps the last
 * number it saw, so a loading or refetching panel shows the previous value (or a
 * skeleton on a cold start) instead of a wrong zero. The badge and the page read
 * the same array — this only decides what to print while it is arriving.
 */
function useSteadyCount(value: number | null | undefined): {
  count: number | null
  ready: boolean
  set: (n: number) => void
} {
  const [last, setLast] = useState<number | null>(typeof value === 'number' && Number.isFinite(value) ? value : null)
  const set = useCallback((n: number) => {
    if (Number.isFinite(n)) setLast((prev) => (prev === n ? prev : n))
  }, [])
  useEffect(() => {
    if (typeof value === 'number' && Number.isFinite(value)) setLast(value)
  }, [value])
  return { count: last, ready: last !== null, set }
}

function UnverifiedSection({
  rows,
  total,
  showAll,
  onSelect,
  onSimulate,
}: {
  rows: Opportunity[]
  total: number
  showAll: boolean
  onSelect: (key: string) => void
  onSimulate: (key: string) => void
}) {
  const PAGE = 12
  const [shown, setShown] = useState(PAGE)
  /**
   * Collapsed by default: the board is the answer, and this is the explanation.
   * The header's "unverified" toggle opens it for anyone who wants the detail.
   */
  const [open, setOpen] = useState(showAll)
  useEffect(() => setShown(PAGE), [total])
  useEffect(() => setOpen(showAll), [showAll])
  const visible = open ? rows.slice(0, shown) : []
  /**
   * Why these rows are held back, counted from the same array the section lists.
   * The heading names the rules; this says which rule caught how many, so the
   * dominant cause in this sweep is never a mystery.
   */
  const reasons = useMemo(() => {
    const buckets: { label: string; n: number }[] = [
      { label: 'quote-driven leg, no order book', n: 0 },
      { label: 'no book read on a leg', n: 0 },
      { label: 'book under $10k', n: 0 },
      { label: 'leg over 300% APR', n: 0 },
      { label: 'net under the 0.5% floor', n: 0 },
      { label: 'wider than the 20% price-gap cap', n: 0 },
      { label: 'other', n: 0 },
    ]
    for (const o of rows) {
      const r = String((o as any).tierReason || '')
      if (/quote-driven/.test(r)) buckets[0].n += 1
      else if (/no order book read/.test(r)) buckets[1].n += 1
      else if (r.startsWith('depth ')) buckets[2].n += 1
      else if (r.startsWith('leg ')) buckets[3].n += 1
      else if (r.startsWith('net ')) buckets[4].n += 1
      else if (/price gap|20%/.test(r)) buckets[5].n += 1
      else buckets[6].n += 1
    }
    return buckets.filter((b) => b.n > 0)
  }, [rows])
  return (
    <section className="rounded-3xl border-2 p-4 sm:p-5" style={{ borderColor: 'rgba(255,124,143,0.28)', background: 'rgba(255,124,143,0.045)' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-[2px] flex h-8 w-8 shrink-0 items-center justify-center rounded-xl" style={{ background: 'rgba(255,124,143,0.16)', color: C.neg }}>
            <TriangleAlert size={16} />
          </span>
          <div>
            <h2 className="text-[16px] font-black uppercase tracking-[0.12em] text-white">
              Not ranked: unprofitable, extreme or too thin
              <span className="text-white/45">
                {' '}· {rows.length} setup{rows.length === 1 ? '' : 's'}
                {rows.length !== total ? ` of ${total} in this sweep` : ''}
              </span>
            </h2>
            <p className="mt-1 max-w-[70ch] text-[12px] leading-relaxed text-white/55">
              every setup the board refuses to rank, each with its own reason: the carry does not clear 0.5% APR at
              $10k per leg after fees and slippage, a leg funds above 300% APR, a book we measured holds under $10k, or
              a leg&rsquo;s venue publishes no order book at all. Nothing here is ever ranked above a real opportunity.
            </p>
            <p className="mt-1.5 max-w-[70ch] text-[12px] leading-relaxed text-white/40">
              single-leg outliers and basis dislocations are not failures of this gate — they are different trades, and
              they keep their own sections above.
            </p>
            {reasons.length ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {reasons.map((b) => (
                  <span
                    key={b.label}
                    className="rounded-lg border px-2 py-[3px] text-[12px] font-bold uppercase tracking-[0.1em]"
                    style={{ borderColor: 'rgba(255,124,143,0.28)', color: 'rgba(255,255,255,0.6)' }}
                  >
                    {b.n} · {b.label}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rows.length > shown ? (
            <button
              type="button"
              onClick={() => setShown((v) => v + PAGE)}
              className="rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.7)' }}
            >
              show {Math.min(PAGE, rows.length - shown)} more
            </button>
          ) : null}
          {shown > PAGE ? (
            <button
              type="button"
              onClick={() => setShown(PAGE)}
              className="rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.7)' }}
            >
              collapse
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
            style={{
              borderColor: showAll ? `${C.neg}aa` : 'rgba(255,255,255,0.14)',
              color: showAll ? C.neg : 'rgba(255,255,255,0.7)',
              background: showAll ? 'rgba(255,124,143,0.12)' : 'transparent',
            }}
          >
            {open ? 'hide this list' : `show ${total} not-ranked setup${total === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>

      {!rows.length ? (
        <p className="mt-4 rounded-2xl border-2 border-white/[0.08] px-4 py-3 text-[12px] leading-relaxed text-white/50">
          {total === 0
            ? 'Nothing is held back right now — every setup in this sweep clears fees at $10k, keeps its funding under 300% APR and rests on a book we measured above $10k.'
            : `${total} setup${total === 1 ? '' : 's'} in this sweep are held back, but none match the filters you have on. Clear a filter to see them.`}
        </p>
      ) : (
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((o) => {
            const q = qualityOf(o)
            const net = netOf(o)
            return (
              <div
                key={o.key}
                className="flex flex-col gap-2.5 rounded-2xl border-2 p-3.5 transition-all duration-300 hover:-translate-y-[2px]"
                style={{ borderColor: 'rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.02)' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <AssetLogo base={o.base} size={26} />
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-black uppercase tracking-[0.04em]">{o.base}</div>
                      <div className="text-[12px] uppercase tracking-[0.1em] text-white/40">
                        {o.kindLabel || KIND_LABEL[o.kind] || o.kind}
                      </div>
                    </div>
                  </div>
                  <span
                    className="rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                    style={{ background: 'rgba(255,124,143,0.16)', color: C.neg, boxShadow: 'inset 0 0 0 1px rgba(255,124,143,0.4)' }}
                  >
                    unverified
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(q.reasons.length ? q.reasons : ['not enough data to rank']).slice(0, 2).map((r) => (
                    <span key={r} className="rounded-md px-2 py-[3px] text-[12px] text-white/60" style={{ background: 'rgba(255,255,255,0.05)' }}>
                      {r}
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2.5">
                  <span className="text-[12px] uppercase tracking-[0.1em] text-white/40">
                    {net.value === null ? 'no tradable net' : net.kind === 'one-shot' ? 'one-shot net' : 'net apr'}
                  </span>
                  <span className="ps-tabular text-[13px] font-black" style={{ color: net.value === null ? 'rgba(255,255,255,0.4)' : carryTone(net.value) }}>
                    {net.value === null ? 'unverified' : net.kind === 'one-shot' ? `${(net.value * 100).toFixed(2)}%` : apr(net.value, 1)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelect(o.key)}
                    className="flex-1 rounded-xl border-2 px-2.5 py-1.5 text-[12px] font-black uppercase tracking-[0.1em] transition-all duration-300 hover:-translate-y-[1px]"
                    style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.75)' }}
                  >
                    inspect
                  </button>
                  <button
                    type="button"
                    onClick={() => onSimulate(o.key)}
                    className="flex-1 rounded-xl border-2 px-2.5 py-1.5 text-[12px] font-black uppercase tracking-[0.1em] transition-all duration-300 hover:-translate-y-[1px]"
                    style={{ borderColor: `${C.cyan}55`, color: C.cyan }}
                  >
                    simulate
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

const REQUESTED_VENUE_COUNT = 18

function ClockChip() {
  const now = useNow(1000)
  return (
    <div className="hidden items-center gap-2 rounded-2xl border-2 border-white/[0.1] px-3 py-2 lg:flex">
      <span className="ps-tabular text-[12px] font-black tracking-[0.1em]">{utcClock(now)}</span>
      <span className="text-[12px] uppercase tracking-[0.16em] text-white/40">next funding in</span>
      <span className="ps-tabular text-[12px] font-black" style={{ color: C.green }}>
        {String(59 - now.getUTCMinutes()).padStart(2, '0')}:{String(59 - now.getUTCSeconds()).padStart(2, '0')}
      </span>
    </div>
  )
}

export default function App() {
  useFonts()

  const [kinds, setKinds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  // the box is instant for the user and debounced for the network: 400ms after
  // the last keystroke, so typing "spacex" is one request, not six
  const searchQuery = useDebounced(query, 400)
  const [minApy, setMinApy] = useState(0)
  const [maxRisk, setMaxRisk] = useState<string | null>(null)
  const [sort, setSort] = useState('edge')
  /**
   * The spreads table's own controls live here rather than inside the table.
   * The sidebar badge has to be right on every view — including the views where
   * the table is not mounted at all — and the only honest source for "N pairs
   * live" is the array the table renders. It used to report its count upward
   * only while it was on screen, so the badge was stale everywhere else.
   */
  const [spreadsSort, setSpreadsSort] = useState('score')
  const [spreadsQuery, setSpreadsQuery] = useState('')
  const [spreadsMinNet, setSpreadsMinNet] = useState(0)
  const [spreadsDeepOnly, setSpreadsDeepOnly] = useState(false)
  const [spreadsUnverified, setSpreadsUnverified] = useState(false)
  const [marketSort, setMarketSort] = useState('vol24h')

  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [shareOpp, setShareOpp] = useState<Opportunity | null>(null)
  const [deepLinkOpp, setDeepLinkOpp] = useState<Opportunity | null>(null)
  const [deepLinkNotice, setDeepLinkNotice] = useState<string | null>(null)
  const [showFilters, setShowFilters] = useState(false)
  // unprofitable and unverified setups are opt-in: by default the board only
  // ranks trades that clear their costs on data we trust
  const [showUnprofitable, setShowUnprofitable] = useState(
    () => localStorage.getItem('ps-show-unprofitable') === '1'
  )
  const [showUnverified, setShowUnverified] = useState(() => localStorage.getItem('ps-show-unverified') === '1')
  useEffect(() => {
    localStorage.setItem('ps-show-unprofitable', showUnprofitable ? '1' : '0')
    localStorage.setItem('ps-show-unverified', showUnverified ? '1' : '0')
  }, [showUnprofitable, showUnverified])
  /**
   * One route object, mirrored from the address bar and pushed back to it. Every
   * navigation — a sidebar page, the logo, a venue tab, a setup — is a history
   * entry, so Back and Forward always agree with what is on screen.
   */
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.search))
  const routeRef = useRef(route)
  routeRef.current = route
  /** a setup we opened ourselves can be closed with Back; a linked one cannot */
  const openedInApp = useRef(false)
  const navigate = useCallback((next: Route, mode: 'push' | 'replace' = 'push') => {
    try {
      const url = routeUrl(next, window.location.href)
      if (mode === 'replace') window.history.replaceState(null, '', url)
      else window.history.pushState({ ps: true }, '', url)
    } catch {
      /* a sandboxed frame — the in-memory route still moves the view */
    }
    setRoute(next)
  }, [])
  useEffect(() => {
    const onPop = () => {
      // Back or Forward moved the address bar: the view follows the URL, never
      // the other way round
      openedInApp.current = false
      setRoute(parseRoute(window.location.search))
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const section = route.section
  const activeVenue = route.dex || 'all'
  // The setup in the URL is the setup on screen: a shared link opens it, and
  // closing it is a navigation, not a state flag.
  const deepLinkKey = route.setup
  const selectedOpp = route.setup || null
  const setSection = useCallback(
    (id: SectionId) => navigate(navRoute(routeRef.current, { section: id })),
    [navigate]
  )
  const setActiveVenue = useCallback(
    (id: string) => navigate(navRoute(routeRef.current, { dex: id === 'all' ? '' : id })),
    [navigate]
  )
  const [density, setDensity] = useState<'compact' | 'comfortable'>(
    () => (localStorage.getItem('ps-density') as 'compact' | 'comfortable') || 'comfortable'
  )
  useEffect(() => {
    document.documentElement.setAttribute('data-density', density)
    localStorage.setItem('ps-density', density)
  }, [density])

  // the tab bar is the venue control: 'all' shows every live venue at once
  const activeDexes = useMemo(() => (activeVenue === 'all' ? [] : [activeVenue]), [activeVenue])

  // The sweep is fetched once, scoped only by venue. Type / net-APR / risk /
  // search filters and the ranking are applied below, so the pill counts, the
  // sidebar badge, the table heading and the results all read the same array.
  const sweep = useMemo(
    () => ({
      kind: [] as string[],
      dexes: activeDexes,
      q: '',
      minApy: 0,
      maxRisk: null,
      sort: 'rank',
      fullPool: true,
    }),
    [activeDexes]
  )

  const detailKey = useMemo(() => focusKey, [focusKey])

  const overview = useOverview()
  const boardReady = Boolean(overview.data?.venues?.length)
  const opportunities = useOpportunities({ ...sweep, enabled: boardReady })
  const markets = useMarkets({ dexes: activeDexes, q: searchQuery, sort: marketSort, minVol: 0, enabled: boardReady })
  // the venue tab's own market list, so a venue with no setups still shows its
  // funding instead of an empty panel. Bound to the live payload (by dex), not
  // a side cache keyed on `scope` — that cache stayed empty forever whenever
  // the key and the tab id disagreed, which painted an infinite skeleton.
  const venueMarketsQuery = useMarkets({
    dexes: activeVenue && activeVenue !== 'all' ? [activeVenue] : [],
    q: '',
    sort: 'vol24h',
    minVol: 0,
    enabled: boardReady && Boolean(activeVenue && activeVenue !== 'all'),
  })
  const venueMarkets = useMemo(() => {
    const dedicated = marketsForVenue(venueMarketsQuery.data, activeVenue)
    if (dedicated.length) return dedicated
    return marketsForVenue(markets.data, activeVenue)
  }, [activeVenue, venueMarketsQuery.data, markets.data])
  /** true only while this venue's live list is in flight and we have no rows yet */
  const venueMarketsPending = Boolean(
    activeVenue !== 'all' &&
      !venueMarkets.length &&
      !venueMarketsQuery.isError &&
      (venueMarketsQuery.isPending ||
        venueMarketsQuery.isFetching ||
        venueMarketsQuery.data?.warming ||
        (markets.isFetching && !markets.data?.items?.length))
  )
  const venueMarketsFailed = Boolean(
    activeVenue !== 'all' && !venueMarkets.length && venueMarketsQuery.isError && !venueMarketsQuery.isFetching
  )
  const feed = useFeed(boardReady)
  const pins = usePins()
  const liquidations = useLiquidations('BTC', boardReady)
  const crossVenue = useCrossVenue({ limit: 200, enabled: boardReady })
  const asset = useAsset(detailKey)
  // when a search finds no setup, we still show the asset across venues rather
  // than an empty screen — "spacex" must always land somewhere useful
  const assetSearch = useAssetSearch(searchQuery)

  // ------------------------------------------------------------- the boards
  // One frozen array PER VENUE SCOPE, filled from one sweep at a time. A venue
  // tab is a lookup, not a request: the rows are already in memory, so tapping a
  // tab paints that venue's board immediately and the next sweep swaps it in
  // atomically. A venue we have never seen shows its own skeleton — never the
  // previous venue's numbers, never the global "first sweep" notice.
  type Board = {
    items: Opportunity[]
    at: number
    generatedAt: number
    stale?: boolean
    /** a newer sweep is waiting behind "new sweep available — refresh" */
    pending?: Board
    pendingAt?: number
    /** when the sweep behind these rows finished — the only age we ever print */
    builtAt: number
    lastError?: string | null
    /** rows lifted from the all-venues sweep before this venue's own fetch lands */
    derived?: boolean
  }
  const [boards, setBoards] = useState<Record<string, Board>>({})
  const scopeKey = activeDexes.join(',') || 'all'
  /**
   * The markets list for the current scope, filed by the scope the payload
   * itself declares — so the funding matrix and the heat map can never show one
   * venue's markets under another venue's tab while a fetch is in flight.
   */
  const [marketsByScope, setMarketsByScope] = useState<Record<string, any[]>>({})
  /**
   * How many of this scope's markets actually publish a funding rate. The venue
   * badge used to print the raw market count, which is a different (larger)
   * number — variational lists 584 markets and funds 566 of them.
   */
  const [fundingByScope, setFundingByScope] = useState<Record<string, number>>({})
  useEffect(() => {
    const data = markets.data
    if (!data?.items?.length) return
    const scope = String(data.scope || scopeKey)
    setMarketsByScope((prev) => (prev[scope] === data.items ? prev : { ...prev, [scope]: data.items }))
    const withFunding = Number(data.marketCounts?.withFunding)
    if (Number.isFinite(withFunding)) {
      setFundingByScope((prev) => (prev[scope] === withFunding ? prev : { ...prev, [scope]: withFunding }))
    }
  }, [markets.data, scopeKey])
  const marketsItems = useMemo(() => {
    const data = markets.data
    const items = Array.isArray(data?.items) ? data.items : []
    if (items.length) {
      const dataScope = String(data.scope || scopeKey)
      if (dataScope === scopeKey || (dataScope === 'all' && scopeKey === 'all')) return items
      if (scopeKey !== 'all') {
        const want = canonicalDex(scopeKey)
        const matched = items.filter((m: any) => canonicalDex(m.dex) === want)
        if (matched.length) return matched
      }
    }
    return marketsByScope[scopeKey] || []
  }, [markets.data, scopeKey, marketsByScope])
  // fall back to the rows we hold if the payload did not carry the breakdown
  const fundingCovered = fundingByScope[scopeKey] ?? marketsItems.filter((m: any) => m.funding8h !== null && m.funding8h !== undefined).length
  /** the venue's funded-market count, kept steady while a switch is in flight */
  const fundingSteady = useSteadyCount(fundingByScope[scopeKey])
  const fundingCount = fundingSteady.count ?? fundingCovered
  const fundingReady = fundingSteady.ready || marketsItems.length > 0


  const stamp = opportunities.dataUpdatedAt
  // "has this session ever shown a board?" — state, not a ref, because the
  // ticker, the notices and the skeletons all change when it flips
  const [hadBoard, setHadBoard] = useState(false)
  useEffect(() => {
    const data = opportunities.data
    if (!data) return
    const fresh = (data.items || []) as Opportunity[]
    const warming = !!data.warming
    // the payload says which scope it describes; while a tab switch is in
    // flight the query still holds the previous scope's data, and that must
    // never be filed under the new venue
    const dataScope: string = data.scope || scopeKey
    if (fresh.length) setHadBoard(true)
    setBoards((prev) => {
      const existing = prev[dataScope]
      if (warming) {
        // the server is still building the next sweep — keep what is on screen.
        // A slice of the sweep we already hold is current, not stale; only an
        // old board is called stale.
        if (!existing) return prev
        const age = Date.now() - (existing.builtAt || existing.at || 0)
        return {
          ...prev,
          [dataScope]: {
            ...existing,
            stale: existing.stale || age > 90_000,
            lastError: data.lastError || existing.lastError || null,
          },
        }
      }
      if (!fresh.length && existing?.items.length) {
        // a failed or empty sweep never replaces a good board
        return { ...prev, [dataScope]: { ...existing, stale: true, lastError: data.lastError || null } }
      }
      const builtAt = !warming && fresh.length ? Number(data.builtAt) || Number(data.generatedAt) * 1000 || Date.now() : existing?.builtAt || 0
      const incoming = {
        items: fresh,
        at: Date.now(),
        generatedAt: Number(data.generatedAt) || 0,
        stale: !!data.stale || warming,
        builtAt,
        lastError: data.lastError || null,
      }
      // The board is frozen on purpose: card, drawer, copy plan and simulator all
      // read one sweep, so a new sweep never rewrites numbers under the reader.
      // It is offered behind "new sweep available — refresh" instead.
      const isNewSweep =
        !!existing &&
        existing.items.length > 0 &&
        builtAt > 0 &&
        (existing.builtAt || 0) > 0 &&
        builtAt > (existing.builtAt || 0) &&
        fresh.length > 0
      const boardAge = existing ? Date.now() - (existing.builtAt || existing.at || 0) : 0
      if (isNewSweep && !existing.stale && boardAge < 10 * 60_000) {
        return {
          ...prev,
          [dataScope]: { ...existing, pending: incoming, pendingAt: Date.now() },
        }
      }
      const next: Record<string, Board> = { ...prev, [dataScope]: incoming }
      // The all-venues sweep already contains every venue's rows — file them
      // under each venue so the very first tab switch is instant.
      if (dataScope === 'all' && fresh.length) {
        const byVenue = new Map<string, Opportunity[]>()
        for (const o of fresh) {
          for (const d of o.dexes || []) {
            if (!byVenue.has(d)) byVenue.set(d, [])
            byVenue.get(d)!.push(o)
          }
        }
        for (const [dex, rows] of byVenue) {
          const own = prev[dex]
          // a venue's own fetch is authoritative while it is at least as fresh;
          // an older one is replaced by the slice of the sweep on screen, so the
          // All board is never behind a tab
          if (own && !own.derived && (own.builtAt || 0) >= builtAt) continue
          next[dex] = {
            items: rows,
            at: Date.now(),
            generatedAt: Number(data.generatedAt) || 0,
            // straight out of the sweep that is on screen: current, not stale
            stale: !!data.stale,
            builtAt,
            lastError: null,
            derived: true,
          }
          const held = prev[dex]
          if (held && !held.derived && held.items.length && builtAt > (held.builtAt || 0)) {
            // the venue tab is showing its own sweep — that one is frozen too
            next[dex] = { ...held, pending: next[dex], pendingAt: Date.now() }
          }
        }
      }
      return next
    })
  }, [stamp, opportunities.data, scopeKey])

  const EMPTY_BOARD: Board = { items: [], at: 0, generatedAt: 0, builtAt: 0, stale: false, lastError: null }
  const snapshot = boards[scopeKey] || EMPTY_BOARD
  /** the sweep waiting behind the refresh button, if one has landed */
  const pendingSweep = snapshot.pending
  /**
   * One sweep clock for every view. The All board and the venue tabs share the
   * same sweeps, so they are compared against the newest one the client holds —
   * the All board can never quietly be older than a tab, and the "newer sweep"
   * line prints the same age wherever you are standing.
   */
  const latestAt = useMemo(() => latestSweepAt(boards), [boards])
  const behindMs = sweepBehind(snapshot, latestAt)
  const newerSweep = behindMs > 5_000
  /**
   * Apply every waiting sweep at once, then re-derive the venue boards from the
   * fresh all-venues sweep — so All and the tabs move to the same sweep together
   * instead of one of them staying a sweep behind.
   */
  const applyPendingSweep = useCallback(() => {
    setBoards((prev) => {
      const next: Record<string, Board> = {}
      for (const [scope, board] of Object.entries(prev)) next[scope] = board.pending ? { ...board.pending } : board
      const all = next.all
      if (all && all.items.length) {
        const byVenue = new Map<string, Opportunity[]>()
        for (const o of all.items) for (const d of o.dexes || []) {
          if (!byVenue.has(d)) byVenue.set(d, [])
          byVenue.get(d)!.push(o)
        }
        for (const [dex, rows] of byVenue) {
          const held = next[dex]
          if (held && (held.builtAt || 0) >= (all.builtAt || 0)) continue
          next[dex] = {
            items: rows,
            at: Date.now(),
            generatedAt: all.generatedAt,
            stale: !!all.stale,
            builtAt: all.builtAt,
            lastError: null,
            derived: true,
          }
        }
      }
      return next
    })
  }, [])
  const items: Opportunity[] = snapshot.items
  /** true only when this scope has nothing cached at all — the one case that earns a skeleton */
  const boardLoading = !snapshot.items.length && !hadBoard
  const boardPending = !snapshot.items.length
  /** true once this scope's own sweep has landed (not a slice of the all-venues one) */
  const venueSettled = !!boards[scopeKey] && !boards[scopeKey].derived && boards[scopeKey].at > 0

  // ---------------------------------------------------------------- live view
  // The engine already filters and ranks server-side; this mirrors it in the
  // browser so a pill tap or slider move re-orders the board on the spot
  // instead of waiting for the next sweep to land.
  // the pools, all sliced from the same frozen array
  const pools = useMemo(() => {
    // a leg above 300% APR is a data problem, not an opportunity: those setups
    // live in the unverified section and never reach the ranked board, whatever
    // the toggles say
    const rankable = items.filter((o) => !o.neverRanked)
    const verified = rankable.filter((o) => qualityOf(o).verified)
    const unverified = items.filter((o) => !qualityOf(o).verified)
    // single-leg funding outliers are a different trade from a hedged pair —
    // they get their own section and never enter the Real edge board
    const unhedged = rankable.filter((o) => o.bucket === 'unhedged')
    // a basis dislocation is a one-shot price gap, not a carry trade: it has no
    // net APR and no breakeven, so it never belongs in the ranked list
    const signals = rankable.filter((o) => o.bucket === 'signal')
    const hedged = rankable.filter((o) => o.bucket === 'hedged')
    /**
     * The board: two tiers in one list, verified first.
     *
     *   tier 1  verified — measured book on both legs, funding sane, clears fees
     *                      and slippage at $10k and $50k
     *   tier 2  caution  — unverified, thin or quote-driven, but still net
     *                      positive after fees at $10k
     *
     * What stays off the board is what the trust gate rejects: setups that lose
     * money after fees, rest on a measured empty book, or fund above 300% APR on
     * a leg. Those are listed below with their reasons, never hidden.
     */
    const tier1 = hedged.filter((o) => tierOf(o) === 1)
    const tier2 = hedged.filter((o) => tierOf(o) === 2)
    const board = [...tier1, ...tier2]
    /**
     * Everything the board refuses to rank: unprofitable after fees, funding
     * above 300% APR on a leg, or a book we measured under $10k. They are listed
     * with their exact reason — never ranked next to real opportunities.
     */
    const notRanked = hedged.filter((o) => tierOf(o) === 0)
    return {
      verified: tier1,
      unverified,
      unhedged,
      hedged,
      signals,
      tier1,
      tier2,
      board,
      notRanked,
      // `ranked` is the board: every count, badge and heading in the app reads
      // this one array, so "N setups · V verified · C caution" can never
      // disagree with the rows underneath it
      ranked: board,
    }
  }, [items, showUnverified, showUnprofitable])

  /**
   * Exactly which of this venue's setups the trust gate is holding back — the
   * count the venue card promises and the reveal button delivers. Computed from
   * the frozen board, so the chip and the button can never disagree.
   */
  const venueHidden = useMemo(() => {
    if (activeVenue === 'all') return null
    const hedged = items.filter((o) => o.bucket !== 'unhedged')
    const onBoard = new Set(pools.ranked.map((o) => o.key))
    const hidden = hedged.filter((o) => !onBoard.has(o.key))
    return {
      count: hidden.length,
      unverified: hidden.filter((o) => !qualityOf(o).verified).length,
      unprofitable: hidden.filter((o) => !o.profitable).length,
    }
  }, [activeVenue, items, pools.ranked])

  // "Outliers (unhedged)" — the single-leg list, same snapshot, own section
  const outlierView = useMemo(() => {
    let list = pools.unhedged
    if (kinds.length) list = list.filter((o) => kinds.includes(o.kind))
    if (maxRisk) list = list.filter((o) => (RISK_ORDER[o.risk?.grade] ?? 2) <= (RISK_ORDER[maxRisk] ?? 2))
    if (query.trim()) list = list.filter((o) => matchesQuery(o, query))
    return list.sort((a, b) => (b.metrics?.realEdgePerDay ?? 0) - (a.metrics?.realEdgePerDay ?? 0))
  }, [pools, kinds, maxRisk, query])

  const view = useMemo(() => {
    let list = pools.ranked
    if (kinds.length) list = list.filter((o) => kinds.includes(o.kind))
    if (minApy > 0) list = list.filter((o) => o.kind === 'flow' || (netOf(o).value ?? 0) * 100 >= minApy)
    if (maxRisk) list = list.filter((o) => (RISK_ORDER[o.risk?.grade] ?? 2) <= (RISK_ORDER[maxRisk] ?? 2))
    if (query.trim()) list = list.filter((o) => matchesQuery(o, query))
    return rankOpportunities(list, sort)
  }, [pools, kinds, minApy, maxRisk, query, sort])

  /**
   * The spreads table's rows, computed here from the same frozen fetch the app
   * already holds. One array: the sidebar badge, the table heading and the rows
   * below all print its length, so "2 pairs live" can never sit above a
   * different number of rows.
   */
  /** the spreads count, kept steady while the first fetch lands */
  const spreadsSteady = useSteadyCount(null)
  const spreadsRows = useMemo(() => {
    let list = ((crossVenue.data as any)?.items || []) as any[]
    if (activeVenue !== 'all') {
      list = list.filter((r) => r.longDex === activeVenue || r.shortDex === activeVenue)
    }
    if (spreadsQuery.trim()) {
      const needle = spreadsQuery.trim().toLowerCase()
      list = list.filter((r) => String(r.base || '').toLowerCase().includes(needle))
    }
    // unverified pairs stay out of the default table — the same rule as the board
    if (!spreadsUnverified) list = list.filter((r) => r.quality?.verified !== false)
    const floor = Math.max(spreadsDeepOnly ? 50000 : 0, maxRisk ? RISK_DEPTH_FLOOR[maxRisk] ?? 0 : 0)
    if (floor) list = list.filter((r) => thinOf(r) >= floor)
    const minNet = Math.max(spreadsMinNet, minApy)
    if (minNet > 0) list = list.filter((r) => Number(r.netApr) * 100 >= minNet)
    // a "funding_arb only" style filter blocks the whole table, exactly as before
    if (kinds.length > 0 && !kinds.includes('funding_arb')) return []
    const byDepth = (a: any, b: any) => thinOf(b) - thinOf(a)
    const byHistory = (a: any, b: any) =>
      Number(Boolean(b.seriesSource)) - Number(Boolean(a.seriesSource)) || byDepth(a, b)
    switch (spreadsSort) {
      case 'apy':
      case 'net':
        list = [...list].sort((a, b) => Number(b.netApr) - Number(a.netApr))
        break
      case 'risk':
        list = [...list].sort((a, b) => byDepth(a, b) || Number(b.score) - Number(a.score))
        break
      case 'reliability':
        list = [...list].sort((a, b) => byHistory(a, b) || Number(b.score) - Number(a.score))
        break
      case 'liquidity':
        list = [...list].sort((a, b) => byDepth(a, b) || Number(b.netApr) - Number(a.netApr))
        break
      case 'breakeven':
        list = [...list].sort((a, b) => (a.breakevenHours ?? 1e9) - (b.breakevenHours ?? 1e9))
        break
      default:
        list = [...list].sort((a, b) => Number(b.score) - Number(a.score))
    }
    return list.slice(0, 80)
  }, [crossVenue.data, activeVenue, spreadsQuery, spreadsUnverified, spreadsDeepOnly, spreadsMinNet, maxRisk, minApy, kinds, spreadsSort])

  useEffect(() => {
    spreadsSteady.set(spreadsRows.length)
  }, [spreadsRows.length])
  const spreadsCount = spreadsSteady.count ?? spreadsRows.length
  const spreadsReady = spreadsSteady.ready || spreadsRows.length > 0

  // the board's ranking pill drives the spreads table too
  useEffect(() => {
    setSpreadsSort(sort === 'rank' ? 'score' : sort)
  }, [sort])
  useEffect(() => {
    setSpreadsQuery(query)
  }, [query])

  /**
   * This venue's caution tier: setups that belong on the board but are hidden by
   * the user's filters right now. The button's count and the rows it reveals come
   * from the same frozen array.
   */
  const venueCaution = useMemo(() => {
    if (activeVenue === 'all') return null
    const t2 = items.filter((o) => tierOf(o) === 2)
    if (!t2.length) return null
    const visibleKeys = new Set(view.map((o) => o.key))
    return { total: t2.length, hidden: t2.filter((o) => !visibleKeys.has(o.key)).length }
  }, [activeVenue, items, view])

  // the separate "Unverified / thin" list — same array, its own section
  const signalView = useMemo(() => {
    let list = pools.signals
    if (kinds.length) list = list.filter((o) => kinds.includes(o.kind))
    if (maxRisk) list = list.filter((o) => (RISK_ORDER[o.risk?.grade] ?? 2) <= (RISK_ORDER[maxRisk] ?? 2))
    if (query.trim()) list = list.filter((o) => matchesQuery(o, query))
    return list.sort((a, b) => (b.metrics?.realEdgePerDay ?? 0) - (a.metrics?.realEdgePerDay ?? 0))
  }, [pools, kinds, maxRisk, query])

  /**
   * The not-ranked list: every hedged setup the board refuses, whatever the
   * reason (unprofitable, extreme funding, too thin, no readable book). It is
   * its own array — the heading prints its length, so the section can never
   * promise a count it does not show.
   */
  const notRankedView = useMemo(() => {
    let list = pools.notRanked
    if (kinds.length) list = list.filter((o) => kinds.includes(o.kind))
    if (maxRisk) list = list.filter((o) => (RISK_ORDER[o.risk?.grade] ?? 2) <= (RISK_ORDER[maxRisk] ?? 2))
    if (query.trim()) list = list.filter((o) => matchesQuery(o, query))
    return list.sort((a, b) => (b.scores?.total ?? 0) - (a.scores?.total ?? 0))
  }, [pools, kinds, maxRisk, query])

  const filterSummary = useMemo(() => {
    const out: string[] = []
    if (kinds.length) out.push(...kinds.map((k) => KIND_LABEL[k] || k))
    if (minApy > 0) out.push(`net apr ≥ ${minApy}%`)
    if (maxRisk) out.push(`${maxRisk} risk max`)
    if (query.trim()) out.push(`“${query.trim()}”`)
    return out
  }, [kinds, minApy, maxRisk, query])

  const clearFilters = useCallback(() => {
    setKinds([])
    setMinApy(0)
    setMaxRisk(null)
    setQuery('')
  }, [])

  /**
   * The only place a count is computed. The header tile, the result chip, the
   * table heading and the sidebar badges all read these numbers, so they update
   * together and can never disagree — and they only change when a new board
   * actually lands, never between sweeps.
   */
  const counts = useMemo(() => {
    /**
     * Every count on screen is the length of an array that is actually rendered:
     *
     *   · `board` is the board array (tier 1 then tier 2) — N,
     *   · `tier1` / `tier2` are its two halves — V and C,
     *   · `view` is that same array after the filters — the visible rows.
     *
     * N === V + C always, and the header tile, the result chip, the table heading
     * and the sidebar all print these numbers. Two counts can no longer describe
     * different things ("28" in a header above "29" rows).
     */
    const board = pools.ranked
    const verified = board.filter((o) => tierOf(o) === 1).length
    const caution = board.filter((o) => tierOf(o) === 2).length
    const ranked = board.length
    const sizeable = board.filter((o) =>
      (o.legs || []).every((l: any) => (l?.bookDepthUsd ?? 0) >= 25000)
    ).length
    return {
      total: items.length,
      ranked,
      verified,
      caution,
      sizeable,
      unverified: pools.notRanked.length,
      outliers: pools.unhedged.length,
      profitable: items.filter((o) => o.profitable).length,
      /** rows the current filters leave on the board — the same array, filtered */
      visible: view.length,
      filtered: filterSummary.length > 0,
    }
  }, [items, pools, view.length, filterSummary.length])



  // Every count on screen is derived from the same sweep. Type pills are
  // counted with all *other* filters applied, risk pills likewise, so a pill's
  // number is exactly what the board shows the moment you tap it.
  const passBase = useCallback(
    (o: Opportunity, opts: { skipKind?: boolean; skipRisk?: boolean } = {}) => {
      if (!opts.skipKind && kinds.length && !kinds.includes(o.kind)) return false
      if (!opts.skipRisk && maxRisk && (RISK_ORDER[o.risk?.grade] ?? 2) > (RISK_ORDER[maxRisk] ?? 2)) return false
      if (minApy > 0 && o.kind !== 'flow' && (netOf(o).value ?? 0) * 100 < minApy) return false
      if (query.trim() && !matchesQuery(o, query)) return false
      return true
    },
    [kinds, maxRisk, minApy, query]
  )

  const kindCounts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const o of pools.ranked) if (passBase(o, { skipKind: true })) out[o.kind] = (out[o.kind] || 0) + 1
    return out
  }, [pools, passBase])

  const riskCounts = useMemo(() => {
    const out: Record<string, number> = { Low: 0, Medium: 0, High: 0, Extreme: 0 }
    for (const o of pools.ranked) {
      if (!passBase(o, { skipRisk: true })) continue
      const g = o.risk?.grade ?? 'Extreme'
      out[g] = (out[g] || 0) + 1
    }
    return out
  }, [pools, passBase])

  // the real ceiling of the ranked pool, so the slider spans actual data
  const netAprCeiling = useMemo(() => {
    const max = pools.ranked.reduce((m, o) => Math.max(m, (netOf(o).value ?? 0) * 100), 0)
    return Math.max(25, Math.ceil(max / 25) * 25)
  }, [pools])

  // the simulator's picker is deliberately board-filter independent
  const simPicker = useMemo(() => rankOpportunities(pools.ranked, 'rank').slice(0, 12), [pools])

  const hero = view.slice(0, 3)
  /** exactly the rows the Top setups section renders — its badge counts these */
  const topRows = hero
  /**
   * The Spreads table computes its own rows (cross-venue pairs, its own filters),
   * so it reports its count back here. The sidebar badge is then the length of
   * the array that is actually on screen, not a number from another list.
   */

  /** the liquidation tape is its own list too — the badge counts its prints */
  const liqPrintCount = ((liquidations.data as any)?.orders || []).length

  const focusedOpp = useMemo(
    () =>
      view.find((o) => o.key === selectedOpp) ||
      items.find((o) => o.key === selectedOpp) ||
      (deepLinkOpp && deepLinkOpp.key === selectedOpp ? deepLinkOpp : null) ||
      hero[0] ||
      null,
    [view, items, selectedOpp, hero, deepLinkOpp]
  )

  // the board the link is checked against: the frozen sweep, every bucket
  // every bucket the page shows, signals included: a link to a basis dislocation
  // is a link to something that is genuinely on screen
  const deepLinkPool = useMemo(
    () => [...pools.ranked, ...pools.signals, ...pools.unhedged, ...pools.unverified],
    [pools]
  )
  const deepLinkSwept = items.length > 0
  const deepLinkLookup = useSetupLookup(deepLinkKey, !!deepLinkKey && deepLinkSwept)
  const deepLink = useMemo(
    () => resolveDeepLink(deepLinkKey, deepLinkPool, deepLinkLookup.data, deepLinkSwept),
    [deepLinkKey, deepLinkPool, deepLinkLookup.data, deepLinkSwept]
  )

  /** the setup the drawer shows: from the board, or from the lookup when it is off-board */
  const drawerOpp = useMemo(() => {
    if (!deepLinkKey) return null
    if (deepLink.state === 'off-board') return deepLinkOpp
    if (deepLink.state === 'snapshot') return deepLink.item
    if (deepLink.state === 'on-board') return deepLink.item
    return null
  }, [deepLinkKey, deepLink, deepLinkOpp])

  useEffect(() => {
    if (!deepLinkKey) {
      setDeepLinkNotice(null)
      setDeepLinkOpp(null)
      return
    }
    if (deepLink.state === 'on-board') {
      setDeepLinkNotice(null)
      setDeepLinkOpp(null)
      return
    }
    if ((deepLink.state === 'off-board' || deepLink.state === 'snapshot') && deepLink.item) {
      // it exists in this sweep but the trust gate or a filter keeps it off the
      // ranked board — open it anyway, with its own reasons on screen. A snapshot
      // is the setup the link was made for, kept for 24 hours, labelled as such.
      setDeepLinkNotice(null)
      setDeepLinkOpp(deepLink.item)
      return
    }
    if (deepLink.state === 'gone') {
      setDeepLinkNotice(
        'This setup is no longer active — here is the latest board. The venues re-quote constantly, so the pair you were sent has moved or fallen below the trust gate.'
      )
    }
  }, [deepLinkKey, deepLink])

  // scroll the shared setup into view once it is rendered, and ring it
  useEffect(() => {
    if (!deepLinkKey || deepLink.state === 'gone' || deepLink.state === 'waiting') return
    const id = window.setTimeout(() => {
      try {
        const el = document.querySelector(`[data-setup-key="${CSS.escape(deepLinkKey)}"]`)
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      } catch {
        /* a missing node is not an error — the drawer is open either way */
      }
    }, 120)
    return () => window.clearTimeout(id)
  }, [deepLinkKey, deepLink.state, items.length])

  /**
   * Escape closes whatever is on top: the share modal first, then the setup
   * drawer. One listener, so the two can never fight over the key.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (shareOpp) {
        setShareOpp(null)
        return
      }
      if (routeRef.current.setup) closeOpportunityRef.current?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shareOpp])

  /**
   * Opening a setup is a real navigation: a history entry, so Back returns to
   * the view you came from. The URL and the drawer can never disagree.
   */
  const boardTopRef = useRef<HTMLDivElement | null>(null)
  /** where the page was when a setup was opened from a card */
  const scrollRestore = useRef<number | null>(null)

  /** the exact route a panel was opened from — page, venue and all */
  const openedFrom = useRef<Route | null>(null)

  const openOpportunity = useCallback(
    (key: string) => {
      if (!key) return
      openedInApp.current = true
      openedFrom.current = routeRef.current
      // remember where you were, so closing puts you back on that card
      try {
        scrollRestore.current = window.scrollY
      } catch {
        scrollRestore.current = null
      }
      navigate(setupRoute(routeRef.current, key))
    },
    [navigate]
  )

  /**
   * Closing a drawer returns you somewhere sensible: a setup you opened from a
   * card puts the page back exactly where it was, while a setup you arrived on
   * by link — with no card to go back to — returns to the top of the board.
   */
  const prevSetupKey = useRef<string>('')
  useEffect(() => {
    const had = !!prevSetupKey.current
    const wasInApp = openedInApp.current
    prevSetupKey.current = deepLinkKey
    if (!had || deepLinkKey) return
    const plan = closeScrollPlan(wasInApp, scrollRestore.current)
    scrollRestore.current = null
    /**
     * Scrolling twice on purpose. A panel closing re-renders the board, and the
     * rows arriving a moment later move the page again — the second pass lands
     * after that reflow. Without it a deep-linked panel closed onto a random
     * spot mid-board instead of the top.
     */
    const jump = () => {
      try {
        if (plan.mode === 'restore') window.scrollTo({ top: plan.y, behavior: 'auto' })
        else window.scrollTo({ top: 0, behavior: 'auto' })
      } catch {
        /* nothing to scroll */
      }
    }
    jump()
    const id = window.setTimeout(jump, 140)
    return () => window.clearTimeout(id)
  }, [deepLinkKey])

  const closeOpportunityRef = useRef<(() => void) | null>(null)

  /**
   * Closing a setup you opened yourself goes Back — which is exactly the view
   * you came from. A setup you arrived on by link has nothing to go back to, so
   * the URL is replaced with the board instead.
   */
  const closeOpportunity = useCallback(() => {
    setDeepLinkOpp(null)
    setDeepLinkNotice(null)
    /**
     * Closing returns to the route the panel was opened from — the same page and
     * the same venue — as a replace, so the URL always describes what is on
     * screen. A `history.back()` here landed on the root of the app whenever the
     * entry behind us was not ours (a fresh load, a link in a new tab, or a
     * frame whose session history we do not own), which is how closing a panel
     * opened from Spreads ended up on the Overview board.
     */
    const wasInApp = openedInApp.current
    const from = wasInApp ? openedFrom.current : null
    openedInApp.current = false
    openedFrom.current = null
    const plan = closeNavigation(routeRef.current, from, wasInApp)
    if (plan.mode === 'back') {
      /**
       * Pop the entry opening the panel added, so the stack holds one spreads
       * entry rather than two. If the entry behind us is not ours — a fresh page
       * load, a link opened in a tab — the pop would leave the app, so we check
       * what we landed on and put the URL right instead of guessing.
       */
      try {
        window.history.back()
        const expected = plan.route
        window.setTimeout(() => {
          try {
            const now = parseRoute(window.location.search)
            if (now.setup && !sameRoute(now, expected)) navigate(expected, 'replace')
          } catch {
            /* nothing to correct */
          }
        }, 260)
        return
      } catch {
        /* fall through to the replace below */
      }
    }
    navigate(plan.route, 'replace')
  }, [navigate])
  closeOpportunityRef.current = closeOpportunity

  // "simulate" on a card pre-fills the simulator with that exact pair — and puts
  // it in the address bar, so the simulator view can be shared too
  const simulatePair = useCallback(
    (key: string) => {
      openOpportunity(key)
      setFocusKey(null)
      setSection('simulator')
    },
    [openOpportunity]
  )

  const stats = overview.data?.stats as any
  const venues: Venue[] = overview.data?.venues || []
  const activeVenueObj = useMemo(
    () => venues.find((v) => v.id === activeVenue) || null,
    [venues, activeVenue]
  )
  const loadedVenues = venues.filter(
    (v) => v.status === 'live' || v.status === 'partial' || v.status === 'loading' || v.feedPending
  ).length
  // "scanning" describes the venue roster, not any single request: it ends the
  // moment the roster has loaded, so the header never claims to be scanning a
  // finished board
  const scanning = !venues.length
  // true until the first sweep of this session has landed — the page must show
  // its own progress instead of a blank board for 8-20 seconds
  /**
   * "Nothing here" and "nothing here *yet*" are different states. The sections
   * show skeletons while a fetch is in flight for a scope we have no board for —
   * never an empty board, never the previous venue's rows. `boardLoading` and
   * `boardPending` are derived from the per-scope board store above.
   */
  // the scan banner belongs to the very first sweep only — once any response has
  // landed (warming included) it gets out of the way and the stale chip takes over
  const firstPaint =
    !hadBoard && !opportunities.isError && !opportunities.data && opportunities.isLoading
  // the sticky control bar must sit flush under the page header at every width,
  // so its offset is measured from the header itself instead of hardcoded
  const headerRef = useRef<HTMLElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const [headerH, setHeaderH] = useState(0)
  useEffect(() => {
    const el = headerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const h = Math.round(el.getBoundingClientRect().height)
      setHeaderH(h)
      document.documentElement.style.setProperty('--ps-header-h', `${h}px`)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /**
   * The board heading names the venue the top setup actually trades on — never
   * the tab you happen to be looking at. A global board says so out loud.
   */
  const heroLabel = useMemo(() => {
    const top = hero[0]
    const onVenue = top && activeVenueObj ? (top.dexes || []).includes(activeVenueObj.id) : false
    if (activeVenueObj && (!top || onVenue)) return `${activeVenueObj.name} · top setup`
    const names = ((top?.legs || []) as any[]).map((l) => l?.dexName).filter(Boolean)
    if (names.length > 1) return `top setup · ${names.join(' → ')}`
    if (names.length === 1) return `top setup · ${names[0]}`
    return 'top setup · all venues'
  }, [hero, activeVenueObj])

  const [nowTick, setNowTick] = useState(Date.now())
  const [barH, setBarH] = useState(56)
  useEffect(() => {
    const el = barRef.current
    if (!el) return
    const publish = () => {
      const h = Math.round(el.getBoundingClientRect().height)
      setBarH(h)
      document.documentElement.style.setProperty('--ps-bar-h', `${h}px`)
    }
    publish()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(publish)
    ro.observe(el)
    return () => ro.disconnect()
  }, [section])

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 15_000)
    return () => window.clearInterval(id)
  }, [])
  // ONE age for the whole app: the moment the sweep behind the visible board
  // finished. The header chip, the stale banner and the section hint all print
  // this same number, so they can never disagree.
  const sweepAt = snapshot.builtAt || 0
  const updatedAgo = sweepAt ? agoLabel(sweepAt, nowTick) : null

  const pinsList = (pins.data?.items || []) as any[]
  const pinnedRefs = pins.pinnedRefs

  const tickerItems = useMemo(() => {
    /**
     * The ticker shows the board you are looking at. It used to read the global
     * "hottest" list, which often held nothing from the venue you were on — Aster
     * with 24 setups printed "no setup on the board right now". Now an empty
     * ticker means an empty board, and nothing else.
     */
    const base = view.length ? view : pools.ranked
    return base.slice(0, 12)
  }, [view, pools.ranked])

  return (
    <div className="relative min-h-screen" style={{ fontFamily: 'var(--ps-font)' }}>
      <Ambient />

      <div className="relative z-10 w-full px-4 pb-16 pt-4">
        {/* ------------------------------------------------------------ top bar */}
        <header
          ref={headerRef}
          className="sticky top-0 z-50 -mx-4 mb-1 flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
          style={{ background: '#0B0E13', borderColor: C.border, boxShadow: '0 16px 40px -26px rgba(0,0,0,0.98)' }}
        >
          <div className="flex items-center gap-4">
            <div className="relative">
              <span
                className="absolute -inset-3 rounded-full opacity-70 blur-xl"
                style={{ background: `radial-gradient(circle, ${C.cyan}55, transparent 70%)` }}
              />
              {/* the brand is the way home: it clears the page, the venue tab
                  and any open setup, and it is a real history entry */}
              <button
                type="button"
                onClick={() => navigate({ section: 'overview', dex: '', setup: '' })}
                title="PerpSurf — back to the main board"
                aria-label="PerpSurf home"
                className="relative flex items-center gap-3 text-left transition-transform duration-300 hover:-translate-y-[2px]"
              >
                <span
                  className="flex h-[38px] w-[38px] items-center justify-center rounded-xl sm:h-[46px] sm:w-[46px]"
                  style={{
                    color: C.cyan,
                    background: 'linear-gradient(150deg, rgba(194,244,255,0.16), rgba(0,229,176,0.07))',
                    boxShadow: `inset 0 0 0 1px rgba(194,244,255,0.28), 0 0 26px -12px ${C.cyan}`,
                  }}
                >
                  <SurfMark size={26} />
                </span>
                <h1
                  className="text-[32px] font-black leading-[1.08] tracking-[-0.03em] sm:text-[40px]"
                  style={{ textShadow: `0 0 34px ${C.cyan}55` }}
                >
                  Perp<span style={{ color: C.cyan }}>Surf</span>
                </h1>
              </button>
            </div>
            <HowToRead />
            <div className="hidden sm:block">
              <div className="text-[12px] font-bold uppercase tracking-[0.24em] text-white/40">
                perpetual dex command center
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] uppercase tracking-[0.14em] text-white/45">
                <LiveDot color={C.green} size={7} />
                {scanning ? (
                  <span>scanning venues… {loadedVenues} of {REQUESTED_VENUE_COUNT} loaded</span>
                ) : (
                  <span>
                    <b className="text-white/80">{stats?.venuesLive ?? 0} live</b>
                    {stats?.venuesPartial ? ` / ${stats.venuesPartial} partial` : ''} · {stats?.markets ?? 0} markets
                    {Number(stats?.marketsNow) > Number(stats?.markets ?? 0) && stats?.totalsPartial
                      ? ` (${stats.marketsNow} in this sweep)`
                      : ''}
                  </span>
                )}
                {snapshot.stale && snapshot.items.length ? (
                  <span style={{ color: '#E8C48A' }}>· stale, retrying</span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="hidden flex-wrap items-center gap-2.5 lg:flex">
            {/* the totals are the last complete sweep's — a venue answering from
                its previous fetch must not move the universe OI between loads */}
            <StatPill
              label={`universe OI${stats?.totalsPartial ? ' · last complete sweep' : ''}`}
              value={usd(stats?.oiUsd ?? 0)}
              color={C.cyan}
              sub={
                stats?.totalsPartial && stats?.totalsAt
                  ? `kept from ${agoLabel(Number(stats.totalsAt) * 1000, nowTick)}`
                  : undefined
              }
            />
            <StatPill label="24h volume" value={usd(stats?.vol24h ?? 0)} color={C.purple} />
            <StatPill label="avg funding" value={`${(((stats?.avgFundingApr ?? 0) as number) * 100).toFixed(1)}%`} color={C.green} />
            <StatPill label="extremes" value={`${stats?.extremeCount ?? 0}`} color="#ffd9a0" />
            {/* the SETUPS tile reads the frozen snapshot, exactly like the result
                chip, the table heading and the sidebar badges */}
            <StatPill
              label={
                boardLoading
                  ? 'setups · loading'
                  : `${activeVenue === 'all' ? 'all venues' : (activeVenueObj?.name || activeVenue).toUpperCase()} · ${counts.verified} verified · ${counts.caution} caution${
                      snapshot.stale ? ' · stale' : ''
                    }`
              }
              value={boardLoading ? '—' : `${counts.ranked}`}
              sub={boardLoading ? undefined : `updated ${sweepAt ? agoLabel(sweepAt, nowTick) : '—'}`}
              color={boardLoading ? 'rgba(255,255,255,0.5)' : snapshot.stale ? C.warn : '#ffd9a0'}
            />
            <ClockChip />
          </div>
        </header>

        {/* -------------------------------------------------------------- ticker */}
        <div
          className="mt-3 flex h-[48px] items-center overflow-hidden rounded-3xl border-2 border-white/[0.08]"
          style={{ background: 'rgba(255,255,255,0.015)' }}
        >
          <div className="ps-marquee flex w-max items-center gap-8">
            {[...tickerItems, ...tickerItems].map((o, i) => (
              <button
                key={`${o.key}-${i}`}
                type="button"
                onClick={() => openOpportunity(o.key)}
                className="flex shrink-0 items-center gap-2.5 px-2"
              >
                <AssetLogo base={o.base} size={17} />
                <span className="text-[12px] font-black uppercase tracking-[0.08em]">{o.base}</span>
                <span className="flex items-center gap-1.5 text-[12px] uppercase tracking-[0.12em]" style={{ color: dexColor(o.legs[0]?.dex) }}>
                  {o.legs.map((l, i) => (
                    <span key={`${l.dex}-${i}`} className="flex items-center gap-1.5">
                      {i > 0 ? <span className="text-white/25">·</span> : null}
                      <VenueLogo id={l.dex} name={l.dexName} size={14} />
                      {l.dexName}
                    </span>
                  ))}
                </span>
                <span className="ps-tabular text-[12px] font-bold" style={{ color: o.metrics.netApr && o.metrics.netApr > 0 ? C.green : 'rgba(255,255,255,0.5)' }}>
                  {o.metrics.netApr ? `${((o.metrics.netApr as number) * 100).toFixed(1)}%` : o.kindLabel}
                </span>
                <span className="ps-tabular text-[12px] font-black" style={{ color: C.cyan }}>
                  {o.scores.total}
                </span>
                <span className="text-white/15">/</span>
              </button>
            ))}
            {!tickerItems.length ? (
              <span className="flex items-center gap-2 px-3 text-[12px] uppercase tracking-[0.16em] text-white/45">
                <LiveDot color={C.cyan} size={7} />
                {!hadBoard
                  ? 'engine scanning every venue — first sweep in progress'
                  : counts.filtered
                    ? `every setup on this board is hidden by your filters — ${counts.ranked} ranked, 0 shown`
                    : activeVenueObj
                      ? `no setup on ${activeVenueObj.name} has cleared the gates in this sweep`
                      : 'no setup on the board right now'}
              </span>
            ) : null}
          </div>
        </div>

        {/* first sweep: floating progress so the page is never a blank wall */}
        {firstPaint ? (
          <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2">
            <div
              className="pointer-events-auto flex w-[min(92vw,520px)] flex-col gap-2.5 rounded-2xl border-2 px-4 py-3 shadow-[0_20px_60px_rgba(0,0,0,0.55)] backdrop-blur-xl"
              style={{ borderColor: `${C.cyan}44`, background: 'rgba(8,13,18,0.92)' }}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-[12px] font-black uppercase tracking-[0.14em] text-white/85">
                  <LiveDot color={C.cyan} size={7} /> scanning venues… {loadedVenues} of {REQUESTED_VENUE_COUNT} loaded
                </span>
                <span className="ps-tabular text-[12px] font-black" style={{ color: C.cyan }}>
                  {Math.round((loadedVenues / REQUESTED_VENUE_COUNT) * 100)}%
                </span>
              </div>
              <div className="h-[6px] w-full overflow-hidden rounded-full" style={{ background: 'rgba(255,255,255,0.08)' }}>
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{
                    width: `${Math.max(6, (loadedVenues / REQUESTED_VENUE_COUNT) * 100)}%`,
                    background: `linear-gradient(90deg, ${C.cyan}, ${C.green})`,
                  }}
                />
              </div>
              <span className="text-[12px] leading-relaxed text-white/50">
                Reading live funding, open interest, books and volumes for every venue. Setups appear the moment the
                sweep lands — skeletons below show where they will be.
              </span>
            </div>
          </div>
        ) : null}

        {/* ------------------------------------------------------- venue tabs */}
        <div className="mt-3">
          <DexTabs
            venues={venues}
            active={activeVenue}
            onChange={(id) => {
              setActiveVenue(id)
              setFocusKey(null) // switching venue always lands on the board
            }}
          />
        </div>
        <div className="mt-2.5">
          <CoverageStrip
            venues={venues}
            active={activeVenue}
            onSelect={(id) => {
              setActiveVenue(id)
              setFocusKey(null)
            }}
          />
        </div>

        {/* ------------------------------------------------------------- filters
            Board controls only: ranking pills, type / net-APR / risk filters and
            the search bar belong to the board views. The simulator is its own
            workspace and renders none of them. */}
        {section !== 'simulator' ? (
        <div
          ref={barRef}
          className="ps-filterbar sticky z-40 -mx-4 mt-4 px-4 py-2.5"
          style={{
            // fully opaque: nothing scrolls through the controls
            top: headerH,
            background: '#0B0E13',
            borderTop: `1px solid ${C.border}`,
            borderBottom: `1px solid ${C.border}`,
            boxShadow: '0 14px 34px -22px rgba(0,0,0,0.98)',
          }}
        >
        <div className="ps-filterrow flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="flex items-center gap-2 rounded-2xl border-2 px-3.5 py-2 text-[12px] font-black uppercase tracking-[0.16em] transition-all duration-300 hover:-translate-y-[2px]"
            style={{
              borderColor: showFilters ? `${C.cyan}aa` : 'rgba(255,255,255,0.12)',
              color: showFilters ? C.cyan : 'rgba(255,255,255,0.6)',
            }}
          >
            <SlidersHorizontal size={12} /> filters
            {kinds.length + (minApy > 0 ? 1 : 0) + (maxRisk ? 1 : 0) > 0 ? (
              <span className="ps-tabular rounded-full px-1.5 text-[12px]" style={{ background: `${C.cyan}22`, color: C.cyan }}>
                {kinds.length + (minApy > 0 ? 1 : 0) + (maxRisk ? 1 : 0)}
              </span>
            ) : null}
          </button>

          <div className="flex items-center gap-2 rounded-2xl border-2 border-white/[0.1] px-3 py-1.5" style={{ background: 'rgba(255,255,255,0.02)' }}>
            <Search size={13} className="text-white/35" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="search asset or venue"
              aria-label="Search by asset, name or venue"
              className="w-[168px] bg-transparent text-[12px] font-bold uppercase tracking-[0.1em] outline-none placeholder:text-white/25 sm:w-[190px]"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowUnverified((v) => !v)}
            className="flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
            style={{
              borderColor: showUnverified ? `${C.neg}aa` : 'rgba(255,255,255,0.12)',
              color: showUnverified ? C.neg : 'rgba(255,255,255,0.6)',
              background: showUnverified ? 'rgba(255,124,143,0.12)' : 'transparent',
            }}
            title="include setups with no measured order book, placeholder rates or >300% APR funding"
          >
            <TriangleAlert size={13} /> unverified
            <span className="ps-tabular rounded-full px-1.5 text-[12px]" style={{ background: 'rgba(255,124,143,0.2)', color: C.neg }}>
              {pools.notRanked.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowUnprofitable((v) => !v)}
            className="flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
            style={{
              borderColor: showUnprofitable ? `${C.warn}aa` : 'rgba(255,255,255,0.12)',
              color: showUnprofitable ? C.warn : 'rgba(255,255,255,0.6)',
              background: showUnprofitable ? 'rgba(232,196,138,0.12)' : 'transparent',
            }}
            title="setups that do not clear their fees and slippage at the shown size"
          >
            <TriangleAlert size={13} /> unprofitable
            <span className="ps-tabular rounded-full px-1.5 text-[12px]" style={{ background: 'rgba(232,196,138,0.2)', color: C.warn }}>
              {items.filter((o) => !o.profitable).length}
            </span>
          </button>

          <Segmented
            options={[
              { value: 'edge', label: 'real edge' },
              { value: 'rank', label: 'top' },
              { value: 'apy', label: 'apy' },
              { value: 'risk', label: 'safest' },
              { value: 'reliability', label: 'reliable' },
              { value: 'liquidity', label: 'liquid' },
            ]}
            value={sort}
            onChange={setSort}
          />

          <span
            className="flex items-center gap-2 rounded-2xl border px-3 py-1.5"
            style={{ borderColor: `${C.purple}44`, background: `${C.purple}12` }}
            title="setups matching the current ranking and filters, from the same snapshot as every other count on this page"
          >
            <Sparkles size={12} style={{ color: C.purple }} />
            <span className="ps-tabular text-[13px] font-black" style={{ color: boardLoading ? 'rgba(255,255,255,0.45)' : C.purple }}>
              {boardLoading ? '—' : counts.ranked}
            </span>
            <span className="text-[12px] font-bold uppercase tracking-[0.14em] text-white/45">
              {`setups · ${counts.verified} verified · ${counts.caution} caution${
                counts.filtered ? ` · showing ${counts.visible}` : ''
              }${boardLoading ? ' · first sweep in progress' : ''}`}
            </span>
            {filterSummary.length ? (
              <button
                type="button"
                onClick={clearFilters}
                className="text-[12px] font-black uppercase tracking-[0.14em]"
                style={{ color: C.neg }}
              >
                clear
              </button>
            ) : null}
          </span>

          <button
            type="button"
            onClick={() => {
              overview.refetch()
              opportunities.refetch()
              markets.refetch()
              feed.refetch()
            }}
            className="ml-auto flex items-center gap-2 rounded-2xl border-2 px-3.5 py-2 text-[12px] font-black uppercase tracking-[0.16em] transition-all duration-300 hover:-translate-y-[2px]"
            style={{ borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.6)' }}
          >
            <RefreshCw size={12} className={opportunities.isFetching ? 'animate-spin' : ''} /> sweep
          </button>

          {updatedAgo ? (
            <span
              className="flex items-center gap-2 whitespace-nowrap rounded-2xl border px-3 py-1.5 text-[12px] font-bold tracking-[0.02em] text-white/45"
              style={{ borderColor: C.border }}
              title="when the engine last finished a sweep of every venue — the same timestamp every chip on this page uses"
            >
              <Clock size={12} /> updated {updatedAgo}
            </span>
          ) : null}

        </div>

        {/* active filters stay visible even with the panel collapsed */}
        {filterSummary.length ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-bold uppercase tracking-[0.16em] text-white/40">active</span>
            {filterSummary.map((f) => (
              <span
                key={f}
                className="rounded-full px-2.5 py-[3px] text-[12px] font-bold uppercase tracking-[0.1em]"
                style={{
                  background: `${C.cyan}1a`,
                  color: C.cyan,
                  boxShadow: `inset 0 0 0 1px ${C.cyan}44`,
                }}
              >
                {f}
              </span>
            ))}
            <button
              type="button"
              onClick={clearFilters}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[12px] font-black uppercase tracking-[0.1em] transition-transform duration-200 hover:-translate-y-[1px]"
              style={{ background: `${C.neg}18`, color: C.neg }}
            >
              <X size={11} /> clear all
            </button>
          </div>
        ) : null}
        </div>
        ) : null}

        {showFilters && section !== 'simulator' ? (
          <Panel padding="p-5" className="mt-3 ps-drawer">
            <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
              <div>
                <FilterLabel icon={<Zap size={11} />} text="opportunity type" />
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {Object.entries(KIND_LABEL).map(([k, label]) => (
                    <Chip
                      key={k}
                      size="sm"
                      active={kinds.includes(k)}
                      onClick={() =>
                        setKinds((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]))
                      }
                    >
                      {label}
                      <span className="ps-tabular ml-1.5 text-[12px] opacity-70">
                        {k === 'funding_outlier' ? (kindCounts[k] ?? 0) + pools.unhedged.length - pools.unhedged.filter((o) => passBase(o)).length : kindCounts[k] ?? 0}
                      </span>
                      {k === 'funding_outlier' ? (
                        <span className="ml-1.5 text-[12px] uppercase tracking-[0.08em] opacity-60">unhedged</span>
                      ) : null}
                    </Chip>
                  ))}
                </div>
              </div>
              <div>
                <FilterLabel icon={<Gauge size={11} />} text="minimum net apy (after fees)" />
                <div className="mt-2.5 flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={netAprCeiling}
                    step={1}
                    value={Math.min(minApy, netAprCeiling)}
                    onChange={(e) => setMinApy(Number(e.target.value))}
                    className="w-full accent-[#c2f4ff]"
                  />
                  <span className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={netAprCeiling}
                      value={minApy}
                      onChange={(e) => setMinApy(Math.max(0, Math.min(netAprCeiling, Number(e.target.value) || 0)))}
                      className="ps-tabular w-[74px] rounded-lg border bg-transparent px-2 py-1 text-right text-[12px] font-black outline-none"
                      style={{ borderColor: C.border, color: C.cyan }}
                    />
                    <span className="text-[12px] font-black" style={{ color: C.cyan }}>
                      %
                    </span>
                  </span>
                </div>
                <p className="mt-1.5 text-[12px] leading-relaxed text-white/45">
                  Net APY filter — spans the range present in the current sweep.
                </p>
                <FilterLabel icon={<Flame size={11} />} text="max risk" />
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {['Low', 'Medium', 'High', 'Extreme'].map((r) => (
                    <Chip
                      key={r}
                      size="sm"
                      active={maxRisk === r}
                      onClick={() => setMaxRisk(maxRisk === r ? null : r)}
                    >
                      {r}
                      <span className="ps-tabular ml-1.5 text-[12px] opacity-70">
                        {Object.entries(riskCounts)
                          .filter(([g]) => (RISK_ORDER[g] ?? 2) <= (RISK_ORDER[r] ?? 2))
                          .reduce((sum, [, n]) => sum + n, 0)}
                      </span>
                    </Chip>
                  ))}
                </div>
              </div>
              <div>
                <FilterLabel icon={<Activity size={11} />} text="venue" />
                <p className="mt-2.5 text-[12px] leading-relaxed text-white/45">
                  Use the venue tabs above to focus a single DEX. The board, matrix, funding view and feed all
                  follow that tab instantly — <b className="text-white/70">All venues</b> keeps every live feed in
                  one sweep.
                </p>
              </div>
              <div>
                <FilterLabel icon={<Rows3 size={11} />} text="row density" />
                <div className="mt-2.5">
                  <Segmented
                    options={[
                      { value: 'comfortable', label: 'comfortable' },
                      { value: 'compact', label: 'compact' },
                    ]}
                    value={density}
                    onChange={(v) => setDensity(v as 'compact' | 'comfortable')}
                    color={C.cyan}
                  />
                </div>
              </div>
            </div>
          </Panel>
        ) : null}

        {/* --------------------------------------------------------------- body */}
        {detailKey ? (
          <div className="mt-4">
            <Suspense fallback={<Skeleton className="h-[420px] w-full rounded-3xl" />}>
              <DetailDrawer
                detail={asset.data}
                isLoading={asset.isLoading}
                onClose={() => setFocusKey(null)}
                onShare={() => setShareOpp(focusedOpp)}
                onPickOpportunity={openOpportunity}
                focusedOpp={focusedOpp}
              />
            </Suspense>
          </div>
        ) : activeVenueObj && activeVenueObj.status === 'no-feed' && !activeVenueObj.feedPending ? (
          <div className="mt-4 space-y-4">
            <VenueHeader venue={activeVenueObj} onBack={() => setActiveVenue('all')} />
            <NoFeedPanel
              venue={activeVenueObj}
              onBack={() => setActiveVenue('all')}
              onAll={() => setActiveVenue('all')}
            />
            <LiquidationTape data={liquidations.data} />
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-4 lg:flex-row">
            <div className="lg:w-[198px] lg:shrink-0">
              <SectionRail
                active={section}
                stickyTop={section === 'simulator' ? headerH + 14 : headerH + barH + 18}
                onChange={setSection}
                counts={{
                  /**
                   * Every badge is the length of the array its section renders —
                   * not a number borrowed from another list. The Spreads badge
                   * used to print the ranked count (67) above a two-row table.
                   */
                  // every badge says what it counts, so "2" can never be read as
                  // "2 of something else"
                  top: `${topRows.length} setup${topRows.length === 1 ? '' : 's'}`,
                  ranked: `${view.length} setup${view.length === 1 ? '' : 's'}`,
                  // never "0 pairs live" while the fetch is in flight: the badge
                  // keeps the last number it had, and says so until it has one
                  spreads: spreadsReady
                    ? `${spreadsCount} ${spreadsCount === 1 ? 'pair live' : 'pairs live'}`
                    : 'pairs live …',
                  // the venue's markets that actually publish funding — the
                  // number the venue card prints, not the raw market count
                  funding: fundingReady ? `${fundingCount} market${fundingCount === 1 ? '' : 's'}` : 'markets …',
                  liquidations: `${liqPrintCount} print${liqPrintCount === 1 ? '' : 's'}`,
                  // these two describe the live feed stream, which is its own list
                  hot: `${(feed.data?.items || []).length} in the feed`,
                  detected: `${(feed.data?.detected || []).length} logged`,
                }}
              />
            </div>

            <div className="min-w-0 flex-1 space-y-4">
              {/* the sweep is retrying — the board below is the last good one.
                  The slot keeps its height in every state so the page never
                  shifts under a click when the sweep turns stale. */}
              <div ref={boardTopRef} className="ps-status-slot" aria-live="polite">
                {snapshot.stale && snapshot.items.length ? (
                  <div
                    className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border-2 px-4 py-2.5 text-[12px] leading-relaxed"
                    style={{ borderColor: 'rgba(232,196,138,0.34)', background: 'rgba(232,196,138,0.08)', color: '#E8C48A' }}
                  >
                    <span className="font-black uppercase tracking-[0.12em]">stale — retrying</span>
                    <span className="text-white/70">last good data from {agoLabel(sweepAt, nowTick)}</span>
                    <span className="text-white/55">
                      — the board below is that sweep, nothing has been dropped
                      {snapshot.lastError ? ` (${snapshot.lastError})` : ''}. It refreshes on its own.
                    </span>
                    {newerSweep || pendingSweep ? (
                      <button
                        type="button"
                        onClick={applyPendingSweep}
                        className="ml-auto flex items-center gap-1.5 whitespace-nowrap rounded-xl border-2 px-2.5 py-1 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
                        style={{ borderColor: `${C.green}66`, color: C.green, background: `${C.green}14` }}
                        title={`a newer sweep finished ${agoLabel(latestAt, nowTick)}`}
                      >
                        <RefreshCw size={12} /> new sweep available — refresh
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div
                    className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border-2 px-4 py-2.5 text-[12px] leading-relaxed"
                    style={{ borderColor: 'rgba(255,255,255,0.07)', color: 'rgba(255,255,255,0.5)' }}
                  >
                    <span className="flex items-center gap-2 font-black uppercase tracking-[0.12em]" style={{ color: C.green }}>
                      <LiveDot color={C.green} size={7} /> live
                    </span>
                    <span className="text-white/60">
                      sweep {sweepAt ? agoLabel(sweepAt, nowTick) : 'in progress'} · {loadedVenues} of{' '}
                      {REQUESTED_VENUE_COUNT} venues feeding
                    </span>
                    <span className="text-white/40">
                      — every number on this board comes from that one sweep.
                    </span>
                    {newerSweep || pendingSweep ? (
                      <button
                        type="button"
                        onClick={applyPendingSweep}
                        className="ml-auto flex items-center gap-1.5 whitespace-nowrap rounded-xl border-2 px-2.5 py-1 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
                        style={{ borderColor: `${C.green}66`, color: C.green, background: `${C.green}14` }}
                        title={`a newer sweep finished ${agoLabel(latestAt, nowTick)} — the card, drawer, copy plan and simulator all move to it together`}
                      >
                        <RefreshCw size={12} /> new sweep available — refresh
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
              {boardPending && !hadBoard && opportunities.data && !opportunities.data.warming ? (
                <div
                  className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border-2 px-4 py-2.5 text-[12px] leading-relaxed"
                  style={{ borderColor: 'rgba(194,244,255,0.3)', background: 'rgba(194,244,255,0.06)', color: C.cyan }}
                >
                  <span className="font-black uppercase tracking-[0.12em]">engine sweeping</span>
                  <span className="text-white/60">
                    The venues are live and the first sweep has not produced a board yet — it lands within seconds.
                  </span>
                </div>
              ) : null}
              {activeVenueObj ? (
                <VenueHeader venue={activeVenueObj} onBack={() => setActiveVenue('all')} />
              ) : null}

              {activeVenueObj && activeVenueObj.status === 'partial' ? (
                <Panel padding="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] leading-relaxed text-white/55">
                    <span
                      className="rounded-full border-2 px-2.5 py-0.5 text-[12px] font-black uppercase tracking-[0.16em]"
                      style={{ borderColor: `${C.cyan}55`, color: C.cyan, background: `${C.cyan}10` }}
                    >
                      partial feed
                    </span>
                    <span>
                      {activeVenueObj.name} publishes {activeVenueObj.fields?.price ? 'prices' : 'markets'}
                      {activeVenueObj.fields?.volume ? ', 24h volume' : ''} — but no funding rate, so this venue
                      appears in the matrix and price views only. Funding spreads need a funding feed.
                    </span>
                  </div>
                </Panel>
              ) : null}

              {/* A venue tab shows the same three honest lists the main board
                  does — its own unverified, unhedged and basis rows — so the
                  "show N hidden setups" button on the venue card delivers
                  exactly what it promises, right here. */}
              {activeVenueObj && section === 'overview' ? (
                <>
                  {signalView.length ? (
                    <SignalSection
                      rows={signalView}
                      total={pools.signals.length}
                      onSelect={openOpportunity}
                      onSimulate={simulatePair}
                      onShare={(o) => setShareOpp(o)}
                      focusKey={deepLinkKey}
                    />
                  ) : null}
                  {outlierView.length ? (
                    <OutlierSection
                      rows={outlierView}
                      total={pools.unhedged.length}
                      onSelect={openOpportunity}
                      onSimulate={simulatePair}
                    />
                  ) : null}
                  <UnverifiedSection
                    rows={notRankedView}
                    total={pools.notRanked.length}
                    showAll={showUnverified}
                    onSelect={openOpportunity}
                    onSimulate={simulatePair}
                  />
                </>
              ) : null}

              {/* the venue's own markets, below the board, whenever a venue tab is open */}
              {activeVenueObj && section === 'overview' ? (
                <VenueFundingPanel
                  venue={activeVenueObj}
                  markets={venueMarkets}
                  loading={venueMarketsPending}
                  failed={venueMarketsFailed}
                  facts={activeVenueObj.funding}
                />
              ) : null}
              {boardPending && hadBoard && !venueSettled ? (
                <div
                  className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border-2 px-4 py-2.5 text-[12px] leading-relaxed"
                  style={{ borderColor: 'rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.03)', color: 'rgba(255,255,255,0.75)' }}
                >
                  <span className="font-black uppercase tracking-[0.12em]">
                    {activeDexes.length
                      ? `${(venues.find((v) => v.id === activeDexes[0])?.name || activeDexes[0]).toUpperCase()} board`
                      : 'board'}
                  </span>
                  <span className="text-white/55">
                    no setup on this venue has been swept into the board yet — loading it now.
                  </span>
                </div>
              ) : null}

              {/* -------------------------------------------- the shared-link setup */}
              {deepLinkKey && deepLink.state === 'waiting' ? (
                <div
                  className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border-2 px-4 py-2.5 text-[12px] leading-relaxed"
                  style={{ borderColor: 'rgba(194,244,255,0.3)', background: 'rgba(194,244,255,0.06)', color: C.cyan }}
                >
                  <span className="font-black uppercase tracking-[0.12em]">shared setup</span>
                  <span className="text-white/60">
                    opening <b className="text-white/85">{deepLinkKey}</b> — waiting for the first sweep so the link
                    is checked against real data instead of showing you a default board.
                  </span>
                </div>
              ) : null}

              {deepLinkNotice ? (
                <div
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border-2 px-4 py-2.5 text-[12px] leading-relaxed"
                  style={{ borderColor: 'rgba(232,196,138,0.34)', background: 'rgba(232,196,138,0.08)', color: C.warn }}
                >
                  <span className="font-black uppercase tracking-[0.12em]">setup not in this sweep</span>
                  <span className="text-white/70">{deepLinkNotice}</span>
                  <button
                    type="button"
                    onClick={closeOpportunity}
                    className="ml-auto rounded-xl border-2 px-2.5 py-1 text-[12px] font-black uppercase tracking-[0.1em]"
                    style={{ borderColor: 'rgba(232,196,138,0.5)', color: C.warn }}
                  >
                    dismiss
                  </button>
                </div>
              ) : null}

              {/* ------------------------------------------------------- overview */}
              {section === 'overview' ? (
                <>
                  <section className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
                    <div className="flex flex-col">
                      <SectionTitle
                        label={heroLabel}
                        hint={
                          sweepAt
                            ? `sweep ${agoLabel(sweepAt, nowTick)}`
                            : 'first sweep in progress'
                        }
                        accent={C.green}
                        right={
                          <span className="flex items-center gap-2 text-[12px] uppercase tracking-[0.16em] text-white/35">
                            <LiveDot color={C.green} size={7} /> ranked by {RANK_LABEL[sort] || sort}
                          </span>
                        }
                      />
                      <div className="mt-3 flex-1">
                        {scanning && !hero[0] ? (
                          <div className="space-y-3">
                            <Panel padding="p-5">
                              <div className="flex items-center justify-between gap-4">
                                <div className="space-y-3">
                                  <Skeleton className="h-[18px] w-[190px]" />
                                  <Skeleton className="h-[12px] w-[260px]" />
                                  <Skeleton className="h-[12px] w-[150px]" />
                                </div>
                                <Skeleton className="h-[92px] w-[92px] rounded-full" />
                              </div>
                              <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                                <Skeleton className="h-[62px] w-full" />
                                <Skeleton className="h-[62px] w-full" />
                              </div>
                              <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                                {[0, 1, 2, 3].map((i) => (
                                  <Skeleton key={i} className="h-[38px] w-full" />
                                ))}
                              </div>
                            </Panel>
                            <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.14em] text-white/55">
                              <LiveDot color={C.cyan} size={7} />
                              scanning venues… {loadedVenues} of {REQUESTED_VENUE_COUNT} loaded
                            </div>
                          </div>
                        ) : hero[0] ? (
                          <OpportunityCard
                            opp={hero[0]}
                            rank={1}
                            variant="hero"
                            highlight={hero[0].key === deepLinkKey}
                            onSelect={() => openOpportunity(hero[0].key)}
                            onExpand={() => setFocusKey(hero[0].legs[0]?.key || null)}
                            onPin={() =>
                              pins.toggle({
                                kind: 'opportunity',
                                ref: hero[0].key,
                                label: `${hero[0].base} · ${hero[0].kindLabel}`,
                                sub: hero[0].headline,
                              })
                            }
                            onShare={() => setShareOpp(hero[0])}
                            onSimulate={() => simulatePair(hero[0].key)}
                            pinned={pinnedRefs.has(hero[0].key)}
                          />
                        ) : !isSearchableQuery(query) && query.trim() ? (
                          <Panel padding="p-6" className="flex h-full flex-col justify-center">
                            <div className="text-[12px] font-bold uppercase tracking-[0.2em]" style={{ color: C.warn }}>
                              that is not a search
                            </div>
                            <p className="mt-2 max-w-[560px] text-[12px] leading-relaxed text-white/55">
                              The box takes a symbol or a venue — “BTC”, “entropy”, “spacex”. What is in there looks
                              like pasted text (a trade plan, most likely), so nothing was sent to the venues. Clear it
                              and search again.
                            </p>
                            <button
                              type="button"
                              onClick={() => setQuery('')}
                              className="mt-3 w-fit rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em]"
                              style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.75)' }}
                            >
                              clear the search
                            </button>
                          </Panel>
                        ) : (
                          <AssetFallback
                            query={query}
                            setups={items}
                            markets={assetSearch.data?.items || []}
                            loading={assetSearch.isFetching}
                            onFocus={(key) => {
                              setFocusKey(key)
                              window.scrollTo({ top: 0, behavior: 'smooth' })
                            }}
                            onClear={clearFilters}
                            venue={activeVenueObj?.name || null}
                          />
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col gap-3">
                      <SectionTitle label="Runner-ups" hint={`next best by ${RANK_LABEL[sort] || sort}`} accent={C.cyan} />
                      {hero.slice(1, 3).map((o) => (
                        <OpportunityCard
                          key={o.key}
                          opp={o}
                          highlight={o.key === deepLinkKey}
                          variant="compact"
                          onSelect={() => openOpportunity(o.key)}
                          onExpand={() => setFocusKey(o.legs[0]?.key || null)}
                          onPin={() =>
                            pins.toggle({
                              kind: 'opportunity',
                              ref: o.key,
                              label: `${o.base} · ${o.kindLabel}`,
                              sub: o.headline,
                            })
                          }
                          onShare={() => setShareOpp(o)}
                          onSimulate={() => simulatePair(o.key)}
                          pinned={pinnedRefs.has(o.key)}
                        />
                      ))}
                      {hero.length < 2 ? (
                        <>
                          <Skeleton className="h-[150px] w-full" />
                          <Skeleton className="h-[150px] w-full" />
                        </>
                      ) : null}
                    </div>
                  </section>

                  <MatchesTable
                    rows={view}
                    total={items.length}
                    ranked={counts.ranked}
                    verified={counts.verified}
                    caution={counts.caution}
                    sweepAt={sweepAt}
                    nowTick={nowTick}
                    rankMode={sort}
                    filterSummary={filterSummary}
                    loading={opportunities.isLoading}
                    onSelect={openOpportunity}
                    onSimulate={simulatePair}
                    onClearFilters={clearFilters}
                  />

                  {signalView.length ? (
                    <SignalSection
                      rows={signalView}
                      total={pools.signals.length}
                      onSelect={openOpportunity}
                      onSimulate={simulatePair}
                      onShare={(o) => setShareOpp(o)}
                      focusKey={deepLinkKey}
                    />
                  ) : null}

                  <OutlierSection
                    rows={outlierView}
                    total={pools.unhedged.length}
                    onSelect={openOpportunity}
                    onSimulate={simulatePair}
                  />

                  <UnverifiedSection
                    rows={notRankedView}
                    total={pools.notRanked.length}
                    showAll={showUnverified}
                    onSelect={openOpportunity}
                    onSimulate={simulatePair}
                  />

                  <section className="grid gap-4 xl:grid-cols-[1fr_1.15fr]">
                    <LiveFeed
                    query={query}
                      items={feed.data?.items || []}
                      detected={feed.data?.detected || []}
                      onPick={openOpportunity}
                      focusDexes={activeDexes}
                    />
                    <Suspense fallback={<Skeleton className="h-[360px] w-full rounded-3xl" />}>
                      <Simulator
                        opp={focusedOpp}
                        onOpenShare={() => setShareOpp(focusedOpp)}
                        onRefresh={applyPendingSweep}
                        boardAt={sweepAt}
                      />
                    </Suspense>
                  </section>

                  <DexMatrix
                    markets={marketsItems}
                    isLoading={
                      !marketsItems.length &&
                      !markets.isError &&
                      (markets.isPending || markets.isFetching || !!markets.data?.warming)
                    }
                    sort={marketSort}
                    onSortChange={setMarketSort}
                    onFocus={(key) => {
                      setFocusKey(key)
                      window.scrollTo({ top: 0, behavior: 'smooth' })
                    }}
                    pinned={pinnedRefs}
                    onPin={(m) =>
                      pins.toggle({
                        kind: 'market',
                        ref: m.key,
                        label: `${m.base} · ${m.dexName}`,
                        sub: `funding ${(m.fundingApr * 100).toFixed(1)}% APR`,
                      })
                    }
                    focusAsset={null}
                    onClearFocus={() => setFocusKey(null)}
                  />

                  <section className="grid gap-4 xl:grid-cols-[1.1fr_1fr]">
                    <UniverseHeat markets={marketsItems} onFocus={(key) => setFocusKey(key)} />
                    <LiquidationTape data={liquidations.data} />
                  </section>
                </>
              ) : null}

              {/* ------------------------------------------------------------ hot */}
              {section === 'hot' ? (
                <section className="grid gap-4 xl:grid-cols-[1.25fr_1fr]">
                  <LiveFeed
                    query={query}
                    items={feed.data?.items || []}
                    detected={feed.data?.detected || []}
                    onPick={openOpportunity}
                    focusDexes={activeDexes}
                    tall
                  />
                  <DetectedPanel
                    query={query} detected={feed.data?.detected || []} onPick={openOpportunity} />
                </section>
              ) : null}

              {/* ------------------------------------------------------ simulator */}
              {section === 'simulator' ? (
                <div className="space-y-4">
                  {/* the simulator's own header — no board controls in here */}
                  <header className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span
                        className="flex h-[38px] w-[38px] items-center justify-center rounded-xl"
                        style={{
                          color: C.pos,
                          background: 'linear-gradient(150deg, rgba(0,229,176,0.16), rgba(194,244,255,0.05))',
                          boxShadow: `inset 0 0 0 1px rgba(0,229,176,0.3)`,
                        }}
                      >
                        <Calculator size={19} />
                      </span>
                      <div>
                        <h2 className="text-[22px] font-black leading-[1.1] tracking-[-0.02em] text-white">
                          Position simulator
                        </h2>
                        <p className="mt-1.5 text-[12px] uppercase tracking-[0.16em] text-white/40">
                          standalone workspace · sizing, fees, breakeven and funding risk
                        </p>
                      </div>
                    </div>
                    <span className="flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] font-bold uppercase tracking-[0.14em] text-white/45"
                      style={{ borderColor: C.border }}
                    >
                      <LiveDot color={C.pos} size={7} />
                      board filters don’t apply here
                    </span>
                  </header>

                  {/* which setup is loaded into the model */}
                  <Panel padding="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12px] font-bold uppercase tracking-[0.16em] text-white/40">
                        loaded setup
                      </span>
                      {simPicker.map((o) => (
                        <Chip
                          key={o.key}
                          size="sm"
                          active={focusedOpp?.key === o.key}
                          color={dexColor(o.legs[0]?.dex)}
                          onClick={() => openOpportunity(o.key)}
                        >
                          {o.base} · {o.kindLabel.split(' ')[0]} · {o.scores.total}
                        </Chip>
                      ))}
                      {!simPicker.length ? (
                        <span className="text-[12px] text-white/40">
                          no setups in the current sweep — the simulator keeps the last one you loaded
                        </span>
                      ) : null}
                    </div>
                  </Panel>

                  <Suspense fallback={<Skeleton className="h-[420px] w-full rounded-3xl" />}>
                    <Simulator
                      opp={focusedOpp}
                      onOpenShare={() => setShareOpp(focusedOpp)}
                      onRefresh={applyPendingSweep}
                      boardAt={sweepAt}
                    />
                  </Suspense>
                </div>
              ) : null}

              {/* ------------------------------------------------------------ top */}
              {section === 'top' ? (
                <div className="space-y-4">
                  <section className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
                    <div className="flex flex-col">
                      <SectionTitle
                        label="Top opportunity"
                        hint={`ranked by ${RANK_LABEL[sort] || sort}`}
                        accent={C.green}
                      />
                      <div className="mt-3 flex-1">
                        {hero[0] ? (
                          <OpportunityCard
                            opp={hero[0]}
                            variant="hero"
                            highlight={hero[0].key === deepLinkKey}
                            onSelect={() => openOpportunity(hero[0].key)}
                            onExpand={() => setFocusKey(hero[0].legs[0]?.key || null)}
                            onShare={() => setShareOpp(hero[0])}
                            onSimulate={() => simulatePair(hero[0].key)}
                            pinned={pinnedRefs.has(hero[0].key)}
                            onPin={() =>
                              pins.toggle({
                                kind: 'opportunity',
                                ref: hero[0].key,
                                label: `${hero[0].base} · ${hero[0].kindLabel}`,
                                sub: hero[0].headline,
                              })
                            }
                          />
                        ) : boardLoading ? (
                          <Panel padding="p-5">
                            <div className="space-y-3">
                              <Skeleton className="h-[16px] w-[220px]" />
                              <Skeleton className="h-[12px] w-[320px]" />
                              <div className="grid gap-2.5 sm:grid-cols-2">
                                <Skeleton className="h-[58px] w-full" />
                                <Skeleton className="h-[58px] w-full" />
                              </div>
                              <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.14em] text-white/50">
                                <LiveDot color={C.cyan} size={7} />
                                {opportunities.data?.warming
                                  ? 'first sweep in progress — the venue board lands in seconds'
                                  : 'loading this venue…'}
                              </div>
                            </div>
                          </Panel>
                        ) : activeVenueObj ? (
                          <VenueDiagnosis
                            venue={activeVenueObj}
                            rows={items}
                            visible={view.length}
                            ranked={pools.ranked.length}
                            hidden={venueHidden}
                            onRevealHidden={() => {
                              // whatever mix of reasons is holding these rows
                              // back, one tap brings every one of them back
                              setShowUnverified(true)
                              setShowUnprofitable(true)
                            }}
                            filters={filterSummary}
                            showUnverified={showUnverified}
                            showUnprofitable={showUnprofitable}
                            onToggleUnverified={() => setShowUnverified((v) => !v)}
                            onToggleUnprofitable={() => setShowUnprofitable((v) => !v)}
                            onClearFilters={clearFilters}
                            onSelect={openOpportunity}
                            caution={venueCaution}
                            markets={venueMarkets}
                            marketsLoading={venueMarketsPending}
                          />
                        ) : (
                          <EmptyBoard
                            unreachable={opportunities.isError}
                            venue={null}
                            loading={opportunities.isLoading}
                            filters={filterSummary}
                            onReset={clearFilters}
                          />
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col gap-3">
                      <SectionTitle label="Runner-ups" hint={`next best by ${RANK_LABEL[sort] || sort}`} accent={C.cyan} />
                      {hero.slice(1, 4).map((o, i) => (
                        <OpportunityCard
                          key={o.key}
                          opp={o}
                          highlight={o.key === deepLinkKey}
                          rank={i + 2}
                          variant="compact"
                          onSelect={() => openOpportunity(o.key)}
                          onExpand={() => setFocusKey(o.legs[0]?.key || null)}
                          onShare={() => setShareOpp(o)}
                          onSimulate={() => simulatePair(o.key)}
                          pinned={pinnedRefs.has(o.key)}
                          onPin={() =>
                            pins.toggle({
                              kind: 'opportunity',
                              ref: o.key,
                              label: `${o.base} · ${o.kindLabel}`,
                              sub: o.headline,
                            })
                          }
                        />
                      ))}
                    </div>
                  </section>
                  <MatchesTable
                    rows={view}
                    total={items.length}
                    ranked={counts.ranked}
                    verified={counts.verified}
                    rankMode={sort}
                    filterSummary={filterSummary}
                    loading={opportunities.isLoading}
                    onSelect={openOpportunity}
                    onSimulate={simulatePair}
                    onClearFilters={clearFilters}
                  />
                  <section>
                    <SectionTitle
                      label="Ranked setups"
                      hint={`${view.length} live · ranked by ${RANK_LABEL[sort] || sort}`}
                      accent={C.purple}
                    />
                    <div className="mt-3 grid gap-3 lg:grid-cols-2 2xl:grid-cols-3 min-[1800px]:grid-cols-4">
                      {view.slice(3, 27).map((o) => (
                        <OpportunityCard
                          key={o.key}
                          opp={o}
                          highlight={o.key === deepLinkKey}
                          variant="compact"
                          onSelect={() => openOpportunity(o.key)}
                          onExpand={() => setFocusKey(o.legs[0]?.key || null)}
                          onShare={() => setShareOpp(o)}
                          onSimulate={() => simulatePair(o.key)}
                          pinned={pinnedRefs.has(o.key)}
                          onPin={() =>
                            pins.toggle({
                              kind: 'opportunity',
                              ref: o.key,
                              label: `${o.base} · ${o.kindLabel}`,
                              sub: o.headline,
                            })
                          }
                        />
                      ))}
                    </div>
                  </section>
                </div>
              ) : null}

              {/* -------------------------------------------------------- funding */}
              {section === 'funding' ? (
                <div className="space-y-4">
                  <DexMatrix
                    markets={marketsItems}
                    isLoading={
                      !marketsItems.length &&
                      !markets.isError &&
                      (markets.isPending || markets.isFetching || !!markets.data?.warming)
                    }
                    sort="fundingApr"
                    onSortChange={setMarketSort}
                    onFocus={(key) => setFocusKey(key)}
                    pinned={pinnedRefs}
                    onPin={(m) =>
                      pins.toggle({
                        kind: 'market',
                        ref: m.key,
                        label: `${m.base} · ${m.dexName}`,
                        sub: `funding ${(m.fundingApr * 100).toFixed(1)}% APR`,
                      })
                    }
                    focusAsset={null}
                    onClearFocus={() => setFocusKey(null)}
                  />
                  <UniverseHeat markets={marketsItems} onFocus={(key) => setFocusKey(key)} />
                </div>
              ) : null}

              {/* -------------------------------------------------------- spreads */}
              {section === 'spreads' ? (
                <FundingTable
                  rows={spreadsRows}
                  total={Number((crossVenue.data as any)?.total) || spreadsRows.length}
                  loading={crossVenue.isLoading}
                  minNetEffective={Math.max(spreadsMinNet, minApy)}
                  onMinNet={setSpreadsMinNet}
                  sort={spreadsSort}
                  onSort={setSpreadsSort}
                  query={spreadsQuery}
                  onQuery={setSpreadsQuery}
                  deepOnly={spreadsDeepOnly}
                  onDeepOnly={setSpreadsDeepOnly}
                  showUnverified={spreadsUnverified}
                  onShowUnverified={setSpreadsUnverified}
                  maxRisk={maxRisk}
                  kinds={kinds}
                  onClearFilters={clearFilters}
                  onOpen={openOpportunity}
                />
              ) : null}

              {/* --------------------------------------------------- liquidations */}
              {section === 'liquidations' ? (
                <div className="space-y-4">
                  <LiquidationTape data={liquidations.data} />
                  <VenueLiquidationBoard venues={venues} onSelect={setActiveVenue} />
                </div>
              ) : null}

              {/* --------------------------------------------------------- ranked */}
              {section === 'ranked' ? (
                <section>
                  <SectionTitle
                    label="The board"
                    hint={`${view.length} visible · ranked by ${RANK_LABEL[sort] || sort} · ${counts.verified} verified (tier 1) · ${counts.caution} tradable with caution (tier 2)${
                      counts.unverified ? ` · ${counts.unverified} held back below` : ''
                    }`}
                    accent={C.purple}
                    right={
                      <span className="flex items-center gap-2 text-[12px] uppercase tracking-[0.16em] text-white/35">
                        <Waves size={12} /> {kinds.length ? kinds.join(' · ') : 'every type'}
                      </span>
                    }
                  />
                  <div className="mt-3 grid gap-3 lg:grid-cols-2 2xl:grid-cols-3 min-[1800px]:grid-cols-4">
                    {view.slice(0, 36).map((o) => (
                      <OpportunityCard
                        key={o.key}
                        opp={o}
                        highlight={o.key === deepLinkKey}
                        variant="compact"
                        onSelect={() => openOpportunity(o.key)}
                        onExpand={() => setFocusKey(o.legs[0]?.key || null)}
                        onShare={() => setShareOpp(o)}
                        onSimulate={() => simulatePair(o.key)}
                        pinned={pinnedRefs.has(o.key)}
                        onPin={() =>
                          pins.toggle({
                            kind: 'opportunity',
                            ref: o.key,
                            label: `${o.base} · ${o.kindLabel}`,
                            sub: o.headline,
                          })
                        }
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              {/* ------------------------------------------------------- detected */}
              {section === 'detected' ? (
                <DetectedPanel
                    query={query} detected={feed.data?.detected || []} onPick={openOpportunity} />
              ) : null}

              {pinsList.length ? (
                <Panel padding="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] font-bold uppercase tracking-[0.2em] text-white/35">pinned</span>
                    {pinsList.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => (p.kind === 'market' ? setFocusKey(p.ref) : openOpportunity(p.ref))}
                        className="flex items-center gap-2 rounded-xl border-2 border-white/[0.09] px-3 py-1.5 text-left transition-all duration-200 hover:-translate-y-[2px] hover:border-white/25"
                      >
                        <span className="text-[12px] font-bold">{p.label}</span>
                        <span className="text-[12px] uppercase tracking-[0.14em] text-white/35">{p.sub || p.kind}</span>
                        <Pin size={10} style={{ color: C.green }} />
                      </button>
                    ))}
                  </div>
                </Panel>
              ) : null}

              <footer className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-white/[0.07] pt-5 text-[12px] uppercase tracking-[0.16em] text-white/30">
                <span>
                  PerpSurf · live perp DEX intelligence · {stats?.markets ?? 0} markets ·{' '}
                  {stats?.venuesWithFunding ?? 0} funding feeds · {stats?.partialVenues ?? 0} price-only ·{' '}
                  {stats?.pairBases ?? 0} cross-venue assets
                </span>
                <span>
                  {venues.length} venues tracked · venue feeds read directly from each DEX, liquidations and history
                  via Surf
                </span>
              </footer>
            </div>
          </div>
        )}
      </div>

      <ShareBoundary onReset={() => setShareOpp(null)}>
        {drawerOpp ? (
          <SetupDrawer
            opp={drawerOpp}
            snapshot={
              deepLink.state === 'snapshot' && deepLinkLookup.data?.snapshot
                ? {
                    capturedAt: deepLinkLookup.data.snapshot.capturedAt,
                    ageMs: deepLinkLookup.data.snapshot.ageMs,
                  }
                : null
            }
            linkSweepAt={
              Number((deepLinkLookup.data as any)?.sweep?.builtAt) ||
              Number((deepLinkLookup.data as any)?.sweep?.generatedAt) * 1000 ||
              null
            }
            boardSweepAt={sweepAt || null}
            onRefresh={() => deepLinkLookup.refetch()}
            refreshing={deepLinkLookup.isFetching}
            onClose={closeOpportunity}
            onSimulate={() => simulatePair(drawerOpp.key)}
            onShare={() => setShareOpp(drawerOpp)}
            onPin={() =>
              pins.toggle({
                kind: 'opportunity',
                ref: drawerOpp.key,
                label: `${drawerOpp.base} · ${drawerOpp.kindLabel}`,
                sub: drawerOpp.headline,
              })
            }
            pinned={pinnedRefs.has(drawerOpp.key)}
          />
        ) : null}
        <ShareSheet opp={shareOpp} onClose={() => setShareOpp(null)} />
      </ShareBoundary>
    </div>
  )
}

function VenueLiquidationBoard({
  venues,
  onSelect,
}: {
  venues: Venue[]
  onSelect: (id: string) => void
}) {
  const withFlow = venues.filter((v) => v.liq || (v.status === 'live' && v.listedMarkets))
  const max = Math.max(1, ...withFlow.map((v) => v.liq?.totalUsd || 0))
  return (
    <Panel padding="p-5">
      <SectionTitle
        label="Liquidation flow by venue"
        hint="24h notional across BTC + ETH + SOL where the venue publishes it"
        accent="#ffd9a0"
      />
      <div className="mt-4 space-y-2.5">
        {withFlow.map((v) => {
          const total = v.liq?.totalUsd || 0
          const longShare = v.liq && v.liq.totalUsd > 0 ? v.liq.longUsd / v.liq.totalUsd : 0
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => onSelect(v.id)}
              className="w-full rounded-2xl border-2 border-white/[0.07] px-3.5 py-2.5 text-left transition-all duration-200 hover:border-white/20"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[12px] font-black uppercase tracking-[0.06em]">{v.name}</span>
                <span className="ps-tabular text-[12px] font-black" style={{ color: '#ffd9a0' }}>
                  {v.liq ? usd(total) : 'no feed'}
                </span>
              </div>
              <div className="mt-2 flex h-[6px] overflow-hidden rounded-full bg-white/[0.06]">
                {v.liq ? (
                  <>
                    <div style={{ width: `${longShare * 100}%`, background: '#ff9d9d' }} />
                    <div style={{ width: `${(1 - longShare) * 100}%`, background: C.green }} />
                  </>
                ) : (
                  <div style={{ width: `${(total / max) * 100}%`, background: 'rgba(255,255,255,0.12)' }} />
                )}
              </div>
              <div className="mt-1.5 flex justify-between text-[12px] uppercase tracking-[0.13em] text-white/40">
                <span>
                  {v.liq
                    ? `long ${usd(v.liq.longUsd)} · short ${usd(v.liq.shortUsd)}`
                    : v.status === 'live'
                      ? `${v.listedMarkets ?? 0} markets · no liquidation feed`
                      : 'no public liquidation feed'}
                </span>
                <span>{v.status === 'live' ? `${v.listedMarkets ?? 0} mkts` : v.status}</span>
              </div>
            </button>
          )
        })}
      </div>
    </Panel>
  )
}

function EmptyBoard({
  venue,
  loading,
  onReset,
  filters = [],
  unreachable = false,
}: {
  venue: string | null
  loading: boolean
  onReset: () => void
  filters?: string[]
  unreachable?: boolean
}) {
  return (
    <Panel padding="p-6" className="flex h-full flex-col justify-center">
      <div
        className="text-[12px] font-bold uppercase tracking-[0.2em]"
        style={{ color: unreachable ? C.warn : C.cyan }}
      >
        {unreachable
          ? 'sweep unreachable'
          : loading
            ? 'engine sweeping'
            : venue
              ? `no setups on ${venue}`
              : 'no setups match'}
      </div>
      <p className="mt-2 max-w-[560px] text-[12px] leading-relaxed text-white/50">
        {unreachable
          ? 'The engine could not be reached for this refresh, so there is nothing to rank yet. It retries on its own every few seconds — the board fills in as soon as the sweep answers.'
          : loading
            ? 'Reading live funding, open interest and volume for every venue in the roster.'
            : venue
              ? `No setup from ${venue} clears fees and slippage at the sizes we check in this sweep.`
              : 'No setup clears the filters you have on right now. The live sweep is unaffected — clear the filters and the full board comes straight back.'}
      </p>
      {filters.length ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {filters.map((f) => (
            <span
              key={f}
              className="rounded-full px-2.5 py-[3px] text-[12px] font-bold uppercase tracking-[0.12em]"
              style={{
                background: 'rgba(255,255,255,0.05)',
                color: 'rgba(255,255,255,0.6)',
                boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.1)',
              }}
            >
              {f}
            </span>
          ))}
        </div>
      ) : null}
      {!loading ? (
        <button
          type="button"
          onClick={onReset}
          className="mt-4 w-fit rounded-xl border-2 px-3.5 py-2 text-[12px] font-black uppercase tracking-[0.16em] transition-all duration-200 hover:-translate-y-[2px]"
          style={{ borderColor: `${C.cyan}88`, color: C.cyan, background: `${C.cyan}12` }}
        >
          clear filters
        </button>
      ) : null}
    </Panel>
  )
}

function StatPill({
  label,
  value,
  color,
  sub,
}: {
  label: string
  value: string
  color: string
  /** a small line under the number — "updated 12s ago" */
  sub?: string
}) {
  return (
    <div
      className="ps-panel rounded-xl border px-4 py-2.5"
      style={{
        borderColor: C.border,
        background: `linear-gradient(140deg, ${color}12, rgba(255,255,255,0.008))`,
        boxShadow: `inset 0 0 0 1px ${color}14`,
      }}
    >
      <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/45">{label}</div>
      <div className="ps-tabular mt-1 text-[19px] font-black leading-none" style={{ color }}>
        {value}
      </div>
      {sub ? (
        <div className="mt-1 text-[12px] uppercase tracking-[0.14em] text-white/35" title="this number only moves when a sweep finishes">
          {sub}
        </div>
      ) : null}
    </div>
  )
}

function FilterLabel({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <span className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.18em] text-white/40">
      <span style={{ color: C.cyan }}>{icon}</span>
      {text}
    </span>
  )
}
