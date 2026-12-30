import preact from '@preact/preset-vite'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'web',
  plugins: [preact()],
  build: { outDir: '../dist', emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  server: { port: 5199, proxy: Object.fromEntries(['/api', '/img', '/icon-', '/newsletter/'].map(p => [p, process.env.API ?? 'http://localhost:8183'])) },
})
