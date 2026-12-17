import { useMemo, useState } from 'react'
import {
  Activity,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Droplets,
  Flame,
  Radio,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import { C, aliasTickers, agoLabel, dexColor, carryTone } from '../lib/format'
import { AssetLogo, VenueLogo } from '../lib/logos'
import { Chip, LiveDot, Panel, SectionTitle } from './ui-bits'

type FeedItem = {
  id: string
  kind: string
  severity: string
  title: string
  detail: string
  at: number
  ref: string | null
  base?: string | null
  score: number | null
  dexes?: string[]
}

type Detected = {
  key: string
  kind: string
  base: string
  score: number
  bestScore: number | null
  netApy: number | null
  oneShotPct?: number | null
  unverified?: boolean
  qualityLabel?: string | null
  riskGrade: string
  firstSeen: string
  lastSeen: string
  seenCount: number
}

const KIND_META: Record<
  string,
  { icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>; color: string; label: string }
> = {
  funding_arb: { icon: ArrowLeftRight, color: C.pos, label: 'funding spread' },
  funding_flip: { icon: Activity, color: C.neg, label: 'funding flip' },
  extreme_funding: { icon: Flame, color: C.purple, label: 'extreme funding' },
  volume_spike: { icon: TrendingUp, color: C.cyan, label: 'volume spike' },
  spread_wide: { icon: Droplets, color: C.pos, label: 'wide spread' },
  liquidation: { icon: ArrowDownRight, color: C.neg, label: 'liquidation' },
}

const SEVERITY_ORDER: Record<string, number> = { alert: 0, hot: 1, watch: 2 }

export function LiveFeed({
  items,
  detected,
  onPick,
  focusDexes,
  tall,
  query = '',
}: {
  items: FeedItem[]
  detected: Detected[]
  onPick: (ref: string) => void
  focusDexes: string[]
  tall?: boolean
  /** the global search box — it filters this list exactly like the board */
  query?: string
}) {
  const searched = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    const aliases = aliasTickers(q)
    return items.filter((it: any) => {
      const hay = [it.title, it.detail, it.base, (it.dexes || []).join(' '), it.kind].filter(Boolean).join(' ').toLowerCase()
      if (hay.includes(q)) return true
      return aliases.some((t) => String(it.base || '').toUpperCase() === t)
    })
  }, [items, query])

  const sorted = useMemo(
    () =>
      [...searched].sort((a, b) => {
        const s = (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3)
        if (s !== 0) return s
        return (b.at || 0) - (a.at || 0)
      }),
    [searched]
  )

  const filtered = focusDexes.length
    ? sorted.filter((i) => {
        const dexes = i.dexes || []
        if (!dexes.length) return !i.ref
        return focusDexes.some((d) => dexes.includes(d))
      })
    : sorted

  return (
    <Panel padding="p-5" className="ps-accent flex h-full flex-col">
      <SectionTitle
        label="Hottest right now"
        hint="detected, scored, streamed"
        accent={C.purple}
        right={
          <span className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.18em] text-white/40">
            <LiveDot color="#ff9d9d" size={7} /> live feed
          </span>
        }
      />

      <div className="ps-feed mt-4 flex-1 space-y-2.5 overflow-y-auto pr-1" style={{ maxHeight: tall ? 900 : 520 }}>
        {filtered.slice(0, tall ? 40 : 22).map((item, idx) => {
          const meta = KIND_META[item.kind] || { icon: Radio, color: C.cyan, label: item.kind }
          const Icon = meta.icon
          const fresh = item.at && Date.now() / 1000 - item.at < 3600
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => item.ref && onPick(item.ref)}
              className="ps-feed-item group flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-all duration-300"
              style={{
                borderColor: C.border,
                background: `linear-gradient(120deg, ${meta.color}0f, rgba(255,255,255,0.012))`,
                animationDelay: `${Math.min(idx * 40, 320)}ms`,
              }}
            >
              <span className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `${meta.color}14` }}>
                {item.base ? <AssetLogo base={item.base} size={26} /> : <Icon size={15} style={{ color: meta.color }} />}
                <span
                  className="absolute -bottom-1 -right-1 flex h-[15px] w-[15px] items-center justify-center rounded-full"
                  style={{ background: '#05070a', color: meta.color, boxShadow: `inset 0 0 0 1px ${meta.color}55` }}
                >
                  <Icon size={9} />
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-[13px] font-black tracking-[0.02em]">{item.title}</span>
                  {fresh ? (
                    <span
                      className="ps-new shrink-0 rounded-full px-2 py-[2px] text-[12px] font-black uppercase tracking-[0.16em]"
                      style={{ background: `${meta.color}22`, color: meta.color }}
                    >
                      new
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block truncate text-[12px] text-white/50">{item.detail}</span>
                {item.dexes?.length ? (
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {item.dexes.slice(0, 3).map((d, i) => (
                      <span key={`${d}-${i}`} className="flex items-center gap-1 rounded-md px-1.5 py-[2px]" style={{ background: 'rgba(255,255,255,0.04)' }}>
                        <VenueLogo id={d} name={d} size={13} />
                        <span className="text-[12px] font-bold uppercase tracking-[0.1em]" style={{ color: dexColor(d) }}>
                          {d}
                        </span>
                      </span>
                    ))}
                  </span>
                ) : null}
              </span>
              <span className="ps-tabular shrink-0 pt-1 text-[12px] uppercase tracking-[0.14em] text-white/30">
                {agoLabel(item.at)}
              </span>
            </button>
          )
        })}
        {!filtered.length ? (
          <div className="rounded-2xl border-2 border-white/10 p-6 text-center text-[12px] text-white/40">
            No signals match the current filters.
          </div>
        ) : null}
      </div>

      <div className="mt-5 border-t-2 border-white/[0.07] pt-4">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-bold uppercase tracking-[0.2em] text-white/40">
            Newly detected setups
          </span>
          <Chip size="sm" color={C.green}>
            <Sparkles size={10} className="mr-1 inline" />
            engine log
          </Chip>
        </div>
        <div className="mt-3 space-y-2">
          {detected.slice(0, 6).map((d) => {
            const rising = d.bestScore !== null && d.score >= d.bestScore
            return (
              <button
                key={d.key}
                type="button"
                onClick={() => onPick(d.key)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border-2 border-white/[0.08] px-3 py-2 text-left transition-all duration-300 hover:border-white/20 hover:bg-white/[0.03]"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[12px] font-bold">
                    {d.base} · {d.kind.replace('_', ' ')}
                  </span>
                  <span className="text-[12px] uppercase tracking-[0.12em] text-white/35">
                    first seen {agoLabel(d.firstSeen)} · {d.seenCount} sweeps
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {d.unverified ? (
                    <span
                      className="rounded-md px-2 py-[2px] text-[12px] font-black uppercase tracking-[0.1em]"
                      style={{ background: 'rgba(255,124,143,0.16)', color: C.neg, boxShadow: 'inset 0 0 0 1px rgba(255,124,143,0.4)' }}
                      title="no trustworthy net figure for this setup — see the Unverified / thin list"
                    >
                      unverified
                    </span>
                  ) : d.oneShotPct !== null && d.oneShotPct !== undefined ? (
                    <span className="ps-tabular text-[12px] font-black" style={{ color: carryTone(d.oneShotPct / 100) }}>
                      {(d.oneShotPct * 100).toFixed(2)}% one-shot
                    </span>
                  ) : d.netApy !== null && d.netApy !== undefined ? (
                    <span className="ps-tabular text-[12px] font-black" style={{ color: carryTone(d.netApy) }}>
                      {(d.netApy * 100).toFixed(1)}%
                    </span>
                  ) : null}
                  <span
                    className="ps-tabular text-[13px] font-black"
                    style={{ color: rising ? C.cyan : 'rgba(255,255,255,0.5)' }}
                  >
                    {Math.round(d.score)}
                  </span>
                  {rising ? (
                    <ArrowUpRight size={13} style={{ color: C.green }} />
                  ) : (
                    <ArrowDownRight size={13} style={{ color: 'rgba(255,255,255,0.35)' }} />
                  )}
                </span>
              </button>
            )
          })}
          {!detected.length ? (
            <div className="rounded-xl border-2 border-white/10 px-3 py-4 text-center text-[12px] text-white/35">
              The engine is still warming up its first sweep.
            </div>
          ) : null}
        </div>
      </div>
    </Panel>
  )
}

