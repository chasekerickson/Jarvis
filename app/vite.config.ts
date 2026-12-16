import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

// base './' lets the app work from chasekerickson.github.io/Jarvis/.
// The finished site is written to ../docs, which GitHub Pages serves.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {outDir: '../docs', emptyOutDir: true},
  // The backup-voice worker uses modern modules (needed by its speech engine).
  worker: {format: 'es'},
});
