# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**flow-studio** — a chat-driven AI video creator for *naive* users, forked from `flow-mode`. The user describes a video in one sentence and an LLM agent ("Pika", a creative-director persona) takes its best shot at a **script + storyboard animatic** (stills + ken-burns motion), then the user refines conversationally. It's the simple-user counterpart to the sibling power-user editor `../Pika-Editor`, whose engine it adopts.

> **Active migration — read the plan.** This repo is mid-rebuild from a client-only Lovable app into a server-authoritative architecture. The approved plan + phase status live at `~/.claude/plans/yes-so-let-s-plan-cozy-harp.md`. When in doubt about *target* shape vs *current* shape, that plan is the source of truth. Status: **Phase 1 done** (fork + workspace + server skeleton + SSE transport). Phases 2–5 (Claude agent loop, Pika MCP generation, best-shot flow, video upgrade) pending.

## Workspace layout

bun workspace with two packages:
- **`client/`** — the UI: TanStack Start (SSR React 19), the Zustand store, and the animatic playback. Kept almost entirely from `flow-mode`. Talks to the server over HTTP/SSE (dev proxy in `client/vite.config.ts`).
- **`server/`** — NEW Fastify Node server (modeled on `Pika-Editor/server`). Runs the agent loop, the SSE event bus, and media generation. Replaces the old Cloudflare/Workers deploy.

## Commands

