import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // GitHub Pages (project site) usa base /<repo>/; em dev continua "/"
  base: process.env.GITHUB_ACTIONS ? '/Vessie-Studios/' : '/',
  plugins: [react()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
  build: {
    target: 'esnext',
  },
  // @ts-expect-error vitest config picked up by vitest
  test: {
    environment: 'node',
    include: ['src/tests/**/*.test.ts'],
  },
})
