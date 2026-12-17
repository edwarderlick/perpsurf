import { useState } from 'react'
import { ChevronDown, Lock, Radio, Satellite } from 'lucide-react'
import { C, agoLabel, usd } from '../lib/format'
import { VenueLogo } from '../lib/logos'
import { Chip, LiveDot, Panel, SectionTitle } from './ui-bits'

export type Venue = {
  id: string
  name: string
  handle?: string | null
  status: 'live' | 'partial' | 'limited' | 'no-feed' | 'loading'
  group?: string
  chain?: string | null
  blurb?: string | null
  listedMarkets?: number | null
  marketsTotal?: number | null
  marketsWithFunding?: number | null
  marketsNoFunding?: number | null
  assets?: number | null
  oiUsd?: number | null
  vol24h?: number | null
  avgFundingApr?: number | null
  topMarket?: { base: string; oiUsd: number; key: string } | null
  liq?: { window: string; symbols: string[]; totalUsd: number; longUsd: number; shortUsd: number } | null
  fields?: { price: number; funding: number; oi: number; volume: number } | null
  /** what the venue tab needs to explain an empty board honestly */
  funding?: {
    covered: number
    total: number
    defaultRateCount: number
    defaultRatePct: number
    topRate: { n: number; rate: number; intervalHours: number | null } | null
  } | null
  hasBook?: boolean
  bookVenue?: boolean
  feedError?: string | null
  feedMs?: number | null
  feedPending?: boolean
  feedStale?: boolean
}

/**
 * The badge says what is actually flowing. A venue only earns "LIVE FEED" when
 * funding is being read; price-only venues are labelled as such, and a venue
 * whose feed just failed says so instead of claiming to be live.
 */
export const STATUS_META: Record<
  string,
  { label: string; color: string; short: string; icon: typeof Radio }
> = {
  live: { label: 'Live feed', color: C.pos, short: 'funding + price', icon: Radio },
  partial: { label: 'Partial feed', color: C.warn, short: 'no funding', icon: Satellite },
  limited: { label: 'Limited data', color: C.warn, short: 'liquidations only', icon: Satellite },
  'no-feed': { label: 'No live feed', color: 'rgba(255,255,255,0.34)', short: 'awaiting feed', icon: Lock },
  loading: { label: 'Loading feed', color: C.cyan, short: 'loading', icon: Radio },
}

export function venueTone(status: string) {
  return STATUS_META[status]?.color || 'rgba(255,255,255,0.3)'
}

/* ------------------------------------------------------------------ tab bar */

export function DexTabs({
  venues,
  active,
  onChange,
}: {
  venues: Venue[]
  active: string
  onChange: (id: string) => void
}) {
  const live = venues.filter((v) => v.status === 'live' || v.status === 'partial')
  return (
    <div
      className="sticky top-0 z-40 -mx-4 mb-1 border-b px-4 backdrop-blur-xl"
      style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.95) 60%, rgba(0,0,0,0.74) 100%)', borderColor: C.border }}
    >
      {/*
        * 18 venues do not fit one row at 1600px, and a chip sliced at the right
        * edge reads as a broken label. From 1280px the row wraps instead, so
        * every venue — Pacifica included — is fully visible; below that it
        * scrolls, with a fade so the cut is clearly "more to the right".
        */}
      <div className="relative">
        <div className="flex items-stretch gap-2 overflow-x-auto py-3 xl:flex-wrap xl:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <Tab
          label="All venues"
          sub={`${live.length} live`}
          color={C.cyan}
          status="live"
          active={active === 'all'}
          onClick={() => onChange('all')}
          wide
        />
        <span className="my-1.5 w-[1px] shrink-0 bg-white/[0.09]" />
        {venues.map((v) => (
          <Tab
            key={v.id}
            venueId={v.id}
            label={v.name}
            sub={
              (v.status === 'live' || v.status === 'partial') && v.listedMarkets
                ? `${v.listedMarkets} mkts`
                : v.status === 'live'
                  ? '…'
                  : v.status === 'loading' || v.feedPending
                    ? 'loading'
                    : STATUS_META[v.status]?.short
            }
            color={venueTone(v.status)}
            status={v.status}
            active={active === v.id}
            onClick={() => onChange(v.id)}
          />
        ))}
        </div>
        <div
          className="pointer-events-none absolute inset-y-0 right-0 w-10 xl:hidden"
          style={{ background: 'linear-gradient(90deg, rgba(11,14,19,0), rgba(11,14,19,0.92))' }}
        />
      </div>
    </div>
  )
}

