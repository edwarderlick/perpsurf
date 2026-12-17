import { useEffect, useRef } from 'react'
import { ExternalLink, History, Pin, RefreshCw, Share2, X } from 'lucide-react'
import { C, agoLabel, qualityOf } from '../lib/format'
import { OpportunityCard, type Opportunity } from './OpportunityCard'

/**
 * The setup you opened, as a proper panel: it has a visible close button, it
 * closes on Escape and on a click outside, and the card inside is the same card
 * the board shows — same frozen numbers, same verdicts.
 */
export function SetupDrawer({
  opp,
  onClose,
  onSimulate,
  onShare,
  onPin,
  pinned,
  snapshot,
  linkSweepAt,
  boardSweepAt,
  onRefresh,
  refreshing,
}: {
  opp: Opportunity
  onClose: () => void
  onSimulate?: () => void
  onShare?: () => void
  onPin?: () => void
  pinned?: boolean
  /** this setup came from the 24 hour snapshot store, not the live sweep */
  snapshot?: { capturedAt?: string | number | null; ageMs?: number | null } | null
  /**
   * The sweep this link was resolved from, and the sweep the board is on now.
   * When the link's sweep is older, the panel says so and offers live numbers —
   * a shared setup must never look like it came from the current board.
   */
  linkSweepAt?: number | null
  boardSweepAt?: number | null
  /** try the live sweep again — the link may be back on the board by now */
  onRefresh?: () => void
  refreshing?: boolean
}) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  // is this link's sweep older than the board behind it?
  const linkAgeMs =
    linkSweepAt && boardSweepAt && boardSweepAt - linkSweepAt > 5000 ? boardSweepAt - linkSweepAt : null
  const quality = qualityOf(opp)
  const signal = (opp as any).bucket === 'signal'
  // a basis dislocation is a real, measured thing that simply is not a yield —
  // it gets its own wording rather than the trust-gate reasons
  const offBoard = !quality.verified

  // lock the page behind the drawer and give the panel focus, so Escape and Tab
  // behave the way a dialog should
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={`setup ${opp.base}`}>
      <button
        type="button"
        aria-label="close the setup"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/60 backdrop-blur-[2px]"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className="ps-drawer absolute right-0 top-0 flex h-full w-[min(94vw,480px)] flex-col border-l-2 outline-none"
        style={{ borderColor: 'rgba(255,255,255,0.12)', background: '#0B0E13' }}
      >
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3"
          style={{ borderColor: 'rgba(255,255,255,0.08)' }}
        >
          <div className="min-w-0">
            <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/40">
              {offBoard
                ? 'setup · not on the ranked board'
                : signal
                  ? 'basis dislocation · not a yield'
                  : 'setup · on the board'}
            </div>
            <div className="mt-0.5 truncate text-[15px] font-black uppercase tracking-[0.08em] text-white/90">
              {opp.base} · {opp.kindLabel || opp.kind}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onShare ? (
              <button
                type="button"
                onClick={onShare}
                title="Share this setup — link, PNG and an X post"
                aria-label="Share this setup"
                className="rounded-xl border-2 p-2 transition-all duration-300 hover:-translate-y-[2px]"
                style={{ borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.6)' }}
              >
                <Share2 size={13} />
              </button>
            ) : null}
            {onPin ? (
              <button
                type="button"
                onClick={onPin}
                title={pinned ? 'Unpin' : 'Pin this setup'}
                aria-label="Pin this setup"
                className="rounded-xl border-2 p-2 transition-all duration-300 hover:-translate-y-[2px]"
                style={{
                  borderColor: pinned ? `${C.cyan}66` : 'rgba(255,255,255,0.12)',
                  color: pinned ? C.cyan : 'rgba(255,255,255,0.6)',
                }}
              >
                <Pin size={13} />
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              aria-label="Close the setup"
              className="flex items-center gap-1.5 rounded-xl border-2 px-2.5 py-2 text-[12px] font-black uppercase tracking-[0.1em] transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: `${C.cyan}66`, color: C.cyan }}
            >
              <X size={14} /> close
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
          {snapshot ? (
            <div
              className="mb-3 rounded-2xl border-2 px-3.5 py-3 text-[12px] leading-relaxed"
              style={{ borderColor: 'rgba(194,244,255,0.34)', background: 'rgba(194,244,255,0.07)', color: C.cyan }}
            >
              <div className="flex items-center gap-2 font-black uppercase tracking-[0.12em]">
                <History size={13} />
                snapshot from{' '}
                {snapshot.capturedAt
                  ? agoLabel(new Date(snapshot.capturedAt).getTime(), Date.now())
                  : snapshot.ageMs
                    ? agoLabel(Date.now() - snapshot.ageMs, Date.now())
                    : 'earlier'}
              </div>
              <p className="mt-1.5 text-white/70">
                This setup has rotated off the live board, so these are the numbers it was shared with. We keep a
                snapshot of every setup for 24 hours, which is why the link still works.
              </p>
              {onRefresh ? (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={refreshing}
                  className="mt-2 flex items-center gap-2 rounded-xl border-2 px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[1px] disabled:opacity-60"
                  style={{ borderColor: `${C.cyan}66`, color: C.cyan }}
                >
                  <RefreshCw size={12} style={{ transform: refreshing ? 'rotate(180deg)' : 'none' }} />
                  {refreshing ? 'checking the live board…' : 'refresh with live data'}
                </button>
              ) : null}
            </div>
          ) : null}

          {/* the link resolved from an older sweep than the board behind it — say
              so, and offer the current numbers, rather than letting the shared
              snapshot pass as the live board */}
          {!snapshot && linkAgeMs !== null ? (
            <div
              className="mb-3 rounded-2xl border-2 px-3.5 py-3 text-[12px] leading-relaxed"
              style={{ borderColor: 'rgba(232,196,138,0.4)', background: 'rgba(232,196,138,0.08)', color: C.warn }}
            >
              <div className="flex items-center gap-2 font-black uppercase tracking-[0.12em]">
                <History size={13} />
                snapshot from {agoLabel((boardSweepAt || 0) - linkAgeMs, boardSweepAt || Date.now())}
              </div>
              <p className="mt-1.5 text-white/70">
                These numbers come from the sweep this link was shared with. The board has moved since — refresh to
                price it on the current sweep.
              </p>
              {onRefresh ? (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={refreshing}
                  className="mt-2 flex items-center gap-2 rounded-xl border-2 px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-300 hover:-translate-y-[1px] disabled:opacity-60"
                  style={{ borderColor: 'rgba(232,196,138,0.6)', color: C.warn }}
                >
                  <RefreshCw size={12} style={{ transform: refreshing ? 'rotate(180deg)' : 'none' }} />
                  {refreshing ? 'checking the live board…' : 'refresh with live data'}
                </button>
              ) : null}
            </div>
          ) : null}

          {signal && !offBoard ? (
            <div
              className="mb-3 rounded-2xl border-2 px-3.5 py-3 text-[12px] leading-relaxed"
              style={{ borderColor: 'rgba(198,192,255,0.34)', background: 'rgba(198,192,255,0.08)', color: C.purple }}
            >
              <div className="font-black uppercase tracking-[0.12em]">basis dislocation, not yield</div>
              <p className="mt-1.5 text-white/70">
                A venue's mark has drifted from its oracle. That is a one-shot price gap, not funding you can collect:
                there is no net APR and no breakeven, so it is not ranked against real net-positive setups. It is
                measured, though — the depth below is the venue's own book.
              </p>
            </div>
          ) : null}

          {offBoard ? (
            <div
              className="mb-3 rounded-2xl border-2 px-3.5 py-3 text-[12px] leading-relaxed"
              style={{ borderColor: 'rgba(232,196,138,0.34)', background: 'rgba(232,196,138,0.08)', color: C.warn }}
            >
              <div className="font-black uppercase tracking-[0.12em]">why this is not ranked</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-white/70">
                {((quality.reasons || []) as string[]).slice(0, 5).map((r) => (
                  <li key={r}>{r}</li>
                ))}
                {!(quality.reasons || []).length ? <li>it did not clear the trust gate in this sweep</li> : null}
              </ul>
            </div>
          ) : null}

          <OpportunityCard opp={opp} highlight onSimulate={onSimulate} onShare={onShare} />

          {onSimulate ? (
            <button
              type="button"
              onClick={onSimulate}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border-2 px-3 py-2.5 text-[12px] font-black uppercase tracking-[0.14em] transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: `${C.green}66`, color: C.green, background: `${C.green}12` }}
            >
              <ExternalLink size={13} /> open in simulator
            </button>
          ) : null}

          <p className="mt-3 text-[12px] leading-relaxed text-white/40">
            Escape closes this panel, and so does a click outside it. Closing goes back to the view you opened it
            from — the browser's Back button does the same thing.
          </p>
        </div>
      </div>
    </div>
  )
}
