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
module.exports = createServer().app
