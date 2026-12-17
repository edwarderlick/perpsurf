import { Component, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { Copy, Download, Link2, X } from 'lucide-react'
import { C, KIND_SHORT, apr, carryTone, dexColor, econOf, kindTone, qualityOf, riskTone, usd } from '../lib/format'
import { GlowButton, Panel } from './ui-bits'
import type { Opportunity } from './OpportunityCard'

export function shareText(opp: Opportunity): string {
  const legs = opp.legs.map((l) => `${l.side === 'long' ? 'LONG' : 'SHORT'} ${l.dexName}`).join(' · ')
  const m = opp.metrics
  const isSignal = opp.kind === 'basis' || opp.kind === 'flow'
  const e = econOf(opp)
  const q = qualityOf(opp)
  const net =
    e.netPct === null
      ? 'n/a'
      : `${e.netPct >= 0 ? '+' : ''}${(e.netPct * 100).toFixed(3)}% over ${e.holdDays ?? 7}d${
          e.netApr === null ? '' : ` · ${e.netApr >= 0 ? '+' : ''}${(e.netApr * 100).toFixed(1)}% APR`
        }`
  return [
    `PerpSurf · ${opp.base} ${opp.kindLabel.toLowerCase()}`,
    legs,
    isSignal
      ? `${(m.basisPct as number)?.toFixed(3) ?? '—'}% basis vs oracle · premium ${(m.premiumZ as number)?.toFixed(1) ?? '—'}σ`
      : `net after fees ${net}`,
    e.net10k !== null || e.net50k !== null
      ? `size ladder: ${e.net10k !== null ? `$${(e.net10k * 100).toFixed(2)}% @ $10k` : ''}${e.net50k !== null ? ` · ${(e.net50k * 100).toFixed(2)}% @ $50k` : ''}${e.unprofitable50k ? ' (does not carry $50k)' : ''}`
      : '',
    `data: ${q.verified ? 'verified — measured book on every leg' : `unverified — ${q.reasons[0] || 'see board'}`}`,
    `venues: ${opp.legs.map((l) => l.dexName).join(' + ')}`,
    'perp.surf',
  ]
    .filter(Boolean)
    .join('\n')
}

/** a link back to this exact setup, so a post is one tap from the board */
export function setupUrl(opp: Opportunity): string {
  const { origin, pathname } = window.location
  return `${origin}${pathname}?setup=${encodeURIComponent(opp.key)}`
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function drawCard(canvas: HTMLCanvasElement, opp: Opportunity) {
  const W = 1200
  const H = 675
  const dpr = 2
  canvas.width = W * dpr
  canvas.height = H * dpr
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(dpr, dpr)

  const tone = kindTone(opp.kind)
  const isSignal = opp.kind === 'basis' || opp.kind === 'flow'

  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, W, H)

  // ambient glows
  const glow = (x: number, y: number, r: number, color: string, alpha: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.globalAlpha = alpha
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
    ctx.globalAlpha = 1
  }
  glow(140, 90, 520, tone, 0.3)
  glow(1080, 560, 520, C.purple, 0.24)

  // grid
  ctx.strokeStyle = 'rgba(255,255,255,0.045)'
  ctx.lineWidth = 1
  for (let x = 0; x <= W; x += 48) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, H)
    ctx.stroke()
  }
  for (let y = 0; y <= H; y += 48) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(W, y)
    ctx.stroke()
  }

  // frame
  ctx.strokeStyle = `${tone}55`
  ctx.lineWidth = 3
  roundRect(ctx, 24, 24, W - 48, H - 48, 42)
  ctx.stroke()

  // wordmark
  ctx.fillStyle = '#ffffff'
  ctx.font = '900 34px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText('PerpSurf', 64, 92)
  ctx.fillStyle = tone
  ctx.font = '800 15px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText('PERPETUAL DEX COMMAND CENTER', 64, 120)

  // kind + time
  ctx.textAlign = 'right'
  ctx.fillStyle = tone
  ctx.font = '900 16px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(KIND_SHORT[opp.kind] || opp.kind, W - 64, 92)
  ctx.fillStyle = 'rgba(255,255,255,0.45)'
  ctx.font = '700 13px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC', W - 64, 116)
  ctx.textAlign = 'left'

  // asset
  ctx.fillStyle = '#ffffff'
  ctx.font = '900 96px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(opp.base, 64, 250)
  ctx.fillStyle = 'rgba(255,255,255,0.68)'
  ctx.font = '800 22px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(opp.headline, 66, 292)
  ctx.fillStyle = 'rgba(255,255,255,0.42)'
  ctx.font = '600 16px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(opp.subline.slice(0, 88), 66, 320)

  // legs
  opp.legs.forEach((leg, i) => {
    const y = 356 + i * 78
    const color = dexColor(leg.dex)
    ctx.fillStyle = `${color}16`
    roundRect(ctx, 64, y, 640, 62, 22)
    ctx.fill()
    ctx.strokeStyle = `${color}55`
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.fillStyle = color
    ctx.font = '900 19px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
    ctx.fillText(`${leg.side === 'long' ? 'LONG' : 'SHORT'} · ${leg.dexName}`, 88, y + 30)
    ctx.fillStyle = 'rgba(255,255,255,0.45)'
    ctx.font = '700 13px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
    ctx.fillText(`${leg.key} · funding ${apr(leg.fundingApr, 2)} APR`, 88, y + 50)

    ctx.textAlign = 'right'
    ctx.fillStyle = '#ffffff'
    ctx.font = '900 17px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
    ctx.fillText(`${usd(leg.vol24h)}/d`, 682, y + 38)
    ctx.textAlign = 'left'
  })

  // score ring
  const cx = 960
  const cy = 300
  const r = 86
  ctx.lineWidth = 14
  ctx.strokeStyle = 'rgba(255,255,255,0.09)'
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = tone
  ctx.beginPath()
  ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * opp.scores.total) / 100)
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.fillStyle = tone
  ctx.font = '900 64px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(String(opp.scores.total), cx, cy + 16)
  ctx.fillStyle = 'rgba(255,255,255,0.45)'
  ctx.font = '800 12px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(isSignal ? 'SIGNAL' : 'SCORE', cx, cy + 44)
  ctx.textAlign = 'left'

  // metrics strip — the same frozen economics the drawer prints, never a second
  // derivation: a shared card that disagrees with the drawer is a broken promise
  const m = opp.metrics
  const econ = econOf(opp)
  const metrics: [string, string][] = isSignal
    ? [
        ['basis vs oracle', `${(m.basisPct as number)?.toFixed(3) ?? '—'}%`],
        ['premium sigma', `${(m.premiumZ as number)?.toFixed(1) ?? '—'}`],
        ['24h volume', usd(m.vol24h)],
        ['open interest', usd(m.oiUsd)],
      ]
    : [
        [
          // the same figure the row, the gate and the ranking use: net after
          // fees and slippage at $10k per leg
          econ.oneShot ? 'net if it closes · $10k' : 'net after fees · $10k',
          econ.oneShot ? apr(econ.net10k ?? 0, 3) : econ.net10kApr !== null ? apr(econ.net10kApr, 1) : apr(econ.net10k ?? 0, 3),
        ],
        [
          // the same number as the card and the drawer: the raw funding gap
          // annualised. It used to print a per-8h rate here while the drawer
          // printed the annual one, so the two disagreed. The label is shortened
          // for the 168px PNG column.
          'raw gap · annualised',
          econ.rawGapApr !== null && econ.rawGapApr !== undefined ? apr(econ.rawGapApr, 1) : '—',
        ],
        ['24h volume', usd(m.vol24h)],
        ['open interest', usd(m.oiUsd)],
      ]
  metrics.forEach(([label, value], i) => {
    const x = 64 + i * 168
    ctx.fillStyle = 'rgba(255,255,255,0.4)'
    ctx.font = '800 11px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
    ctx.fillText(label.toUpperCase(), x, 540)
    ctx.fillStyle = i === 0 ? C.green : '#ffffff'
    ctx.font = '900 26px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
    ctx.fillText(value, x, 570)
  })

  // risk + footer
  ctx.fillStyle = riskTone(opp.risk.grade)
  ctx.font = '900 15px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(`${opp.risk.grade.toUpperCase()} RISK`, 64, 620)
  ctx.fillStyle = 'rgba(255,255,255,0.35)'
  ctx.font = '700 13px "Banana Grotesk", "Cabinet Grotesk", Archivo, sans-serif'
  ctx.fillText(
    `flip rate ${Math.round(((m.flipRate as number) || 0) * 100)}% · live Surf data · perp.surf`,
    210,
    620
  )
}

