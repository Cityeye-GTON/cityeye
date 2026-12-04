import nextVitals from 'eslint-config-next/core-web-vitals';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: [
      'node_modules/**',
      '.next/**',
      'dist/**',
      '.cloudflare/**',
      '.vercel/**',
      '.vinext/**',
      'public/sw.js',
      '.playwright-mcp/**',
    ],
  },
  ...nextVitals,
  prettier,
  {
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // Existing code syncs state in effects in several large tabs/hooks;
      // fixing all occurrences is a risky refactor, so keep it visible as a warning.
      'react-hooks/set-state-in-effect': 'warn',
      // A name used but never imported fails only when that screen opens: the
      // build passes. This rule catches it before review.
      'no-undef': 'error',
    },
  },
];
