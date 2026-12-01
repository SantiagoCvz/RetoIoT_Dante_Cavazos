import { defineConfig } from 'vite';

// El build queda en "web services/static/app" y Flask lo sirve: "/" → index.html, "/app/..." → assets.
export default defineConfig({
  base: '/app/',
  build: {
    outDir: '../static/app',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/lecturas': 'http://localhost:5000',
    },
  },
});
