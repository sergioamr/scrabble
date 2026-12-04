import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Served from the domain root (scrabble.engineer.blue). In dev we proxy the API
// and websocket to the Node server on :9970.
export default defineConfig({
  plugins: [vue()],
  base: '/',
  server: {
    port: 5180,
    proxy: {
      '/api': 'http://127.0.0.1:9970',
      '/socket.io': { target: 'http://127.0.0.1:9970', ws: true },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
