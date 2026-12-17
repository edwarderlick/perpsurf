import { renderToString } from 'react-dom/server'

/**
 * The shell the page shows before React has rendered anything.
 *
 * It used to be a plain white box, which read as a broken page for as long as the
 * first sweep took. It is now the app's own shell — dark background, the PerpSurf
 * mark and skeleton rows — so a slow first sweep looks like loading, not failure.
 * It is replaced the moment the real app mounts.
 */
const shell = {
  minHeight: '100vh',
  background: '#0B0E13',
  color: 'rgba(255,255,255,0.85)',
  fontFamily: '"Banana Grotesk","Cabinet Grotesk",Archivo,Helvetica,sans-serif',
  padding: '18px 16px',
  boxSizing: 'border-box' as const,
}

const bar = (w: string, h = 12, o = 0.08) => ({
  width: w,
  height: h,
  borderRadius: 8,
  background: `rgba(255,255,255,${o})`,
})

export function render() {
  return renderToString(
    <div data-surf-placeholder style={shell}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
        <div style={{ ...bar('150px', 20, 0.14) }} />
        <div style={{ ...bar('90px', 20, 0.06) }} />
      </div>
      <div style={{ ...bar('100%', 44, 0.05), marginBottom: 12 }} />
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))' }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ ...bar('100%', 132, 0.045), padding: 14, boxSizing: 'border-box' }}>
            <div style={{ ...bar('60%', 14, 0.1), marginBottom: 10 }} />
            <div style={{ ...bar('85%', 10, 0.06), marginBottom: 7 }} />
            <div style={{ ...bar('40%', 10, 0.06) }} />
          </div>
        ))}
      </div>
      <div
        style={{
          marginTop: 16,
          fontSize: 12,
          letterSpacing: '0.14em',
          textTransform: 'uppercase' as const,
          color: 'rgba(255,255,255,0.45)',
        }}
      >
        PerpSurf · scanning every venue…
      </div>
    </div>
  )
}
