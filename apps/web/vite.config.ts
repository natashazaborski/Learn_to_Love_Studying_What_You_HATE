import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Production Content-Security-Policy. Not applied in dev because Vite's HMR
 * client relies on inline scripts. No third-party origins are allowed.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'study-coach-csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

export default defineConfig(({ mode }) => {
  // Read the root .env.local on the Node side only to find the gateway.
  // Nothing from it is exposed to the browser (only VITE_-prefixed variables
  // from apps/web would be, and the project defines none).
  const rootEnv = loadEnv(mode, repoRoot, '');
  const gatewayHost = process.env.GATEWAY_HOST ?? rootEnv.GATEWAY_HOST ?? '127.0.0.1';
  const gatewayPort = process.env.GATEWAY_PORT ?? rootEnv.GATEWAY_PORT ?? '3001';
  const proxy = {
    '/api': { target: `http://${gatewayHost}:${gatewayPort}`, changeOrigin: false },
  };

  return {
    plugins: [react(), tailwindcss(), contentSecurityPolicy()],
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy },
    build: { sourcemap: true, target: 'es2022' },
  };
});