Package manager is **bun**. Run from the workspace root:
- `bun install` — install all packages (24h supply-chain guard in `bunfig.toml`; **`linker = "hoisted"`** is required — bun's isolated workspace linker breaks Vite/Rollup transitive resolution).
- `bun dev` — runs server (`:3090`, tsx watch) + client (`:8080`, vite) together via `concurrently`.
- `bun run build` — builds the client (the compile/typecheck gate; **no test suite**).
- Per-package: `cd server && bun run dev` · `cd client && bun run dev|build|lint|format`.
- **Local setup:** bun per machine — `curl -fsSL https://bun.sh/install | bash`, then `bun install`.

Env vars (gitignored `.env` at root, loaded by `server/src/index.ts`'s dotenv shim; see `.env.example`):
- `ANTHROPIC_API_KEY` — the agent LLM (Claude). **Required for Phase 2+.**
- `ELEVENLABS_API_KEY` — optional, music/SFX/voiceover (Phase 3+). Carried over and verified working.
- Pika MCP (Phase 3) auth is OAuth — the server owns its token store; no static key.

## Architecture

### Server ↔ client transport (Phase 1, in place)

Two SSE channels, both ported from Pika-Editor:
- **Global event bus** — `GET /events` (singleton `EventSource` in `client/src/lib/sse.ts`; `EventBus` in `server/src/events.ts`). The agent broadcasts `agent-action` / `gen-bound` / `pika-live-gen` events; `client/src/lib/serverEvents.ts`'s `applyServerEvent` maps each onto an **existing** Zustand store action (`setBrief`, `addBlock`, `setScenes`, `updateScene`, …). Unknown/out-of-order events must be tolerated.
- **Per-turn chat stream** — `POST /chat/turn` streams `text_delta` / `thinking_delta` / `tool_start` / `tool_end` / `done` for the live chat. (Currently a stub that echoes; Phase 2 replaces it with the Claude tool-calling loop.)

### The agent loop (Phase 2 — target)

Moves server-side: a Claude (Anthropic Messages API) streaming tool-calling loop in `server/src/`, ported from `Pika-Editor/server/src/routes/chat.ts`. The interview is **multiple HTTP turns** — the loop runs until it hits a blocking `ask_*` tool, persists the conversation (per-`sessionId` memory), emits `done{awaiting_user}`, and returns; the next `POST /chat/turn` resumes it. The old client-side `runAgent()` in `client/src/lib/agent/runner.ts` is being gutted into a thin SSE client. Tools + system prompt move to `server/src/agent/`.

### Generation & subject consistency (Phase 3 — target)

All media via the **Pika MCP** (`gpt-image-2` stills/portraits, `seedance-2-pro-r2v`/`kling-v3-omni` video, ElevenLabs music/SFX/voiceover). Fire-and-forget + poll + auto-bind + SSE. Subject consistency: cast portrait → scene-still `reference_images` → video reference frame. **Critical:** Pika fetches reference images server-side, so refs must be uploaded via `pika_upload_asset` (a `localhost`/base64 URL is unreachable). Generated assets download to `server/assets/` and the store holds a relative URL (not base64).

### Client UI & state (kept from flow-mode)

`client/src/routes/index.tsx` is the only page: sidebar + `Workspace` (renders the current block or storyboard) + chat stream + composer. `Workspace.tsx`'s `renderBlock` maps each `GenUiBlock` kind to a picker in `client/src/components/workspace/`. Single Zustand store `client/src/lib/store.ts` holds `project` (brief, vibe, aspect, cast, audio, scenes), `messages`, and `blocks` (only the most recent of each kind; see `addBlock`). Invariants worth preserving: `setCast` merges by id-or-name to keep portraits, prunes dangling `castIds`, and invalidates dependent scene images; `removeCastMember` does the same. TanStack routing: don't create `pages/`/`app/`; `__root.tsx` is the only shell; `routeTree.gen.ts` is generated.

### Animatic playback (kept; central to the new flow)

`client/src/lib/playback.ts` is a requestAnimationFrame loop with playhead/progress + single-audio-element sync (3s default scene duration). `StoryboardView.tsx` applies `.kenburns` (driven by `--kb-dur`) + `.animatic-in`. The best-shot flow (Phase 4) auto-plays this as soon as the first scene image is ready.

## Build/config constraints

- **Do not add Vite plugins manually.** `client/vite.config.ts` uses `@lovable.dev/vite-tanstack-config` (bundles tanstackStart, viteReact, tailwindcss, tsConfigPaths, `@` alias). It auto-skips the nitro/cloudflare plugin outside Lovable context, so production builds target a plain client. Pass extra config via `defineConfig({ vite: { ... } })` (that's how the dev proxy is added).
- `bunfig.toml`: keep `linker = "hoisted"` and the 24h `minimumReleaseAge` guard (confirm before adding `minimumReleaseAgeExcludes`).
- Tailwind **v4** — config in `client/src/styles.css` via `@theme`, not a JS config. shadcn/ui "new-york"; components land in `client/src/components/ui/`.

## Design tokens & motion (frontend rules)

Tokens are CSS variables in `client/src/styles.css` (`:root`, exposed via `@theme inline`). **Use token utilities (`bg-canvas`, `text-ink`, `text-ink-tertiary`, `border-border`, `bg-lilac`), never hard-coded hex.** Single theme — `.dark` is a no-op.
- **Lilac is the brand accent.** `--lilac: #cfc3ff`, `--lilac-soft: rgba(207,195,255,0.2)`, `--lilac-deep: #806eca` (focus ring). Active/selected states use lilac — **never black** (matches Pika-Editor's `#806eca`).
- **Ink scale** for text: `--ink #0d0d0d` → `-secondary` → `-tertiary` → `-quaternary`. Surfaces `--canvas #fcfaf7`, `--surface #fff`.
- **Fonts:** body Inter (`--font-sans`); display Archivo Black (`--font-display`) for titles. Radii `--radius-sm..2xl` (base 18px).
- **Signature motion** (reuse, don't reinvent): `<TextReveal>` per-char typewriter with a lilac gradient mask on the leading chars; `<ShimmerReveal>` single lilac sweep on mount (wrap freshly generated tiles). Also in `styles.css`: `.kenburns`, `.animatic-in`, `.ephemeral-out`, `.tilt-left/right`, `.thinking-dot`.

## Reference — `../Pika-Editor`

GitHub `Mellis-Labs/Pika-Editor`, the mature power-user editor we port the engine from (npm workspaces; Fastify `server/` + Vite `client/` + `library/`). Port targets: `server/src/routes/chat.ts` (agent loop), `server/src/events.ts` + `client/src/sse.ts` (bus), `server/src/agent/{memory,pika-mcp,pika-auth,pending-gens,gen-events}.ts`, `server/src/routes/{music,sfx}.ts`. Its `client/src/store.ts` (~1400 lines, undo/redo + autosave, SSE-driven) is the convergence reference for ours. The fork's git remote was renamed `flow-mode-upstream` (no `origin`) so nothing pushes by accident.
