import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: ".",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
  },
  server: {
    // Dev proxy: /api/actions forwards to the local API server (the Vercel
    // serverless function run locally, e.g. `vercel dev`, on port 3000).
    // Until that server exists, point this at any local stub serving
    // POST /api/actions with {action, args} -> {ok, data} / {ok, error}.
    proxy: {
      "/api/actions": "http://localhost:3000",
    },
  },
});
