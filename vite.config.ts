import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const webPort = Number(process.env.GWEN_WEB_PORT) || 5173;
const apiPort = Number(process.env.GWEN_PORT) || 4173;

export default defineConfig({
  root: 'src',
  publicDir: '../public',
  plugins: [react()],
  base: './',
  server: {
    host: '127.0.0.1',
    port: webPort,
    strictPort: true,
    proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } }
  },
  build: { outDir: '../dist', emptyOutDir: true }
});
