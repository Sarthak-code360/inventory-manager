import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'src/client',
  plugins: [react()],
  build: { outDir: '../../dist/client', emptyOutDir: true, sourcemap: false },
  server: {
    port: 5173,
    // Regex so only real API calls (/api/...) are proxied - not source files like /api.ts.
    proxy: { '^/api/': { target: 'http://localhost:3000', changeOrigin: false } },
  },
});
