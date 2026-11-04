import { spawnSync } from 'node:child_process';

const result = spawnSync('vite', ['build'], {
  // Demo mode is opt-in per deployment: set ENABLE_DEMO_AUTH=true and
  // NEXT_PUBLIC_ENABLE_DEMO=true for the public demo. Demo identities can only
  // write rows marked is_demo, and real accounts are unaffected.
  env: {
    ...process.env,
    NODE_ENV: 'production',
    NEXT_PUBLIC_ENABLE_DEMO: process.env.NEXT_PUBLIC_ENABLE_DEMO ?? 'false',
    ENABLE_DEMO_AUTH: process.env.ENABLE_DEMO_AUTH ?? 'false',
  },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
