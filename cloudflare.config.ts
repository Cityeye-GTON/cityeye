import { bindings, defineConfig, defineWorker, triggers } from 'cf/config';

/**
 * Each pilot is its own site, built from this code:
 *   default mode → worker "cityeye": waste sites of Қонаев. It also runs the
 *     scheduled jobs and takes the Telegram bot's updates for both pilots.
 *   --env abai   → worker "abai": «Голос района» of область Абай. No jobs here,
 *     so nothing is sent twice.
 *   --env konaev → worker "konaev": staff site of the Қонаев waste sites, no jobs.
 * Which direction a site shows is set at build time by NEXT_PUBLIC_SITE_DIRECTION.
 */
export default defineConfig(({ mode }) => {
  const abai = mode === 'abai';
  const konaev = mode === 'konaev';
  // Only the main worker runs the scheduled jobs and takes the bot's updates.
  const runsJobs = !abai && !konaev;
  return {
    worker: defineWorker({
      name: abai ? 'abai' : konaev ? 'konaev' : 'cityeye',
      entrypoint: './cloudflare/worker.js',
      compatibilityDate: '2026-10-12',
      compatibilityFlags: ['nodejs_compat'],
      // Run next to the database: a page takes several queries, and each one otherwise
      // crosses half the world. Cloudflare moves the worker once it has seen enough traffic.
      placement: { mode: 'smart' },
      assets: { notFoundHandling: 'none' },
      triggers: !runsJobs
        ? []
        : [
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
  };
});
