import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Gebaut wird nach web/dist. Der Server liefert diesen Ordner aus (feste Tabelle, strenge CSP ohne Inline-Skripte und -Stile).
// Adressen sind echte Pfade (/inbox/…), deshalb ist die Basis „/“.
export default defineConfig({
  base: '/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', sourcemap: false },
});
