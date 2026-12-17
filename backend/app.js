/**
 * Vercel Express entry — export the Surf app without listen().
 * Local dev still uses `npm run dev` → server.js.
 */
if (!process.env.BACKEND_PORT) {
  process.env.BACKEND_PORT = process.env.PORT || '3001'
}
if (process.env.VERCEL && !process.env.PERPSURF_SQLITE) {
  process.env.PERPSURF_SQLITE = '/tmp/perpsurf.sqlite'
}

const { createServer } = require('@surf-ai/sdk/server')
const { app } = createServer()

/**
 * Studio hosted SQL is retired (410). The SDK still blocks every /api route
 * with 503 "Database schema initializing..." until start() listen()s and
 * schemaSync.run() flips a flag. Vercel never calls start(), so that gate
 * would hang the board forever. Local SQLite is already open in lib/db.js.
 */
function dropStudioSchemaGate(expressApp) {
  const stack = expressApp._router && expressApp._router.stack
  if (!Array.isArray(stack)) return
  const idx = stack.findIndex((layer) => {
    try {
      return String(layer.handle).includes('Database schema initializing')
    } catch {
      return false
    }
  })
  if (idx >= 0) stack.splice(idx, 1)
}

dropStudioSchemaGate(app)

module.exports = app