export function LiquidationTape({
  data,
}: {
  data:
    | {
        orders?: any[]
        byVenue?: any[]
        sample?: { perVenue: number; minUsd: number }
        stale?: boolean
        staleAt?: number
        staleReason?: string
        errored?: string[]
      }
    | undefined
}) {
  const orders = data?.orders || []
  const byVenue = data?.byVenue || []
  const perVenue = data?.sample?.perVenue ?? 25
  const minUsd = data?.sample?.minUsd ?? 5000
  const quiet = byVenue.filter((v) => v.error).map((v) => String(v.exchange).toLowerCase())
  return (
    <Panel padding="p-5">
      <SectionTitle
        label="Liquidation tape"
        hint={
          // measured: only the venues that actually publish a liquidation feed
          byVenue.length
            ? `${byVenue.length} venue${byVenue.length === 1 ? '' : 's'} publish a liquidation feed · ${byVenue
                .map((v) => String(v.exchange).toLowerCase())
                .join(' · ')}`
            : 'hyperliquid · aster · lighter'
        }
        accent="#ffd9a0"
        right={
          <span className="ps-tabular text-[12px] uppercase tracking-[0.16em] text-white/45">
            latest {perVenue} prints ≥ ${minUsd / 1000}K
          </span>
        }
      />
      {data?.stale ? (
        <div
          className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border-2 px-3 py-2 text-[12px]"
          style={{ borderColor: 'rgba(232,196,138,0.4)', background: 'rgba(232,196,138,0.08)', color: '#E8C48A' }}
        >
          <span className="font-black uppercase tracking-[0.14em]">last good tape</span>
          <span className="text-white/60">
            {data.staleAt ? `from ${agoLabel(data.staleAt)}` : 'from an earlier refresh'}
            {data.staleReason ? ` · ${data.staleReason}` : ''} — retrying
          </span>
        </div>
      ) : null}
      <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
        {byVenue.map((v) => {
          const total = (v.longUsd || 0) + (v.shortUsd || 0)
          const longShare = total ? (v.longUsd || 0) / total : 0
          return (
            <div
              key={v.exchange}
              className="rounded-2xl border-2 p-3"
              style={{
                borderColor: `${dexColor(v.exchange.toLowerCase())}33`,
                background: 'rgba(255,255,255,0.02)',
              }}
            >
              <div className="text-[12px] font-black uppercase tracking-[0.16em] text-white/55">
                {v.exchange}
              </div>
              <div className="ps-tabular mt-1.5 text-[16px] font-black">
                {v.error && !total ? (
                  <span className="text-[12px] font-black uppercase tracking-[0.14em]" style={{ color: '#E8C48A' }}>
                    did not answer
                  </span>
                ) : (
                  `$${Math.round(total).toLocaleString('en-US')}`
                )}
              </div>
              <div className="mt-2 flex h-[6px] overflow-hidden rounded-full bg-white/[0.07]">
                <div style={{ width: `${longShare * 100}%`, background: '#ff9d9d' }} />
                <div style={{ width: `${(1 - longShare) * 100}%`, background: C.green }} />
              </div>
              <div className="mt-1.5 flex justify-between text-[12px] uppercase tracking-[0.12em] text-white/40">
                <span>long {Math.round(longShare * 100)}%</span>
                <span>{v.orders || 0} prints</span>
                <span>short {Math.round((1 - longShare) * 100)}%</span>
              </div>
            </div>
          )
        })}
      </div>
      <div className="ps-feed mt-4 space-y-1.5" style={{ maxHeight: 210, overflowY: 'auto' }}>
        {orders.slice(0, 14).map((o, i) => (
          <div
            key={`${o.exchange}-${o.ts}-${i}`}
            className="flex items-center justify-between gap-3 rounded-xl border-2 border-white/[0.06] px-3 py-2"
          >
            <span className="flex items-center gap-2">
              <span
                className="rounded-lg px-2 py-[2px] text-[12px] font-black uppercase tracking-[0.14em]"
                style={{
                  background: o.side === 'long' ? '#ff9d9d22' : `${C.green}22`,
                  color: o.side === 'long' ? '#ff9d9d' : C.green,
                }}
              >
                {o.side}
              </span>
              <span className="text-[12px] font-bold">{o.exchange}</span>
            </span>
            <span className="ps-tabular text-[12px] font-black">
              ${Math.round(o.usd || 0).toLocaleString('en-US')}
            </span>
            <span className="ps-tabular text-[12px] uppercase tracking-[0.12em] text-white/30">
              {agoLabel(o.ts)}
            </span>
          </div>
        ))}
        {!orders.length ? (
          <div className="rounded-xl border-2 border-white/10 px-3 py-4 text-center text-[12px] text-white/35">
            {quiet.length
              ? `${quiet.join(', ')} did not answer — the tape is empty because the feeds are quiet, not because nothing was liquidated. Retrying.`
              : 'No large liquidations in the window for this asset.'}
          </div>
        ) : null}
      </div>
    </Panel>
  )
}


