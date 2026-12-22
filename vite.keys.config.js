import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Builds ONLY the hidden keyboard-piano page (keys-q4k8n.html), as a second
// pass after the main app build (see the "build" script in package.json).
//
// It is a separate build on purpose: the main app's output stays exactly
// what vite.config.js produces, and this page shares no bundle with it.
// Everything it emits lands in dist/keys-q4k8n.html and dist/assets/keys/,
// so it can never overwrite one of the app's files.
//
// Local dev needs none of this: `npm run dev`, then open /keys-q4k8n.html.
// In production vercel.json maps the unlisted path /__keys-q4k8n to the file.
export default defineConfig({
  plugins: [react()],
  publicDir: false, // the main build already copied public/
  build: {
    outDir: 'dist',
    emptyOutDir: false, // keep the app that was just built
    assetsDir: 'assets/keys',
    sourcemap: false,
    rollupOptions: { input: 'keys-q4k8n.html' },
  },
});
