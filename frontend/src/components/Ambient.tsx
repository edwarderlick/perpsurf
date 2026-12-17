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

/** Slow floating particle field — the "living" layer behind the terminal. */
export function Ambient() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 0
    let height = 0
    let dpr = 1
    let particles: Particle[] = []
    let raf = 0
    let t = 0

    const palette = [C.cyan, C.purple, C.green, 'rgba(255,255,255,0.7)']

    const build = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const count = Math.min(74, Math.max(30, Math.floor((width * height) / 26000)))
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.14,
        vy: -0.06 - Math.random() * 0.22,
        r: 0.6 + Math.random() * 1.9,
        hue: palette[Math.floor(Math.random() * palette.length)],
        a: 0.1 + Math.random() * 0.5,
      }))
    }

    const draw = () => {
      t += 1
      ctx.clearRect(0, 0, width, height)

      // connecting filaments between near particles
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]
        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j]
          const dx = p.x - q.x
          const dy = p.y - q.y
          const d2 = dx * dx + dy * dy
          if (d2 < 22000) {
            const alpha = (1 - d2 / 22000) * 0.07
            ctx.strokeStyle = `rgba(194,244,255,${alpha})`
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(p.x, p.y)
            ctx.lineTo(q.x, q.y)
            ctx.stroke()
          }
        }
      }

      for (const p of particles) {
        p.x += p.vx + Math.sin((t + p.y) / 260) * 0.06
        p.y += p.vy
        if (p.y < -12) {
          p.y = height + 12
          p.x = Math.random() * width
        }
        if (p.x < -12) p.x = width + 12
        if (p.x > width + 12) p.x = -12
        const flicker = 0.75 + 0.25 * Math.sin((t + p.x) / 90)
        ctx.beginPath()
        ctx.fillStyle = p.hue
        ctx.globalAlpha = p.a * flicker
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
        ctx.fill()
        ctx.globalAlpha = 1
      }

      raf = requestAnimationFrame(draw)
    }

    build()
    draw()
    const onResize = () => build()
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" style={{ background: C.bg }}>
      {/* slow gradient bloom */}
      <div className="ps-bloom absolute -left-[20%] -top-[25%] h-[75vh] w-[75vw] rounded-full opacity-[0.5]" />
      <div className="ps-bloom-2 absolute -right-[15%] top-[18%] h-[62vh] w-[62vw] rounded-full opacity-[0.4]" />
      <div className="ps-bloom-3 absolute bottom-[-30%] left-[22%] h-[70vh] w-[70vw] rounded-full opacity-[0.32]" />
      {/* grid */}
      <div className="ps-grid absolute inset-0 opacity-[0.5]" />
      {/* light sweeps */}
      <div className="ps-sweep absolute inset-y-0 w-[38vw]" />
      <div className="ps-sweep ps-sweep-late absolute inset-y-0 w-[22vw]" />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-0" style={{ background: 'radial-gradient(120% 80% at 50% 0%, transparent 35%, rgba(0,0,0,0.72) 100%)' }} />
    </div>
  )
}
