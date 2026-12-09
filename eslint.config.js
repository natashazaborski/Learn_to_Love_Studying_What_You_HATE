import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'playwright-report/**', 'test-results/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': 'off',
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Security boundary: the browser must never import server code, provider SDKs or prompts.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'groq-sdk', message: 'Provider SDKs are server-side only (apps/gateway).' },
            { name: '@study-coach/prompts', message: 'System prompts are owned by the gateway.' },
            { name: '@study-coach/gateway', message: 'The browser talks to the gateway over HTTP only.' },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'Arbitrary HTML rendering is not allowed. Render text through React.',
        },
        {
          selector: "MemberExpression[object.name='localStorage']",
          message: 'Use IndexedDB repositories. Never put study data or secrets in localStorage.',
        },
      ],
    },
  },
);
