import { join } from 'node:path'

/** The till's screens are plain files served by the agent on this computer, so they open without a connection. */
/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  output: 'export',
  images: { unoptimized: true },
  turbopack: { root: join(import.meta.dirname, '../..') },
}
