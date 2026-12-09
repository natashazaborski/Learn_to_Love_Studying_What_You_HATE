#!/usr/bin/env node
/**
 * Verifies that no credentials can reach the browser bundle.
 *
 * Builds the web app with a canary GROQ_API_KEY (and a VITE_-prefixed decoy)
 * in the environment, then scans every emitted file for the canary, for
 * provider-key patterns, and for server-only module names.
 *
 * Usage: pnpm check:bundle
 */
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'apps', 'web', 'dist');
const CANARY = 'gsk_BUNDLE_CANARY_0123456789abcdef';

execSync('pnpm --filter @study-coach/web build', {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, GROQ_API_KEY: CANARY, VITE_GROQ_API_KEY_DECOY: 'not-used', AI_PROVIDER: 'groq' },
});

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files.push(path);
  }
};
walk(dist);

const forbidden = [
  { label: 'canary API key', pattern: new RegExp(CANARY) },
  { label: 'Groq-style key', pattern: /gsk_[A-Za-z0-9]{20,}/ },
  { label: 'GROQ_API_KEY reference', pattern: /GROQ_API_KEY/ },
  { label: 'server-only SDK', pattern: /groq-sdk|api\.groq\.com/ },
  { label: 'gateway system prompt', pattern: /You are a proactive, source-grounded study coach/ },
];

const failures = [];
for (const file of files) {
  const content = readFileSync(file, 'utf8');
  for (const { label, pattern } of forbidden) {
    if (pattern.test(content)) failures.push(`${label} found in ${file.slice(root.length)}`);
  }
}

if (failures.length > 0) {
  console.error('\nBundle secret check FAILED:\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
console.log(`\nBundle secret check passed: scanned ${files.length} files in apps/web/dist.`);
