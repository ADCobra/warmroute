import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Allow importing the shared API contract from ../shared
    fs: { allow: ['..'] },
  },
});
