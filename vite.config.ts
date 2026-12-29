import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

/** Mounts the FarmProof scoring API (server/api.ts) inside the dev server. */
function farmproofApi(): Plugin {
  return {
    name: 'farmproof-api',
    configureServer(server) {
      // Server-only secrets (SCORER_PRIVATE_KEY, ...) live in .env without a VITE_ prefix.
      const env = loadEnv('development', process.cwd(), '')
      for (const [key, value] of Object.entries(env)) {
        if (process.env[key] === undefined) process.env[key] = value
      }
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          void (async () => {
            try {
              const mod = (await server.ssrLoadModule('/server/api.ts')) as typeof import('./server/api')
              const body = Buffer.concat(chunks)
              const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
                method: req.method,
                headers: req.headers as Record<string, string>,
                body: req.method === 'GET' || req.method === 'HEAD' || body.length === 0 ? undefined : body,
              })
              const ip = req.socket.remoteAddress ?? 'unknown'
              const response = await mod.handleApi(request, ip)
              if (!response) return next()
              res.statusCode = response.status
              response.headers.forEach((value, key) => res.setHeader(key, value))
              res.end(await response.text())
            } catch (err) {
              res.statusCode = 500
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Server error' }))
            }
          })()
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), nodePolyfills(), farmproofApi()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
    dedupe: ['react', 'react-dom'],
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      '@tanstack/react-query',
      'wagmi',
      'wagmi/chains',
      'wagmi/connectors',
      'viem',
      'viem/chains',
      'connectkit',
      'framer-motion',
      'lucide-react',
      'sonner',
      'clsx',
      'tailwind-merge',
      'vite-plugin-node-polyfills/shims/buffer',
      'vite-plugin-node-polyfills/shims/global',
      'vite-plugin-node-polyfills/shims/process',
    ],
  },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks: {
          viem: ['viem'],
          wagmi: ['wagmi', '@tanstack/react-query'],
        },
      },
    },
  },
  server: {
    allowedHosts: true,
    cors: true,
  },
})
