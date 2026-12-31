/** Starts the till. Settings come from the environment; see docs/POS_DESKTOP.md. */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Agent } from './agent.ts'

const env = process.env
const home = env.LOCALAPPDATA ?? join(homedir(), '.local', 'share')
const fdms = env.PERUS_FDMS_URL
if (fdms && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(fdms)) {
  throw new Error('PERUS_FDMS_URL is only for a simulator on this computer. The real address follows from the device’s settings in Perus Cloud.')
}
const agent = new Agent({
  data: env.PERUS_DATA ?? join(home, 'PerusPOS'),
  cloud: env.PERUS_CLOUD_URL ?? 'http://127.0.0.1:8000',
  port: Number(env.PERUS_PORT ?? 47800),
  ui: env.PERUS_UI ?? join(import.meta.dirname, '../../out'),
  devOrigin: env.PERUS_DEV_ORIGIN,
  every: env.PERUS_SYNC_EVERY ? Number(env.PERUS_SYNC_EVERY) : undefined,
  protect: env.PERUS_KEY_PROTECTION as 'dpapi' | 'file' | undefined,
  lan: {
    ...(env.PERUS_LAN_PORT && { port: Number(env.PERUS_LAN_PORT) }),
    ...(env.PERUS_LAN_DISCOVERY && { discovery: Number(env.PERUS_LAN_DISCOVERY) }),
    ...(env.PERUS_LAN_SEARCH && { search: env.PERUS_LAN_SEARCH }),
  },
  fdms: fdms ? { base: fdms, ca: env.PERUS_FDMS_CA } : undefined,
})
const port = await agent.start()
console.log(`Perus POS is ready at http://127.0.0.1:${port}`)
process.send?.({ port })
let leaving = false
for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.on(s, () => {
    if (leaving) return
    leaving = true
    void agent.stop().then(() => process.exit(0))
  })
}
process.on('message', (m) => m === 'stop' && void agent.stop().then(() => process.exit(0)))
