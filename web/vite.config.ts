import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Gebaut wird nach web/dist. Der Server liefert diesen Ordner aus (feste Tabelle, strenge CSP ohne Inline-Skripte und -Stile).
// Adressen sind echte Pfade (/inbox/…), deshalb ist die Basis „/“.
// Belege-Build (ORBIT_PRUEF=1): gleiche Oberfläche mit Prüfschalter für die 3D-Szene (feste Stufe, Automatik aus, Zugang für die Aufnahme).
// Er landet nie in web/dist, sondern unter .tmp/, und wird nicht ausgeliefert.
const pruef = process.env.ORBIT_PRUEF === '1';

export default defineConfig({
  base: '/',
  plugins: [react()],
  define: { __ORBIT_PRUEF__: JSON.stringify(pruef) },
  build: {
    outDir: pruef ? '../.tmp/dist-pruef' : 'dist', emptyOutDir: true, target: 'es2022', sourcemap: false,
    // Himmel-Bilder (WebP) nie als data:-Adresse ins CSS einbetten (würde das Haupt-CSS aufblähen)
    assetsInlineLimit: (datei: string) => (datei.endsWith('.webp') ? false : undefined),
  },
});
