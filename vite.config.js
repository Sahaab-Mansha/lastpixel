import { defineConfig } from 'vite';

// Relative base so the build works from any folder (CrazyGames uploads a zip).
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
    // Phaser in its own file: it rarely changes, so browsers keep it cached
    // across game updates.
    rollupOptions: {
      output: {
        manualChunks: (id) => (id.includes('node_modules/phaser') ? 'phaser' : undefined),
      },
    },
  },
  server: { host: true },
});
