import {build} from 'vite';
await build({
  configFile: false, publicDir: false,
  build: { outDir: 'render-worker/dist', lib: {entry: 'render-worker/convert.ts', name: 'DYH', formats: ['iife'], fileName: () => 'convert.js'} }
});
