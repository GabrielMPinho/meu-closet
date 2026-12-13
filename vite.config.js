import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  plugins: [preact()],
  resolve: {
    // safe replacement (no new Function) so the strict Content-Security-Policy keeps working
    alias: { ndarray: fileURLToPath(new URL('./src/ndarray-lite.js', import.meta.url)) },
  },
  build: { outDir: 'dist', assetsDir: 'assets', sourcemap: false },
});
