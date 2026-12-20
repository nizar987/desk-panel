import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// The widget lives in ../widget and imports 'uebersicht'; here that is the app's stand-in.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { uebersicht: fileURLToPath(new URL('./src/uebersicht.js', import.meta.url)) },
    dedupe: ['react', 'react-dom'], // the widget's files sit outside this folder, away from its node_modules
  },
  clearScreen: false,
  server: { port: 1420, strictPort: true, fs: { allow: ['..'] } },
  build: { target: ['es2021', 'chrome105', 'safari15'], outDir: 'dist', emptyOutDir: true },
});