/**
 * The share panel. Every hook lives at the top of the component body, before
 * any early return — a conditional hook is what crashed the board with React
 * error #310 when the panel opened.
 */
export function ShareSheet({ opp, onClose }: { opp: Opportunity | null; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [copied, setCopied] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [link, setLink] = useState('')
  // portals only exist on the client: the first paint is inline, then the modal
  // moves to <body> so no scrim can ever sit on top of it
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  // the link is derived in an effect (never during render) so a setup that has
  // no key yet simply shows an empty field instead of throwing
  useEffect(() => {
    if (!opp) {
      setLink('')
      return
    }
    try {
      setLink(setupUrl(opp))
    } catch {
      setLink('')
    }
  }, [opp])

  useEffect(() => {
    if (canvasRef.current && opp) {
      try {
        drawCard(canvasRef.current, opp)
      } catch {
        /* the PNG is a bonus — the panel still works without it */
      }
    }
  }, [opp])

  // one timer for both copy buttons, cleared on unmount so nothing fires late
  const timers = useRef<{ text?: number; link?: number }>({})
  useEffect(
    () => () => {
      if (timers.current.text) window.clearTimeout(timers.current.text)
      if (timers.current.link) window.clearTimeout(timers.current.link)
    },
    []
  )

  const copy = async (value: string, which: 'text' | 'link') => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      if (which === 'text') setCopied(true)
      else setCopiedLink(true)
    } catch {
      // clipboard blocked (http, permissions) — fall back to selecting the field
      try {
        const el = document.getElementById('ps-share-link') as HTMLInputElement | null
        if (el) {
          el.focus()
          el.select()
        }
      } catch {
        /* nothing else we can do, and nothing to crash over */
      }
      return
    }
    const key = which === 'text' ? 'text' : 'link'
    if (timers.current[key]) window.clearTimeout(timers.current[key])
    timers.current[key] = window.setTimeout(() => {
      if (which === 'text') setCopied(false)
      else setCopiedLink(false)
    }, 1800)
  }

  if (!opp) return null

  const summary = () => {
    try {
      return `${shareText(opp)}\n${link}`
    } catch {
      return `${opp.base} · ${opp.legs.map((l) => `${l.side} ${l.dexName}`).join(' / ')}\n${link}`
    }
  }

  const download = () => {
    try {
      const canvas = canvasRef.current
      if (!canvas) return
      const a = document.createElement('a')
      a.href = canvas.toDataURL('image/png')
      a.download = `perpsurf-${opp.base}-${opp.kind}.png`
      a.click()
    } catch {
      /* PNG generation is best effort */
    }
  }

  const postOnX = () => {
    try {
      const text = shareText(opp)
      const url = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch {
      /* popup blocked — the copy buttons above still work */
    }
  }

  const legsLine = opp.legs
    .map((l) => `${l.side === 'long' ? 'LONG' : 'SHORT'} ${l.dexName}`)
    .join('  ·  ')

  /**
   * Rendered into <body> so the modal is never trapped inside a stacking
   * context — opened from the setup drawer it used to paint underneath the
   * drawer's own scrim.
   */
  const modal = (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-4 sm:p-8"
      style={{ background: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(8px)' }}
      onClick={onClose}
    >
      <div className="w-full max-w-[1000px] ps-drawer" onClick={(e) => e.stopPropagation()}>
        <Panel padding="p-5 sm:p-6" glow={kindTone(opp.kind)}>
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[17px] font-black uppercase tracking-[0.14em]">Share card</h3>
              <p className="mt-1 text-[12px] text-white/40">
                Optimised for X — 1200×675, palette-exact, generated from the numbers on this board.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close share panel"
              className="rounded-xl border-2 p-2 transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.5)' }}
            >
              <X size={14} />
            </button>
          </div>

          <div
            className="mt-4 overflow-hidden rounded-3xl border-2"
            style={{ borderColor: `${kindTone(opp.kind)}33` }}
          >
            <canvas ref={canvasRef} className="block h-auto w-full" />
          </div>

          {/* the link itself, spelled out: asset, long venue, short venue */}
          <div className="mt-4 rounded-2xl border-2 p-3" style={{ borderColor: 'rgba(255,255,255,0.10)' }}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-[13px] font-black tracking-[0.06em]" style={{ color: C.cyan }}>
                {opp.base}
              </span>
              <span className="text-[12px] font-bold uppercase tracking-[0.14em] text-white/55">{legsLine}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                id="ps-share-link"
                readOnly
                value={link}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="Link to this setup"
                className="min-w-0 flex-1 rounded-xl border-2 bg-black/30 px-3 py-2 text-[12px] text-white/75 outline-none"
                style={{ borderColor: 'rgba(255,255,255,0.10)' }}
              />
              <GlowButton color={C.purple} onClick={() => copy(link, 'link')} variant="ghost">
                <Link2 size={11} className="mr-1.5 inline" />
                {copiedLink ? 'link copied' : 'copy link'}
              </GlowButton>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-white/35">
              Opens this exact setup on the board — same asset, same venues, same frozen sweep.
            </p>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-[520px] text-[12px] leading-relaxed text-white/35">
              Numbers are the ones on screen right now — carry, fees, liquidity and risk. The caption carries the same
              net, size ladder and verdict you see here.
            </p>
            <div className="flex flex-wrap gap-2">
              <GlowButton color={C.cyan} onClick={() => copy(summary(), 'text')} variant="ghost">
                <Copy size={11} className="mr-1.5 inline" />
                {copied ? 'summary copied' : 'copy summary'}
              </GlowButton>
              <GlowButton color={C.green} onClick={download}>
                <Download size={11} className="mr-1.5 inline" /> download PNG
              </GlowButton>
              <GlowButton color={C.green} onClick={postOnX}>
                <span className="mr-1.5 inline font-black">𝕏</span> post this setup
              </GlowButton>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  )
  // The first render is inline (server renders and tests have no portal target);
  // once mounted in a browser the modal moves into <body>, above every scrim.
  if (!mounted || typeof document === 'undefined' || !document.body) return modal
  return createPortal(modal, document.body)
}

type BoundaryProps = { children: ReactNode; onReset?: () => void }
type BoundaryState = { failed: boolean }

/**
 * A failure inside the share panel must never take the board down with it.
 * The panel is a side quest; the board is the product.
 */
export class ShareBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error) {
    // eslint-disable-next-line no-console
    console.error('[share] panel failed, board kept alive', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-6" style={{ background: 'rgba(0,0,0,0.72)' }}>
        <Panel padding="p-5" glow={C.warn}>
          <h3 className="text-[14px] font-black uppercase tracking-[0.14em]">Share panel could not open</h3>
          <p className="mt-2 max-w-[420px] text-[12px] leading-relaxed text-white/50">
            The board is untouched — copy the address bar to share what you are looking at, or close this and try
            another setup.
          </p>
          <div className="mt-4">
            <GlowButton
              color={C.cyan}
              onClick={() => {
                this.setState({ failed: false })
                this.props.onReset?.()
              }}
            >
              close
            </GlowButton>
          </div>
        </Panel>
      </div>
    )
  }
}
