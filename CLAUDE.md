# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

"Flow mode" for Pika — a chat-driven AI video creation tool. The user describes a video; an LLM agent ("Pika", a creative-director persona) interviews them by rendering interactive UI blocks (visual probes, vibe pickers, aspect-ratio cards, cast confirmation, audio choices) and ends by generating a storyboard of scenes with AI images. Built on TanStack Start (SSR React 19) and deployed to Cloudflare Workers. Migrated out of Lovable into a local Claude Code workspace.

## Commands

Package manager is **bun** (`bun.lock`, `bunfig.toml`). Scripts are plain Vite commands, so `npm run <script>` also works, but bun is canonical — don't add a `package-lock.json`.

**Local setup:** bun must be installed per machine — `curl -fsSL https://bun.sh/install | bash` (then restart the shell or `source ~/.zshrc`), followed by `bun install`.

- `bun install` — install deps (respects the 24h supply-chain guard below)
- `bun dev` — dev server (Vite)
- `bun run build` — production build (`build:dev` for development mode); this is the compile/type check gate — there is **no test suite**
- `bun run preview` — preview the production build
- `bun run lint` — ESLint · `bun run format` — Prettier write

Required env vars (read server-side only, **per-request** — see `src/lib/config.server.ts`):
- `LOVABLE_API_KEY` — required for `/api/agent` (LLM) and `/api/generate-image`. Both hit the Lovable AI Gateway (`https://ai.gateway.lovable.dev`, OpenAI-compatible). This is the one remaining cloud dependency from Lovable — functional, not boilerplate.
- `ELEVENLABS_API_KEY` — optional, only for `/api/generate-audio` (AI music). Returns 503 if missing.

## Build/config constraints

- **Do not add Vite plugins manually.** `vite.config.ts` uses `@lovable.dev/vite-tanstack-config`, which already bundles tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (Cloudflare target), the `@` path alias, and error-logger plugins. Re-adding any breaks the build with duplicate-plugin errors. Pass extra config through `defineConfig({ vite: { ... } })`. (This is a load-bearing Lovable package — keep it.)
- `bunfig.toml` enforces a 24h supply-chain guard (`minimumReleaseAge`) — new packages must be >1 day old. Confirm with the user before adding a `minimumReleaseAgeExcludes` entry.
- Tailwind **v4** — config lives in `src/styles.css` via `@theme`, **not** a JS/TS config file. shadcn/ui "new-york" style; `bunx shadcn@latest add <component>` lands components in `src/components/ui/`.

## Architecture

### The agentic loop (the core of the app)

Everything flows through one client-side function: `runAgent()` in `src/lib/agent/runner.ts`.

1. `runAgent()` POSTs the full `transcript` + a sanitized `projectState` to `/api/agent` (`src/routes/api/agent.ts`), which prepends `SYSTEM_PROMPT` + a JSON dump of project state and streams the LLM response (SSE, OpenAI chat-completions format) straight back from the gateway.
2. The client parses the SSE stream by hand, accumulating `delta.content` (assistant text, shown live in chat) and `delta.tool_calls` (accumulated **by index** since arguments arrive fragmented across chunks).
3. Tool calls dispatch via `dispatchTool()`, which mutates the Zustand store to render UI blocks and kick off async image generation.
4. **Blocking vs non-blocking tools:** the `BLOCKING` set (`ask_*` tools) means "wait for user input" — the loop stops after the first blocking tool and truncates any tool calls emitted after it. `set_brief` triggers an automatic recursive `runAgent()` follow-up. This enforces the system prompt's "one ask per turn" rule even if the model misbehaves.

Tool JSON schemas live in `src/lib/agent/tools.ts`. Conversation flow is governed **entirely** by `src/lib/agent/systemPrompt.ts` — **edit the system prompt to change how the interview flows, not the runner.** Activity-log labels live in `TOOL_LABEL` in the runner.

**Adding a new agent tool touches four places:** the schema in `tools.ts`, a `dispatchTool` case in `runner.ts`, a `GenUiBlock` variant in `src/lib/agent/types.ts`, and a `renderBlock` case in `Workspace.tsx` (plus the system prompt if the agent should call it).

### State

Single Zustand store, `src/lib/store.ts` (`useStore`). Three parallel representations:
- `transcript` — OpenAI-format message list sent verbatim to the LLM (includes `tool`/`tool_calls` messages).
- `messages` — human-facing chat bubbles (subset/derivative; user messages marked `ephemeral`).
- `project` — the structured `Project` (brief, vibe, aspect, cast, audio, scenes, status). `blocks` — active workspace UI blocks (only the most recent of each kind kept; see `addBlock`).

Non-trivial invariants to preserve: `setCast` merges by id-or-name to keep existing portraits, prunes dangling `castIds` from scenes, and invalidates scene images when cast changes; `removeCastMember` does the same cleanup. The runner's `sanitizeProject()` strips image data URLs and derives `castReady` before sending state to the LLM — keep payloads small and **never leak base64 to the model.**

