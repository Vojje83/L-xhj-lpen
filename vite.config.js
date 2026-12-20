import { defineConfig } from 'vite';

export default defineConfig({
  base: './',                       // relativa sökvägar – krävs för Capacitor (capacitor://localhost, https://localhost)
  build: { outDir: 'dist', emptyOutDir: true },
  server: { host: true, port: 5173 }
});
