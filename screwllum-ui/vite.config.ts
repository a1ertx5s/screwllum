import { defineConfig } from 'vitest/config'
import { loadEnv, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd())
  const live = env.VITE_MOCK === 'false' || mode === 'live'
  // Browser requests stay same-origin so both fetch and EventSource can use the local API.
  const target = live ? new URL(env.VITE_API_BASE || '/api', 'http://127.0.0.1:3840') : null
  if (target && !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname))
    throw new Error('Web MVP 仅支持本机 API 服务')
  const proxy: Record<string, ProxyOptions> | undefined = target
    ? {
        '/api': {
          target: target.origin,
          changeOrigin: true,
          configure(proxyServer) {
            proxyServer.on('proxyRes', (upstream, _request, response) => {
              if (upstream.headers['content-type']?.startsWith('text/event-stream')) {
                // Forward the handshake after Vite copies headers, before the first heartbeat.
                queueMicrotask(() => {
                  if (!response.headersSent && !response.destroyed) response.flushHeaders()
                })
              }
            })
          },
          rewrite: (path: string) => path.replace(/^\/api/, target.pathname.replace(/\/$/, '')),
        },
      }
    : undefined
  return {
    plugins: [react(), tailwind()],
    server: { host: '127.0.0.1', proxy },
    preview: { host: '127.0.0.1', proxy },
    test: { include: ['tests/**/*.test.ts'] },
  }
})