function Tab({
  label,
  sub,
  color,
  status,
  active,
  onClick,
  wide,
  venueId,
}: {
  label: string
  sub: string
  color: string
  status: string
  active: boolean
  onClick: () => void
  wide?: boolean
  venueId?: string
}) {
  const muted = status === 'no-feed'
  const dot = status === 'live' ? C.pos : status === 'loading' ? C.cyan : muted ? 'rgba(255,255,255,0.32)' : C.warn
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative flex shrink-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-all duration-200"
      style={{
        borderColor: active ? `${color}99` : C.border,
        background: active
          ? `linear-gradient(150deg, ${color}1f, rgba(255,255,255,0.015))`
          : 'rgba(255,255,255,0.012)',
        boxShadow: active ? `0 0 22px -8px ${color}, inset 0 0 26px -16px ${color}` : 'none',
        minWidth: wide ? 132 : undefined,
      }}
    >
      <span
        className="relative flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg"
        style={{
          background: active ? `${color}14` : 'rgba(255,255,255,0.04)',
          boxShadow: `inset 0 0 0 1px ${active ? `${color}44` : 'rgba(255,255,255,0.06)'}`,
        }}
      >
        {venueId ? (
          <VenueLogo id={venueId} name={label} size={19} />
        ) : (
          <span className="text-[13px] font-black" style={{ color: active ? color : 'rgba(255,255,255,0.6)' }}>
            ✳
          </span>
        )}
        <span
          className="absolute -bottom-[2px] -right-[2px] flex h-[8px] w-[8px] items-center justify-center rounded-full"
          style={{ background: dot, boxShadow: '0 0 0 2px #05070a' }}
        >
          {status === 'live' && active ? (
            <span className="ps-ping absolute inset-0 rounded-full" style={{ background: dot }} />
          ) : null}
        </span>
      </span>
      <span className="min-w-0">
        {/* A line-height of 1 clips the caps and the descenders on a phone, so the
            labels keep a real line box and a ceiling on their width instead of
            being cut off mid-glyph by the scrolling strip. */}
        <span
          className="block max-w-[34vw] truncate text-[13px] font-black uppercase leading-[1.2] tracking-[0.04em] sm:max-w-none"
          style={{ color: active ? '#fff' : muted ? 'rgba(255,255,255,0.46)' : 'rgba(255,255,255,0.8)' }}
        >
          {label}
        </span>
        <span
          className="mt-[4px] block max-w-[34vw] truncate text-[12px] font-bold uppercase leading-[1.25] tracking-[0.14em] sm:max-w-none"
          style={{ color: active ? color : 'rgba(255,255,255,0.32)' }}
        >
          {sub}
        </span>
      </span>
      {active ? (
        <span className="absolute -bottom-[3px] left-2.5 right-2.5 h-[2px] rounded-full" style={{ background: color }} />
      ) : null}
    </button>
  )
}

/* ------------------------------------------------------- coverage (support) */