### Generation & subject consistency

Images come from `/api/generate-image` (Gemini "nano-banana"-style model). Cast portraits are passed as `referenceImageUrls` into scene-image generation so a character's likeness stays consistent across shots — hence the storyboard flow requires every cast member to have a portrait before `build_storyboard` runs (`castReady` gate, enforced in both the system prompt and the cast UI). Generated images return as `data:` base64 URLs stored directly in state.

### UI shell

`src/routes/index.tsx` is the only real page: sidebar + `Workspace` (renders current block or storyboard) + chat stream + composer. `Workspace.tsx`'s `renderBlock` maps each `GenUiBlock` kind to a picker in `src/components/workspace/`. Sidebar auto-collapses once a storyboard exists.

### Routing & SSR

TanStack Start file-based routing — see `src/routes/README.md` (don't create `pages/` or `app/`; `__root.tsx` is the only shell; `routeTree.gen.ts` is generated, never hand-edit). API routes under `src/routes/api/` use the `server.handlers` shape. SSR errors get special handling in `src/server.ts` / `src/start.ts` (catching h3's "swallowed throw" 500s). On Cloudflare, **env vars bind per-request** — always read `process.env` inside a handler, never at module scope.

## Design tokens & motion (frontend rules)

Design tokens are CSS variables in `src/styles.css` under `:root` and exposed to Tailwind via `@theme inline`. **Use the token utilities (`bg-canvas`, `text-ink`, `text-ink-tertiary`, `border-border`, `bg-lilac`), never hard-coded hex.** Single theme — `.dark` is intentionally a no-op.

- **Lilac is the brand accent.** `--lilac: #cfc3ff` (utility `lilac`/`accent`), `--lilac-soft: rgba(207,195,255,0.2)`, `--lilac-deep: #806eca` (focus `ring`). Active/selected states use lilac — **never black.**
- **Ink scale** for text: `--ink #0d0d0d` → `--ink-secondary` → `--ink-tertiary` → `--ink-quaternary`. Surfaces: `--canvas #fcfaf7`, `--surface #fff`.
- **Fonts:** body `--font-sans` (Inter); chunky display `--font-display` (Archivo Black) for project/scene titles. Radii scale `--radius-sm..2xl` (base 18px).

Signature motion (keep these reusable, don't reinvent per-component):
- **Text typewriter** — `<TextReveal>` (`src/components/reveal/TextReveal.tsx`) splits text into per-char spans (`.text-reveal`), staggered via `--char-i * 28ms`; the trailing `leadingCount` chars get the lilac gradient mask (`#0d0d0d → #806eca`). Use for agent prompts.
- **Container shimmer** — `<ShimmerReveal>` (`.shimmer-reveal`) sweeps a single lilac (`rgba(207,195,255,0.55)`) gradient pass on mount. Wrap freshly generated tiles/images.
- Other named helpers in `styles.css`: `.ephemeral-out` (fade+collapse), `.tilt-left`/`.tilt-right` (aspect cards), `.thinking-dot` (pulsing loader), `.kenburns` + `.animatic-in` (storyboard playback).

## Reference sync — `Pika-Editor` (coworker prototype)

A sibling repo lives at `../Pika-Editor` (GitHub `Mellis-Labs/Pika-Editor`, npm workspaces, **separate architecture**: Vite `client/` + Express-style `server/` + `library/`, SSE-driven; NOT TanStack Start). It's the more mature editor prototype to sync timeline/editing patterns from. Key state-management parallels for future convergence:

- Also a **single Zustand store** (`client/src/store.ts`, ~1400 lines) but far richer: adds **undo/redo, autosave, and edit actions**, and is **SSE-driven** — the agent mutates the store through server-sent events (mirroring how our `runAgent` dispatches tools into the store).
- Server owns canonical state via `server/src/state.ts` (project-paths singleton, atomic timeline writes, ETag-guarded `GET/POST /timeline`) — a pattern to adopt if flow-mode ever needs server-persisted projects (today our `Project` is client-only).
- **Shared Pika design language:** lavender accent (`#836ce0` / `#806eca`) and cream surfaces — `#806eca` matches our `--lilac-deep`. Keep accent tokens aligned across both repos; never use black for active states.

## Lovable migration notes

Functional Lovable pieces to **keep**: the AI Gateway calls in `api/agent.ts` + `api/generate-image.ts`, and the `@lovable.dev/vite-tanstack-config` plugin. Cosmetic leftovers safe to clean when convenient: the `Lovable App` / author `Lovable` / `@Lovable` metadata in `src/routes/__root.tsx`, and the unused `getGreeting` boilerplate in `src/lib/api/example.functions.ts` (a `createServerFn` demo with no callers).
