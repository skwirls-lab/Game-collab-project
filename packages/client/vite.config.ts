import { defineConfig } from 'vite';

// Art slot images live in the repository's `assets/` folder and are served from the site root
// (`assets/art/x.png` is `/art/x.png`). ASSETS_DIR points a build at another folder.
export default defineConfig({
  publicDir: process.env.ASSETS_DIR ?? '../../assets',
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1500 },
});
