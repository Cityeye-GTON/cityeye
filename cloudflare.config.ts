import { bindings, defineConfig, defineWorker, triggers } from 'cf/config';

export default defineConfig({
  worker: defineWorker({
    name: 'cityeye',
    entrypoint: './cloudflare/worker.js',
    compatibilityDate: '2026-10-12',
    compatibilityFlags: ['nodejs_compat'],
    // Run next to the database: a page takes several queries, and each one otherwise
    // crosses half the world. Cloudflare moves the worker once it has seen enough traffic.
    placement: { mode: 'smart' },
    assets: { notFoundHandling: 'none' },
    triggers: [
      triggers.scheduled({ schedule: '*/2 * * * *' }),
      triggers.scheduled({ schedule: '*/5 * * * *' }),
      triggers.scheduled({ schedule: '0 3 * * *' }),
      triggers.scheduled({ schedule: '30 3 * * *' }),
      triggers.scheduled({ schedule: '0 4 * * *' }),
    ],
    env: {
      ASSETS: bindings.assets(),
    },
  }),
});
