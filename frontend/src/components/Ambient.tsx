import { useEffect, useRef } from 'react'
import { C } from '../lib/format'

type Particle = {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  hue: string
  a: number
}

/** Slow floating particle field — kept light so the board stays smooth. */
export function Ambient() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    let width = 0
    let height = 0
    let particles: Particle[] = []
    let raf = 0
    let t = 0
    let last = 0
    const palette = [C.cyan, C.purple, C.green, 'rgba(255,255,255,0.7)']

    const build = () => {
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = width
      canvas.height = height
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      const count = Math.min(16, Math.max(8, Math.floor((width * height) / 120000)))
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.12,
        vy: -0.05 - Math.random() * 0.16,
        r: 0.7 + Math.random() * 1.4,
        hue: palette[Math.floor(Math.random() * palette.length)],
        a: 0.12 + Math.random() * 0.32,
      }))
    }

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      if (document.hidden) return
      if (now - last < 48) return
      last = now
      t += 1
      ctx.clearRect(0, 0, width, height)
      for (const p of particles) {
        p.x += p.vx + Math.sin((t + p.y) / 260) * 0.05
        p.y += p.vy
        if (p.y < -12) {
          p.y = height + 12
          p.x = Math.random() * width
        }
        if (p.x < -12) p.x = width + 12
        if (p.x > width + 12) p.x = -12
        ctx.beginPath()
        ctx.fillStyle = p.hue
        ctx.globalAlpha = p.a
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
        ctx.fill()
        ctx.globalAlpha = 1
      }
    }

    build()
    raf = requestAnimationFrame(draw)
    const onResize = () => build()
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" style={{ background: C.bg }}>
      <div className="ps-bloom absolute -left-[12%] -top-[18%] h-[42vh] w-[42vw] rounded-full opacity-[0.35]" />
      <div className="ps-bloom-2 absolute -right-[10%] top-[22%] h-[36vh] w-[36vw] rounded-full opacity-[0.28]" />
      <div className="ps-grid absolute inset-0 opacity-[0.42]" />
      <div className="ps-sweep absolute inset-y-0 w-[28vw]" />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-0" style={{ background: 'radial-gradient(120% 80% at 50% 0%, transparent 35%, rgba(0,0,0,0.72) 100%)' }} />
    </div>
  )
}
