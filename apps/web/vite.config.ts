import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Port and API target are overridable so the E2E suite can run on its own
 * pair of ports (see playwright.config.ts). Without that, a test run and a
 * dev server compete for 5173/3000 -- and because the two use different
 * databases, the collision surfaces as confusing test failures rather than
 * an obvious port conflict.
 *
 * Defaults are the ordinary dev values, so `npm run dev -w apps/web` is
 * unaffected.
 */
const port = Number(process.env["DEV_SERVER_PORT"] ?? 5173);
const apiTarget = process.env["API_PROXY_TARGET"] ?? "http://localhost:3000";

export default defineConfig({
  plugins: [react()],
  server: {
    port,
    // Fail loudly instead of silently moving to the next free port: something
    // waiting on a fixed URL (Playwright) would otherwise hang until timeout.
    strictPort: true,
    proxy: {
      // The backend must see every request as same-origin (Sec-Fetch-Site:
      // same-origin) for its CSRF check to pass. Proxying here means the
      // browser only ever talks to its own origin; Vite forwards to the API
      // server-to-server, which isn't subject to fetch-metadata headers at
      // all. Without this, a direct fetch to the API from a page served on a
      // different port would be genuinely cross-origin and every write would
      // be rejected.
      "/api": apiTarget,
      "/health": apiTarget,
    },
  },
});
