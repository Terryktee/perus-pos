import { fileURLToPath } from 'node:url'

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ['*.trycloudflare.com'],
  // The container carries only what the server uses. `next start` cannot run such a build, so it is asked for.
  ...(process.env.NEXT_STANDALONE && { output: 'standalone', outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)) }),
}
export default nextConfig
