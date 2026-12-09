import { defineConfig } from 'vite';

/** Bundles the gateway for `node dist/index.js`. Workspace packages are inlined; npm deps stay external. */
export default defineConfig({
  build: {
    ssr: 'src/index.ts',
    outDir: 'dist',
    target: 'node22',
    emptyOutDir: true,
    sourcemap: true,
  },
  ssr: {
    noExternal: [/^@study-coach\//],
  },
});
