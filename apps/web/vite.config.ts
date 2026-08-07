import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // The backend must see every request as same-origin (Sec-Fetch-Site:
      // same-origin) for its CSRF check to pass. Proxying here means the
      // browser only ever talks to its own origin (localhost:5173); Vite
      // forwards to the API server-to-server, which isn't subject to
      // fetch-metadata headers at all. Without this, a direct
      // fetch("http://localhost:3000/...") from a page served at :5173
      // would be genuinely cross-origin (different port) and every write
      // would be rejected.
      "/api": "http://localhost:3000",
      "/health": "http://localhost:3000",
    },
  },
});
