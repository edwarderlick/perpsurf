import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Eye, Filter, RefreshCw } from 'lucide-react'
import { Chip, LiveDot, Panel, SectionTitle, Skeleton } from './ui-bits'
import { VenueLogo } from '../lib/logos'
import { C, agoLabel, apr, carryTone, fundingView, qualityOf, usd } from '../lib/format'

/**
 * Why a venue tab has nothing on it — answered from data, not from prose.
 *
 * Every reason here is computed from something we actually measured: whether the
 * venue publishes a funding feed at all, how much of its board is one repeated
 * placeholder rate, whether it publishes an order book, and how many of its own
 * setups the current filters are holding back. When a reason cannot be
 * established, it is not printed.
 */
export type VenueFundingFacts = {
  covered: number
  total: number
  defaultRateCount: number
  defaultRatePct: number
  topRate: { n: number; rate: number; intervalHours: number | null } | null
} | null

function reasonChips(
  venue: any,
  facts: VenueFundingFacts,
  rows: any[],
  visible: number,
  ranked: number,
  hidden?: { count: number; unverified: number; unprofitable: number } | null,
  markets?: any[]
): { text: string; tone: 'warn' | 'info' }[] {
  const out: { text: string; tone: 'warn' | 'info' }[] = []
  const fundingField = venue?.fields?.funding ?? 0
  const total = rows.length
  const verified = rows.filter((o) => qualityOf(o).verified).length
  const profitable = rows.filter((o) => o.profitable).length
  // two different kinds of hidden, and they must never be confused: setups the
  // trust gate keeps off the board (data quality), and setups the user's own
  // filters hide. Blaming a filter that is not on would be a lie.
  const hiddenByTrust = hidden?.count ?? Math.max(0, total - ranked)
  const hiddenByFilters = Math.max(0, ranked - visible)

  // 0. still landing, or serving last-good while a refresh is in flight
  if (venue?.status === 'loading' || (venue?.feedPending && !(venue?.listedMarkets > 0))) {
    out.push({
      text: `this venue is still answering — the tab fills the moment the feed lands`,
      tone: 'info',
    })
    return out
  }
  if (venue?.feedStale || venue?.feedPending) {
    out.push({
      text: venue?.lastGoodAt
        ? `this venue's API did not answer the last sweep — showing its last good data from ${agoLabel(
            venue.lastGoodAt,
            Date.now()
          )}`
        : `this venue's API did not answer the last sweep, and there is no previous fetch to fall back on yet`,
      tone: 'warn',
    })
  }

  // 1. no funding feed at all
  if (!fundingField) {
    out.push({
      text: `prices only — this venue publishes no funding rate, so no funding pair can be built from it`,
      tone: 'warn',
    })
  }

  // 2. a repeated placeholder rate (the bulk case: one rate on every market)
  if (facts && facts.defaultRatePct >= 0.5 && facts.topRate) {
    const pctLabel = (facts.topRate.rate * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
    const hours = facts.topRate.intervalHours ? `${facts.topRate.intervalHours}h` : 'interval n/a'
    const aprPct = facts.topRate.intervalHours
      ? (facts.topRate.rate * (24 / facts.topRate.intervalHours) * 365 * 100).toFixed(1)
      : null
    out.push({
      text: `${facts.defaultRateCount} of ${facts.total} markets report the same placeholder funding value (${pctLabel}% / ${hours}${aprPct ? ` = ${aprPct}% APR` : ''}) — one repeated rate cannot be arbitraged against itself`,
      tone: 'warn',
    })
  }

  // 3. no order book to measure depth on
  if (fundingField && !venue?.bookVenue) {
    out.push({
      text: `no order book published (quote-driven), so we cannot measure depth at $10k on its legs — none of its setups can be ranked, and they are listed under “Not ranked: unprofitable, extreme or too thin”`,
      tone: 'info',
    })
  }

  // 4a. setups exist but the trust gate keeps them off the board
  if (hiddenByTrust > 0) {
    const parts: string[] = []
    if (hidden?.unverified) parts.push(`${hidden.unverified} unverified`)
    if (hidden?.unprofitable) parts.push(`${hidden.unprofitable} unprofitable after fees`)
    out.push({
      text: `${hiddenByTrust} of this venue's ${total} setup${total === 1 ? '' : 's'} ${hiddenByTrust === 1 ? 'is' : 'are'} kept off the ranked board${parts.length ? ` (${parts.join(', ')})` : ''} — reveal them with the button below`,
      tone: 'info',
    })
  }

  // 4b. setups the user's own filters are hiding (only when filters are on)
  if (hiddenByFilters > 0) {
    out.push({
      text: `${hiddenByFilters} ranked setup${hiddenByFilters === 1 ? '' : 's'} on this venue ${hiddenByFilters === 1 ? 'is' : 'are'} hidden by your current filters`,
      tone: 'info',
    })
  }

  // 4c. the venue publishes funding, but every rate sits on top of the
  // cross-venue median — there is no gap here to trade, and that is a
  // measurement, not a guess
  // "comparable" = a market that also trades somewhere else, so a gap exists to
  // measure at all. The middle of that book is the honest summary: a handful of
  // outliers does not make a venue tradable.
  const comparable = (markets || []).filter(
    (m) => typeof m?.fundingVsMedianApr === 'number' && (m?.venueCount ?? 0) > 1
  )
  const allMarkets = markets || []
  if (comparable.length >= 3) {
    const gaps = comparable.map((m) => Math.abs(m.fundingVsMedianApr) * 100).sort((a, b) => a - b)
    const median = gaps[Math.floor(gaps.length / 2)]
    if (median < 2) {
      // measured, not asserted: we know exactly which markets ended up in a setup
      const inSetup = allMarkets.filter((m) => m?.inSetup).length
      out.push({
        text:
          `its funding is within ${median.toFixed(1)}% APR of the cross-venue median at the median of its ${comparable.length} comparable markets` +
          (inSetup === 0
            ? `, and none of its ${allMarkets.length} markets is part of a setup in this sweep — the widest pair on each asset is between two other venues`
            : `, so it only appears in a setup where the gap is genuinely wider`),
        tone: 'info',
      })
    }
  }

  /**
   * 4d. the venue publishes a book and funding, but no pair on it cleared the
   * gates this sweep. The reason is measured, not asserted: the engine marks
   * exactly which markets ended up as legs of a hedged setup, so we can say
   * whether nothing paired at all or whether the pairs were held back.
   */
  if (!total && fundingField && venue?.bookVenue) {
    const inSetup = allMarkets.filter((m) => m?.inSetup).length
    out.push({
      text:
        inSetup === 0
          ? `none of its ${allMarkets.length} markets is part of a pair in this sweep — on every asset it lists, the widest funding gap was between two other venues`
          : `${inSetup} of its ${allMarkets.length} markets ${inSetup === 1 ? 'is a leg' : 'are legs'} in setups this sweep, but none of those setups clears the board gates — they are listed under “Not ranked: unprofitable, extreme or too thin”`,
      tone: 'info',
    })
  }

  // 5. nothing cleared the bar at all — and the reason has to be the real one
  if (!total && fundingField) {
    const placeholder = facts && facts.defaultRatePct >= 0.5
    const bookless = !venue?.bookVenue
    if (placeholder) {
      out.push({
        text: `its funding is a repeated placeholder value, so there is no genuine gap to trade — nothing to rank here until the venue publishes real quotes`,
        tone: 'warn',
      })
    } else if (bookless) {
      out.push({
        text: `no pair from this venue can be verified: it publishes no order book, so we cannot measure depth at $10k or $50k`,
        tone: 'warn',
      })
    } else {
      out.push({
        text: `every pair from this venue is unverified in this sweep (a leg's book could not be read, or its funding looks wrong) — depth and funding are checked again on every sweep`,
        tone: 'info',
      })
    }
  }

  // 5b. the cause is data quality on every candidate, not the cost of the trade
  if (!total && fundingField && (facts?.defaultRatePct ?? 0) >= 0.5) {
    out.push({
      text: `every pair here is priced off a repeated placeholder rate, so there is no genuine funding gap to rank`,
      tone: 'warn',
    })
  }

  // 6. everything is unverified / unprofitable
  if (total && !verified) {
    out.push({
      text: `all ${total} of its setups are unverified (thin or unreadable books) — none can be ranked on the Real edge board`,
      tone: 'warn',
    })
  }
  if (total && verified && !profitable) {
    out.push({
      text: `${verified} verified setup${verified === 1 ? '' : 's'}, none profitable after fees at the sizes we check`,
      tone: 'warn',
    })
  }

  return out
}

export function VenueDiagnosis({
  venue,
  rows,
  visible,
  ranked,
  hidden,
  filters,
  showUnverified,
  showUnprofitable,
  onToggleUnverified,
  onToggleUnprofitable,
  onRevealHidden,
  onClearFilters,
  onSelect,
  caution,
  markets,
  marketsLoading,
}: {
  venue: any
  rows: any[]
  visible: number
  /** how many of `rows` the trust gate lets onto the ranked board */
  ranked: number
  /** exactly which rows the reveal button will bring back, and why */
  hidden?: { count: number; unverified: number; unprofitable: number } | null
  filters: string[]
  showUnverified: boolean
  showUnprofitable: boolean
  onToggleUnverified: () => void
  onToggleUnprofitable: () => void
  /** reveals exactly the setups counted in `hidden`, whatever mix they are */
  onRevealHidden: () => void
  /**
   * The venue's own caution tier: setups that are on the board but currently
   * hidden by the user's filters. The button says how many and delivers them.
   */
  caution?: { total: number; hidden: number } | null
  onClearFilters: () => void
  onSelect: (key: string) => void
  markets: any[]
  marketsLoading: boolean
}) {
  const facts: VenueFundingFacts = venue?.funding || null
  const reasons = useMemo(
    () => reasonChips(venue, facts, rows, visible, ranked, hidden, markets),
    [venue, facts, rows, visible, ranked, hidden, markets]
  )
  const unverified = rows.filter((o) => !qualityOf(o).verified).length
  const unprofitable = rows.filter((o) => !o.profitable).length
  const nothingToReveal = !unverified && !unprofitable

  return (
    <div className="space-y-4">
      <Panel padding="p-5">
        <SectionTitle
          label={`${venue?.name || 'venue'} · why the board is empty`}
          hint={`${rows.length} setup${rows.length === 1 ? '' : 's'} from this venue in the current sweep`}
          accent={C.warn}
          right={
            <span className="flex items-center gap-2 text-[12px] uppercase tracking-[0.16em] text-white/35">
              <LiveDot color={C.warn} size={7} /> data-driven
            </span>
          }
        />
        <div className="mt-3 flex flex-wrap gap-2">
          {reasons.length ? (
            reasons.map((r) => (
              <span
                key={r.text}
                className="flex max-w-[70ch] items-start gap-2 rounded-xl px-3 py-[7px] text-[12px] leading-relaxed"
                style={{
                  background: r.tone === 'warn' ? 'rgba(232,196,138,0.10)' : 'rgba(194,244,255,0.07)',
                  color: r.tone === 'warn' ? C.warn : 'rgba(255,255,255,0.72)',
                  boxShadow: `inset 0 0 0 1px ${r.tone === 'warn' ? 'rgba(232,196,138,0.32)' : 'rgba(194,244,255,0.22)'}`,
                }}
              >
                <AlertTriangle size={13} className="mt-[2px] shrink-0 opacity-70" />
                <span>{r.text}</span>
              </span>
            ))
          ) : (
            <span className="text-[12px] text-white/55">
              Nothing is holding this venue back — the sweep simply found no qualifying setup here.
            </span>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {caution && caution.total > 0 && caution.hidden > 0 ? (
            <button
              type="button"
              onClick={onClearFilters}
              className="flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: 'rgba(232,196,138,0.6)', color: C.warn, background: 'rgba(232,196,138,0.12)' }}
              title="these setups are on the board — your current filters are the only thing hiding them"
            >
              <Eye size={13} />
              {caution.total} setup{caution.total === 1 ? '' : 's'} in the caution tier — show them
            </button>
          ) : null}
          {hidden?.count ? (
            <button
              type="button"
              onClick={onRevealHidden}
              className="flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
              style={
                showUnverified && showUnprofitable
                  ? { borderColor: `${C.green}66`, color: C.green, background: `${C.green}12` }
                  : { borderColor: `${C.cyan}66`, color: C.cyan, background: `${C.cyan}12` }
              }
              title="brings back every setup this venue has that the board is holding off — unverified, thin and unprofitable ones included"
            >
              <Eye size={13} />
              {showUnverified && showUnprofitable
                ? `hide ${hidden.count} revealed setups`
                : `show ${hidden.count} hidden setup${hidden.count === 1 ? '' : 's'}`}
            </button>
          ) : null}
          {unverified ? (
            <button
              type="button"
              onClick={onToggleUnverified}
              className="flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
              style={
                showUnverified
                  ? { borderColor: `${C.green}66`, color: C.green, background: `${C.green}12` }
                  : { borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.72)' }
              }
            >
              <Eye size={13} />
              {showUnverified ? 'hide unverified' : `show ${unverified} unverified setups`}
            </button>
          ) : null}
          {unprofitable ? (
            <button
              type="button"
              onClick={onToggleUnprofitable}
              className="flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
              style={
                showUnprofitable
                  ? { borderColor: `${C.neg}66`, color: C.neg, background: `${C.neg}12` }
                  : { borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.72)' }
              }
            >
              <Eye size={13} />
              {showUnprofitable ? 'hide' : 'show'} {unprofitable} unprofitable
            </button>
          ) : null}
          {filters.length ? (
            <button
              type="button"
              onClick={onClearFilters}
              className="flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.72)' }}
            >
              <Filter size={13} />
              clear {filters.length} filter{filters.length === 1 ? '' : 's'}
            </button>
          ) : null}
          {nothingToReveal && !filters.length ? (
            <span className="text-[12px] text-white/40">
              No hidden setups — there is nothing to reveal on this venue right now.
            </span>
          ) : null}
        </div>

        {rows.length ? (
          <div className="mt-4 border-t border-white/[0.07] pt-3">
            <div className="text-[12px] font-bold uppercase tracking-[0.14em] text-white/40">
              its setups, including the ones the board hides
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {rows.slice(0, 18).map((o) => {
                const q = qualityOf(o)
                return (
                  <button
                    key={o.key}
                    type="button"
                    onClick={() => onSelect(o.key)}
                    className="flex items-center gap-1.5 rounded-lg px-2 py-[5px] text-[12px] transition-all duration-300 hover:-translate-y-[1px]"
                    style={{
                      background: 'rgba(255,255,255,0.04)',
                      boxShadow: `inset 0 0 0 1px ${q.verified ? 'rgba(63,223,180,0.28)' : 'rgba(232,196,138,0.28)'}`,
                    }}
                  >
                    <span className="font-black uppercase tracking-[0.06em]">{o.base}</span>
                    <span className="text-white/45">{o.kindLabel.split(' ')[0]}</span>
                    {!q.verified ? <span style={{ color: C.warn }}>unverified</span> : null}
                    {!o.profitable ? <span style={{ color: C.neg }}>unprofitable</span> : null}
                  </button>
                )
              })}
              {rows.length > 18 ? (
                <span className="self-center text-[12px] text-white/40">+{rows.length - 18} more</span>
              ) : null}
            </div>
          </div>
        ) : null}
      </Panel>

      <VenueFundingPanel venue={venue} markets={markets} loading={marketsLoading} facts={facts} />
    </div>
  )
}

/**
 * The venue's own markets and funding, shown even when it has no setups — the
 * honest alternative to an empty panel. A repeated placeholder rate is called
 * out on the row itself so nobody reads it as a tradeable number.
 */
export function VenueFundingPanel({
  venue,
  markets,
  loading,
  failed,
  facts,
}: {
  venue: any
  markets: any[]
  loading: boolean
  failed?: boolean
  facts?: VenueFundingFacts
}) {
  const [showAll, setShowAll] = useState(false)
  const [sort, setSort] = useState<'vol' | 'funding'>('vol')
  useEffect(() => setShowAll(false), [venue?.id])

  // the venue's whole market list — the same rows the venue card counts. Rows
  // with no funding feed stay in the list (labelled), they are not hidden, so
  // the count here always equals the count on the card.
  const rows = useMemo(() => {
    const list = [...(markets || [])]
    list.sort((a, b) => {
      if (sort === 'vol') return (b.vol24h || 0) - (a.vol24h || 0)
      const fa = a.fundingApr === null || a.fundingApr === undefined ? -1 : Math.abs(a.fundingApr)
      const fb = b.fundingApr === null || b.fundingApr === undefined ? -1 : Math.abs(b.fundingApr)
      return fb - fa
    })
    return list
  }, [markets, sort])

  const visible = showAll ? rows : rows.slice(0, 12)
  const defaultCount = rows.filter((m) => m.defaultRate).length
  const withFunding = rows.filter((m) => m.fundingApr !== null && m.fundingApr !== undefined).length
  const noFunding = rows.length - withFunding

  return (
    <Panel padding="p-5">
      <SectionTitle
        label={`${venue?.name || 'venue'} · markets & funding`}
        hint={
          loading && !rows.length && venue?.marketsTotal
            ? `loading ${venue.marketsTotal} markets`
            : `${rows.length} markets · ${withFunding} with funding${noFunding ? ` · ${noFunding} without` : ''}${
                defaultCount ? ` · ${defaultCount} on a default rate` : ''
              }`
        }
        accent={C.cyan}
        right={
          <div className="flex items-center gap-1.5">
            <Chip size="sm" active={sort === 'vol'} onClick={() => setSort('vol')}>
              by volume
            </Chip>
            <Chip size="sm" active={sort === 'funding'} onClick={() => setSort('funding')}>
              by funding
            </Chip>
          </div>
        }
      />

      {defaultCount ? (
        <div
          className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl px-3 py-2 text-[12px] leading-relaxed"
          style={{
            background: 'rgba(232,196,138,0.09)',
            color: C.warn,
            boxShadow: 'inset 0 0 0 1px rgba(232,196,138,0.3)',
          }}
        >
          <AlertTriangle size={13} className="shrink-0" />
          <span>
            <strong className="font-black uppercase tracking-[0.1em]">default rate</strong> — {defaultCount} of{' '}
            {rows.length} markets report the same placeholder funding value
            {facts?.topRate
              ? ` (${(facts.topRate.rate * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}% / ${
                  facts.topRate.intervalHours || '—'
                }h)`
              : ''}
            . It is what the venue publishes, not a market signal, so these markets are excluded from funding
            signals.
          </span>
        </div>
      ) : null}

      {loading && !rows.length ? (
        <div className="mt-3">
          {/* a skeleton with the count we already know, so a venue with markets
              never looks like an empty table while its list is on the way */}
          <p className="mb-2 flex items-center gap-2 text-[12px] text-white/55">
            <RefreshCw size={12} className="animate-spin" />
            {venue?.marketsTotal
              ? `loading ${venue.marketsTotal} markets from ${venue.name || 'this venue'}…`
              : `loading ${venue?.name || 'this venue'}'s market list…`}
          </p>
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[30px] w-full" />
            ))}
          </div>
        </div>
      ) : failed && !rows.length ? (
        <p className="mt-3 text-[12px] text-white/50">
          The live market list for {venue?.name || 'this venue'} did not load. It will retry on the next sweep —
          nothing here is filled in.
        </p>
      ) : !rows.length ? (
        <p className="mt-3 text-[12px] text-white/50">This venue reports no listed markets in the current sweep.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse">
            <thead>
              <tr className="text-left text-[12px] uppercase tracking-[0.12em] text-white/40">
                <th className="py-2 pr-3 font-bold">market</th>
                <th className="py-2 pr-3 font-bold">funding (native)</th>
                <th className="py-2 pr-3 font-bold">annualised</th>
                <th className="py-2 pr-3 font-bold">24h volume</th>
                <th className="py-2 pr-3 font-bold">open interest</th>
                <th className="py-2 font-bold" />
              </tr>
            </thead>
            <tbody>
              {visible.map((m, i) => {
                const fv = fundingView(m)
                return (
                  <tr
                    key={m.key || `${m.base}-${i}`}
                    style={{ background: i % 2 ? 'rgba(255,255,255,0.015)' : 'transparent' }}
                  >
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-black uppercase tracking-[0.04em]">{m.base}</span>
                        {m.defaultRate ? (
                          <span
                            className="rounded px-1.5 py-[2px] text-[12px] font-bold uppercase tracking-[0.08em]"
                            style={{ background: 'rgba(232,196,138,0.14)', color: C.warn }}
                          >
                            default rate
                          </span>
                        ) : m.fundingApr === null || m.fundingApr === undefined ? (
                          <span
                            className="rounded px-1.5 py-[2px] text-[12px] font-bold uppercase tracking-[0.08em] text-white/45"
                            style={{ background: 'rgba(255,255,255,0.05)' }}
                          >
                            no funding feed
                          </span>
                        ) : m.atNeutral ? (
                          <span
                            className="rounded px-1.5 py-[2px] text-[12px] font-bold uppercase tracking-[0.08em] text-white/45"
                            style={{ background: 'rgba(255,255,255,0.05)' }}
                          >
                            at neutral
                          </span>
                        ) : null}
                        {/* a market whose session is closed publishes a real zero:
                            it is not a 0% funding rate to trade against */}
                        {m.fundingSessionClosed ? (
                          <span
                            className="rounded px-1.5 py-[2px] text-[12px] font-bold uppercase tracking-[0.08em]"
                            style={{ background: 'rgba(232,196,138,0.14)', color: C.warn }}
                            title="this market's session is closed, so the venue publishes zero funding — it is not a 0% arb"
                          >
                            session closed
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="ps-tabular py-2 pr-3 text-[13px]">
                      {fv.ratePct === null ? (
                        <span className="text-white/35">no feed</span>
                      ) : (
                        <>
                          <span style={{ color: carryTone(m.fundingApr) }}>{fv.rateLabel}</span>
                          <span className="ml-1.5 text-white/40">{fv.intervalLabel}</span>
                        </>
                      )}
                    </td>
                    <td className="ps-tabular py-2 pr-3 text-[13px]" style={{ color: carryTone(m.fundingApr) }}>
                      {m.fundingApr === null || m.fundingApr === undefined ? '—' : apr(m.fundingApr, 1)}
                    </td>
                    <td className="ps-tabular py-2 pr-3 text-[13px] text-white/65">{m.vol24h ? usd(m.vol24h) : '—'}</td>
                    <td className="ps-tabular py-2 pr-3 text-[13px] text-white/65">{m.oiUsd ? usd(m.oiUsd) : '—'}</td>
                    <td className="py-2 text-right text-white/25">
                      {m.tradable === false ? <RefreshCw size={13} /> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 12 ? (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-3 flex items-center gap-2 rounded-2xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[2px]"
          style={{ borderColor: 'rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.72)' }}
        >
          <ArrowRight size={13} className={showAll ? 'rotate-90' : ''} />
          {showAll ? 'show fewer' : `show all ${rows.length} markets`}
        </button>
      ) : null}

      <p className="mt-3 text-[12px] leading-relaxed text-white/40">
        Funding is shown as the venue publishes it — its own rate and interval, with the annualised figure computed
        from that interval. “At neutral” means the market is parked at the standard neutral rate (0.00125%/h); that is
        a real quote, just a quiet one. “Default rate” means the venue repeats one placeholder value across most of its
        board, which carries no funding signal.
      </p>
    </Panel>
  )
}

export function VenueLogoHeader({ venue }: { venue: any }) {
  return (
    <div className="flex items-center gap-2.5">
      <VenueLogo id={venue?.id} name={venue?.name} size={22} />
      <span className="text-[13px] font-black uppercase tracking-[0.08em]">{venue?.name}</span>
    </div>
  )
}
