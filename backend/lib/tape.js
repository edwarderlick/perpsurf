/**
 * Session tape + detected-setup log. Writes to local sqlite on every sweep
 * so the New tab, pins history and realised-funding ticks fill while you watch.
 */
const { dbQuery } = require('./db')

async function logOpportunities(opportunities) {
  const top = (opportunities || []).slice(0, 40)
  if (!top.length) return
  const values = []
  const params = []
  top.forEach((o, i) => {
    const b = i * 10
    values.push(
      `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 6}, $${b + 7}, $${b + 8}, $${b + 9}, $${b + 10})`
    )
    params.push(
      o.key,
      o.kind,
      o.base,
      o.legs.find((l) => l.side === 'long')?.dex ?? null,
      o.legs.find((l) => l.side === 'short')?.dex ?? null,
      o.scores.total,
      o.metrics.grossApr ?? null,
      o.metrics.netApr ?? null,
      o.risk.grade,
      JSON.stringify({
        headline: o.headline,
        subline: o.subline,
        legs: o.legs.map((l) => ({ dex: l.dexName, side: l.side, key: l.key })),
        scores: o.scores,
        risk: o.risk,
      })
    )
  })
  await dbQuery(
    `INSERT INTO ps_opportunities
       (dedupe_key, kind, base, long_dex, short_dex, score, best_score, gross_apy, net_apy, risk_grade, payload)
     VALUES ${values.join(', ')}
     ON CONFLICT (dedupe_key) DO UPDATE
       SET score = EXCLUDED.score,
           best_score = max(ps_opportunities.best_score, EXCLUDED.score),
           last_seen = now(),
           seen_count = ps_opportunities.seen_count + 1,
           payload = EXCLUDED.payload,
           net_apy = EXCLUDED.net_apy,
           gross_apy = EXCLUDED.gross_apy,
           risk_grade = EXCLUDED.risk_grade`,
    params
  )
}

async function writeTicks(markets) {
  const tradable = (markets || []).filter((m) => m.tradable && (m.vol24h ?? 0) > 150000)
  const perVenue = new Map()
  for (const m of [...tradable].sort((a, b) => (b.vol24h || 0) - (a.vol24h || 0))) {
    const list = perVenue.get(m.dex) || []
    if (list.length < 4) list.push(m)
    perVenue.set(m.dex, list)
  }
  const hot = [...perVenue.values()].flat().slice(0, 60)
  if (!hot.length) return
  const values = []
  const params = []
  hot.forEach((m, i) => {
    const b = i * 6
    values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`)
    params.push(m.dex, m.base, m.fundingApr, m.mark, m.oiUsd, m.vol24h)
  })
  await dbQuery(
    `INSERT INTO ps_ticks (dex, base, funding_apr, mark_px, oi_usd, vol_24h)
     VALUES ${values.join(', ')}`,
    params
  )
  await dbQuery(`DELETE FROM ps_ticks WHERE captured_at < now() - interval '24 hours'`)
}

async function recordSweep(snap) {
  if (!snap) return
  try {
    await logOpportunities(snap.opportunities)
  } catch (err) {
    console.warn('[perp] log opportunity failed', err.message)
  }
  try {
    await writeTicks(snap.universe?.markets)
  } catch (err) {
    console.warn('[perp] tick write failed', err.message)
  }
}

module.exports = { logOpportunities, writeTicks, recordSweep }