export function CoverageStrip({
  venues,
  active,
  onSelect,
}: {
  venues: Venue[]
  active: string
  onSelect: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const live = venues.filter((v) => v.status === 'live')
  const partial = venues.filter((v) => v.status === 'partial' || v.status === 'limited')
  const loading = venues.filter((v) => v.status === 'loading' || (v.feedPending && !(v.listedMarkets && v.listedMarkets > 0)))
  const none = venues.filter((v) => v.status === 'no-feed' && !v.feedPending)
  return (
    <Panel padding="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-bold uppercase tracking-[0.2em] text-white/45">coverage</span>
          <Chip size="sm" active color={C.green} onClick={() => setOpen((v) => !v)}>
            <Radio size={9} className="mr-1 inline" />
            {live.length} live
          </Chip>
          <Chip size="sm" active color={C.cyan} onClick={() => setOpen((v) => !v)}>
            <Satellite size={9} className="mr-1 inline" />
            {partial.length} partial feed
          </Chip>
          {loading.length ? (
            <Chip size="sm" active color={C.cyan} onClick={() => setOpen((v) => !v)}>
              <Radio size={9} className="mr-1 inline" />
              {loading.length} loading
            </Chip>
          ) : null}
          {none.length ? (
            <Chip size="sm" onClick={() => setOpen((v) => !v)}>
              <Lock size={9} className="mr-1 inline" />
              {none.length} awaiting feed
            </Chip>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1.5 rounded-xl border-2 border-white/[0.1] px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.16em] text-white/65 transition-all duration-200 hover:border-white/25 hover:text-white"
        >
          {open ? 'hide details' : 'venue details'}
          <ChevronDown size={11} className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
        </button>
      </div>

      {open ? (
        <div className="ps-drawer mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {venues.map((v) => {
            const meta = STATUS_META[v.status] || STATUS_META['no-feed']
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => onSelect(v.id)}
                className="ps-panel rounded-xl border p-3 text-left transition-all duration-200"
                style={{
                  borderColor: active === v.id ? `${meta.color}aa` : C.border,
                  background: active === v.id ? `${meta.color}12` : 'rgba(255,255,255,0.012)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <VenueLogo id={v.id} name={v.name} size={20} />
                    {/* a name that has to truncate still shows in full on hover */}
                    <span
                      className="truncate text-[12.5px] font-black uppercase leading-[1.2] tracking-[0.04em]"
                      title={v.name}
                    >
                      {v.name}
                    </span>
                  </span>
                  <span
                    className="shrink-0 text-[12px] font-bold uppercase tracking-[0.16em]"
                    style={{ color: meta.color }}
                  >
                    {meta.label}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-2 text-[12px] uppercase tracking-[0.14em] text-white/45">
                  {v.handle ? <span style={{ color: `${meta.color}cc` }}>{v.handle}</span> : null}
                  {v.chain && v.chain !== '—' ? <span>· {v.chain}</span> : null}
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {(['price', 'funding', 'oi', 'volume'] as const).map((f) => {
                    const on = !!(v.fields && v.fields[f] > 0)
                    return (
                      <span
                        key={f}
                        className="rounded-md border px-1.5 py-[1px] text-[12px] font-black uppercase tracking-[0.12em]"
                        style={{
                          borderColor: on ? `${meta.color}66` : 'rgba(255,255,255,0.1)',
                          color: on ? meta.color : 'rgba(255,255,255,0.28)',
                          background: on ? `${meta.color}12` : 'transparent',
                        }}
                      >
                        {f}
                      </span>
                    )
                  })}
                </div>
                <div className="ps-tabular mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-white/60">
                  {v.status === 'live' || (v.status === 'partial' && (v.marketsTotal ?? v.listedMarkets ?? 0) > 0) ? (
                    <>
                      <span title="the same list the markets table below shows">
                        <b className="text-white/80">{v.marketsTotal ?? v.listedMarkets ?? 0}</b> markets
                        {v.marketsNoFunding ? (
                          <span className="text-white/45"> · {v.marketsWithFunding} with funding</span>
                        ) : null}
                      </span>
                      <span>
                        OI <b className="text-white/80">{usd(v.oiUsd ?? 0)}</b>
                      </span>
                      <span>
                        24h <b className="text-white/80">{usd(v.vol24h ?? 0)}</b>
                      </span>
                    </>
                  ) : v.liq ? (
                    <span>
                      liq 24h <b className="text-white/80">{usd(v.liq.totalUsd)}</b> ({v.liq.symbols.join('/')})
                    </span>
                  ) : (
                    <span className="text-white/35">{v.blurb || 'No live feed yet.'}</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      ) : null}
    </Panel>
  )
}

/* ---------------------------------------------------------- venue headline */

export function VenueHeader({
  venue,
  onBack,
}: {
  venue: Venue
  onBack: () => void
}) {
  const meta = STATUS_META[venue.status] || STATUS_META['no-feed']
  const Icon = meta.icon
  return (
    <Panel padding="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <span
              className="flex h-[38px] w-[38px] items-center justify-center rounded-xl"
              style={{ background: `${meta.color}14`, boxShadow: `inset 0 0 0 1px ${meta.color}33` }}
            >
              <VenueLogo id={venue.id} name={venue.name} size={26} />
            </span>
            <h2 className="text-[26px] font-black leading-[1.08] tracking-[-0.02em] sm:text-[32px]">
              {venue.name}
            </h2>
            <span
              className="flex items-center gap-1.5 rounded-full border-2 px-2.5 py-1 text-[12px] font-black uppercase tracking-[0.16em]"
              style={{ borderColor: `${meta.color}66`, color: meta.color, background: `${meta.color}12` }}
            >
              <Icon size={10} />
              {meta.label}
            </span>
            {venue.handle ? (
              <span className="text-[12px] font-bold tracking-[0.06em] text-white/40">{venue.handle}</span>
            ) : null}
          </div>
          <p className="mt-2 max-w-[640px] text-[12px] leading-relaxed text-white/50">
            {venue.blurb}
            {venue.chain && venue.chain !== '—' ? ` · ${venue.chain}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="rounded-xl border-2 border-white/[0.12] px-3.5 py-2 text-[12px] font-black uppercase tracking-[0.16em] text-white/60 transition-all duration-200 hover:-translate-y-[2px] hover:border-white/30 hover:text-white"
        >
          ← all venues
        </button>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
        <VenueStat
          label="markets listed"
          value={
            venue.marketsTotal ?? venue.listedMarkets
              ? `${venue.marketsTotal ?? venue.listedMarkets}${
                  venue.marketsNoFunding ? ` · ${venue.marketsWithFunding} with funding` : ''
                }`
              : '—'
          }
          color={C.cyan}
        />
        <VenueStat label="open interest" value={venue.oiUsd ? usd(venue.oiUsd) : '—'} color={C.cyan} />
        <VenueStat label="24h volume" value={venue.vol24h ? usd(venue.vol24h) : '—'} color={C.purple} />
        <VenueStat
          label="avg funding"
          value={venue.avgFundingApr ? `${(venue.avgFundingApr * 100).toFixed(1)}%` : '—'}
          color={C.green}
        />
        <VenueStat
          label="liquidations · 24h"
          value={venue.liq ? usd(venue.liq.totalUsd) : '—'}
          sub={
            venue.liq
              ? `${venue.liq.symbols.join(' / ')} · long ${usd(venue.liq.longUsd)}`
              : 'not published to Surf yet'
          }
          color="#ffd9a0"
        />
      </div>
    </Panel>
  )
}

function VenueStat({
  label,
  value,
  sub,
  color,
}: {
  label: string
  value: string
  sub?: string
  color: string
}) {
  return (
    <div
      className="rounded-2xl border-2 px-3.5 py-2.5"
      style={{ borderColor: `${color}26`, background: `linear-gradient(150deg, ${color}12, rgba(255,255,255,0.012))` }}
    >
      <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/40">{label}</div>
      <div className="ps-tabular mt-1 text-[17px] font-black leading-none" style={{ color }}>
        {value}
      </div>
      {sub ? <div className="mt-1 text-[12px] uppercase tracking-[0.13em] text-white/32">{sub}</div> : null}
    </div>
  )
}

/* -------------------------------------------------------------- empty states */

export function NoFeedPanel({
  venue,
  onBack,
  onAll,
}: {
  venue: Venue
  onBack: () => void
  onAll: () => void
}) {
  const meta = STATUS_META[venue.status] || STATUS_META['no-feed']
  const limited = venue.status === 'limited'
  return (
    <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
      <Panel padding="p-6">
        <SectionTitle label={limited ? 'limited data' : 'no live feed'} hint={venue.handle || ''} accent={meta.color} />
        <p className="mt-3 text-[12.5px] leading-relaxed text-white/60">
          {limited
            ? `${venue.name} does not publish a public funding, mark or open-interest feed that Surf can read yet, so PerpSurf will not invent one. What we do read from ${venue.name} is its liquidation flow — shown alongside.`
            : `${venue.name} has no public market feed in Surf yet, so there is nothing honest to chart. This tab stays in place and lights up the moment a feed lands — no estimates, no placeholders.`}
        </p>

        <div className="mt-5 space-y-2.5">
          {(limited
            ? [
                ['reading now', 'Liquidation prints (price, side, size, USD notional)'],
                ['not published', 'Funding rate, mark/index price, open interest, volume'],
                ['the moment it lands', 'Funding-arb legs, spread detection, depth and OI will appear on this tab automatically'],
              ]
            : [
                ['status', 'Tracked, awaiting a public feed'],
                ['not published', 'Everything — no funding, mark, OI, volume or liquidation feed'],
                ['the moment it lands', 'The tab fills with funding, spreads, depth and a full opportunity board'],
              ]
          ).map(([k, v]) => (
            <div key={k} className="flex gap-3 rounded-2xl border-2 border-white/[0.07] px-3.5 py-2.5">
              <span
                className="w-[104px] shrink-0 text-[12px] font-black uppercase tracking-[0.16em]"
                style={{ color: meta.color }}
              >
                {k}
              </span>
              <span className="text-[12px] leading-relaxed text-white/55">{v}</span>
            </div>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="rounded-xl border-2 px-4 py-2 text-[12px] font-black uppercase tracking-[0.16em] transition-all duration-200 hover:-translate-y-[2px]"
            style={{ borderColor: `${C.cyan}88`, color: C.cyan, background: `${C.cyan}12` }}
          >
            ← all venues
          </button>
          <button
            type="button"
            onClick={onAll}
            className="rounded-xl border-2 border-white/[0.12] px-4 py-2 text-[12px] font-black uppercase tracking-[0.16em] text-white/60 transition-all duration-200 hover:-translate-y-[2px] hover:border-white/30 hover:text-white"
          >
            see the live board
          </button>
        </div>
      </Panel>

      <LiquidationOnly venue={venue} />
    </div>
  )
}

function LiquidationOnly({ venue }: { venue: Venue }) {
  const api = venue.liq
  const hasFlow = !!api
  return (
    <Panel padding="p-6">
      <SectionTitle label="liquidation flow" hint={api ? api.window : 'none available'} accent="#ffd9a0" />
      {hasFlow ? (
        <>
          <div className="ps-tabular mt-3 text-[34px] font-black leading-none" style={{ color: '#ffd9a0' }}>
            {usd(api!.totalUsd)}
          </div>
          <div className="mt-1 text-[12px] uppercase tracking-[0.16em] text-white/35">
            {api!.symbols.join(' + ')} notional liquidated · last 24h
          </div>
          <div className="mt-4 space-y-3">
            <Bar label="longs liquidated" value={api!.longUsd} max={api!.totalUsd || 1} color={C.purple} />
            <Bar label="shorts liquidated" value={api!.shortUsd} max={api!.totalUsd || 1} color={C.green} />
          </div>
          <p className="mt-4 text-[12px] leading-relaxed text-white/40">
            Prints are read straight from {venue.name}. They are the only ${venue.name} numbers on this board —
            everything else waits for a real feed.
          </p>
        </>
      ) : (
        <p className="mt-3 text-[12px] leading-relaxed text-white/45">
          No liquidation prints from {venue.name} in the window Surf publishes. Nothing to show yet.
        </p>
      )}
    </Panel>
  )
}

function Bar({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  const pct = max > 0 ? Math.max(1.5, Math.min(100, (value / max) * 100)) : 0
  return (
    <div>
      <div className="flex items-center justify-between text-[12px] uppercase tracking-[0.15em] text-white/40">
        <span>{label}</span>
        <span className="ps-tabular font-black" style={{ color }}>
          {usd(value)}
        </span>
      </div>
      <div className="mt-1.5 h-[6px] overflow-hidden rounded-full bg-white/[0.06]">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  )
}

export function LiveDotInline({ color }: { color: string }) {
  return <LiveDot color={color} size={6} />
}
