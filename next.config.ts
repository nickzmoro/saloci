import type { NextConfig } from 'next'

const config: NextConfig = {
  experimental: { inlineCss: true },
  turbopack: {
    resolveAlias: {
      // Next's configured browser baseline has the built-ins in this bundle.
      '../build/polyfills/polyfill-module': './src/lib/browser-compat.ts',
    },
  },
}

export default config
