// PerpSurf — persisted state (pins, detected opportunities, telemetry).
// Runtime storage is local SQLite (backend/lib/db.js). This file is the
// table contract the engine and routes still match.
const {
  pgTable,
  serial,
  text,
  integer,
  doublePrecision,
  timestamp,
} = require('drizzle-orm/pg-core')

// Pinned markets / opportunities / venues.
exports.ps_pins = pgTable('ps_pins', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull(), // opportunity | market | dex
  ref: text('ref').notNull(), // stable key (dedupe_key or market key)
  label: text('label').notNull(),
  sub: text('sub'),
  created_at: timestamp('created_at').defaultNow(),
})

// Every opportunity the engine has surfaced (first_seen powers "new" badges,
// best_score powers the score-trend indicator in the live feed).
exports.ps_opportunities = pgTable('ps_opportunities', {
  id: serial('id').primaryKey(),
  dedupe_key: text('dedupe_key').notNull().unique(),
  kind: text('kind').notNull(),
  base: text('base').notNull(),
  long_dex: text('long_dex'),
  short_dex: text('short_dex'),
  score: doublePrecision('score').notNull(),
  best_score: doublePrecision('best_score'),
  gross_apy: doublePrecision('gross_apy'),
  net_apy: doublePrecision('net_apy'),
  risk_grade: text('risk_grade'),
  payload: text('payload'),
  first_seen: timestamp('first_seen').defaultNow(),
  last_seen: timestamp('last_seen').defaultNow(),
  seen_count: integer('seen_count').default(1),
})

// Session telemetry: one row per hot market every few minutes, so the UI can
// show a live intraday trend line built from our own sampling.
exports.ps_ticks = pgTable('ps_ticks', {
  id: serial('id').primaryKey(),
  dex: text('dex').notNull(),
  base: text('base').notNull(),
  funding_apr: doublePrecision('funding_apr'),
  mark_px: doublePrecision('mark_px'),
  oi_usd: doublePrecision('oi_usd'),
  vol_24h: doublePrecision('vol_24h'),
  captured_at: timestamp('captured_at').defaultNow(),
})

// Every setup we have seen, kept for 24 hours so a shared link still opens the
// setup it was made for — with the numbers it was shared with — long after the
// setup has rotated off the board.
exports.ps_setup_snapshots = pgTable('ps_setup_snapshots', {
  key: text('key').primaryKey(),
  base: text('base'),
  kind: text('kind'),
  payload: text('payload').notNull(), // the frozen opportunity, JSON
  captured_at: timestamp('captured_at').defaultNow(),
  seen_at: timestamp('seen_at').defaultNow(),
})

// The last good sweep, persisted so a restart (or a slow cold sweep) can put the
// board back on screen in milliseconds instead of leaving it blank for a minute.
// One row per scope: 'all' plus one per venue the user might switch to.
exports.ps_board = pgTable('ps_board', {
  scope: text('scope').primaryKey(), // 'all' | venue id
  payload: text('payload').notNull(), // the sweep's opportunities, JSON
  built_at: doublePrecision('built_at'),
  generated_at: doublePrecision('generated_at'),
  updated_at: timestamp('updated_at').defaultNow(),
})
