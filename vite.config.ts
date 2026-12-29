import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// GitHub Pages serves `docs/` from a subfolder, so every address is relative.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'docs', emptyOutDir: true, rollupOptions: { input: ['index.html', 'callback.html'] } },
});
