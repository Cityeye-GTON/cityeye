import { spawnSync } from 'node:child_process';

const result = spawnSync('vite', ['build'], {
  // Demo users are local-only. The API deliberately rejects demo identity
  // headers in production, so keep the client from offering an unusable and
  // unsafe demo login in deployed builds.
  env: {
    ...process.env,
    NODE_ENV: 'production',
    NEXT_PUBLIC_ENABLE_DEMO: 'false',
    ENABLE_DEMO_AUTH: 'false',
  },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
