import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "cityeye",
    entrypoint: "./cloudflare/worker.js",
    compatibilityDate: "2026-10-12",
    compatibilityFlags: ["nodejs_compat"],
    assets: { notFoundHandling: "none" },
    triggers: [
      triggers.scheduled({ schedule: "*/2 * * * *" }),
      triggers.scheduled({ schedule: "*/5 * * * *" }),
      triggers.scheduled({ schedule: "0 3 * * *" }),
      triggers.scheduled({ schedule: "30 3 * * *" }),
      triggers.scheduled({ schedule: "0 4 * * *" }),
    ],
    env: {
      ASSETS: bindings.assets(),
    },
  }),
});
