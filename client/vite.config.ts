// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
//
// flow-studio: the client talks to the standalone Node server (server/) for the
// agent loop, SSE event bus, and media generation. We proxy those paths in dev.
// (The nitro/cloudflare build target is inherited for now and will be retired
// when a production build is needed — local dev runs via `bun dev`.)
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const SERVER = process.env.FLOW_SERVER_URL ?? "http://127.0.0.1:3090";

export default defineConfig({
  tanstackStart: {
    server: { entry: "server" },
  },
  vite: {
    server: {
      proxy: {
        // SSE channels — disable proxy buffering/ws upgrade so streams flow.
        "/events": { target: SERVER, ws: false, changeOrigin: false },
        "/chat": { target: SERVER, ws: false, changeOrigin: false },
        // Generation + asset routes (Phase 3).
        "/generate": SERVER,
        "/assets": SERVER,
        // Voice mode (Phase: voice) — plain JSON routes (status/session/tool/sync).
        "/voice": SERVER,
      },
    },
  },
});
