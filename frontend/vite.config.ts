import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // MapLibre's tile worker is an ES module (see components/ReliefMap3D.tsx).
  build: {
    // lite.html is the lightest volunteer page, for 2G.
    rolldownOptions: { input: { main: 'index.html', lite: 'lite.html' } },
  },
  worker: { format: 'es' },
  // Loaded only when a page needs them, so name them here or the dev server finds them too late.
  optimizeDeps: { include: ['leaflet', 'qrcode', 'maplibre-gl'] },
  server: {
    port: 5173,
    // Allow importing the shared API contract from ../shared
    fs: { allow: ['..'] },
  },
});