export function DetectedPanel({
  detected,
  onPick,
  query = '',
}: {
  detected: Detected[]
  onPick: (ref: string) => void
  query?: string
}) {
  const [showNoApr, setShowNoApr] = useState(false)
  const searched = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return detected
    const aliases = aliasTickers(q)
    return detected.filter((d: any) => {
      const hay = [d.title, d.detail, d.base, d.kind, (d.dexes || []).join(' ')].filter(Boolean).join(' ').toLowerCase()
      if (hay.includes(q)) return true
      return aliases.some((t) => String(d.base || '').toUpperCase() === t)
    })
  }, [detected, query])

  // an entry with no APR is not a yield — it stays out of the list unless asked
  const withApr = useMemo(() => searched.filter((d: any) => d.netApy !== null && d.netApy !== undefined), [searched])
  const withoutApr = useMemo(() => searched.filter((d: any) => d.netApy === null || d.netApy === undefined), [searched])
  const shown = showNoApr ? [...withApr, ...withoutApr] : withApr
  return (
    <Panel padding="p-5">
      <SectionTitle
        label="Newly detected setups"
        hint="the engine logs every setup it finds while the tab stays open"
        accent={C.cyan}
        right={
          <span className="ps-tabular text-[12px] uppercase tracking-[0.16em] text-white/45">
            {shown.length} of {detected.length} logged
            {withoutApr.length ? ` · ${withoutApr.length} without APR hidden` : ''}
          </span>
        }
      />
      <div className="mt-4 grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
        {shown.map((d) => {
          const rising = d.bestScore !== null && d.score >= d.bestScore
          return (
            <button
              key={d.key}
              type="button"
              onClick={() => onPick(d.key)}
              className="flex items-center justify-between gap-3 rounded-2xl border-2 border-white/[0.08] px-3.5 py-2.5 text-left transition-all duration-200 hover:-translate-y-[2px] hover:border-white/20"
            >
              <span className="min-w-0">
                <span className="block truncate text-[12px] font-black">
                  {d.base} <span className="font-bold text-white/45">· {d.kind.replace(/_/g, ' ')}</span>
                </span>
                <span className="text-[12px] uppercase tracking-[0.14em] text-white/35">
                  first seen {agoLabel(d.firstSeen)} · {d.seenCount} sweeps · {d.riskGrade}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {d.netApy !== null && d.netApy !== undefined ? (
                  <span
                    className="ps-tabular text-[12px] font-black"
                    style={{ color: carryTone(d.netApy) }}
                  >
                    {(d.netApy * 100).toFixed(1)}%
                  </span>
                ) : null}
                <span className="ps-tabular text-[14px] font-black" style={{ color: rising ? C.cyan : 'rgba(255,255,255,0.5)' }}>
                  {Math.round(d.score)}
                </span>
                {rising ? (
                  <ArrowUpRight size={13} style={{ color: C.green }} />
                ) : (
                  <ArrowDownRight size={13} style={{ color: 'rgba(255,255,255,0.35)' }} />
                )}
              </span>
            </button>
          )
        })}
        {withoutApr.length ? (
          <button
            type="button"
            onClick={() => setShowNoApr((v) => !v)}
            className="mt-3 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
            style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.7)' }}
          >
            {showNoApr ? 'hide' : 'show'} {withoutApr.length} entr{withoutApr.length === 1 ? 'y' : 'ies'} with no APR
          </button>
        ) : null}
        {!shown.length ? (
          <p className="text-[12px] leading-relaxed text-white/40">
            {withoutApr.length
              ? `${withoutApr.length} entr${withoutApr.length === 1 ? 'y is' : 'ies are'} logged with no APR to show yet — reveal them above.`
              : 'The log fills as the engine detects setups — keep the command center open and it records each one with a first-seen time and the score it peaked at.'}
          </p>
        ) : null}
      </div>
    </Panel>
  )
}
