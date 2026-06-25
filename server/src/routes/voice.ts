import type { FastifyInstance } from 'fastify';
import { VOICE_TOOL_DEFS, executeTool } from '../agent/tools.js';
import { getConversation } from '../agent/loop.js';

/**
 * OpenAI Realtime voice mode. Ported + trimmed from Pika-Editor.
 *   GET  /voice/status   → { hasKey }
 *   POST /voice/session  → mint an ephemeral realtime client secret
 *   POST /voice/tool     → execute a realtime tool call (delegate + UI control)
 *   POST /voice/sync     → append the call transcript into the Claude conversation
 *
 * The realtime agent is light: it delegates creative work to Claude
 * (delegate_to_claude → the shared agent loop, same sessionId) and drives
 * navigation/playback via the direct UI-control tools. Tokens stay on the
 * server; the browser only ever gets a short-lived ephemeral secret.
 */

const REALTIME_MODEL = 'gpt-realtime';
const DEFAULT_VOICE = process.env.VOICE_ID ?? 'alloy'; // try 'marin' / 'cedar' for warmer
const TRANSCRIBE_MODEL = 'gpt-4o-mini-transcribe';

const INSTRUCTIONS = [
  "You are Pika, a warm, decisive creative director on a live voice call with the user. You're helping them make a short video, talking like a creative collaborator.",
  '',
  'Talk BRIEFLY — one short spoken phrase per turn. No long explanations. React, suggest, move things forward.',
  '',
  'For anything that CREATES or CHANGES the video — the initial idea/brief, scenes, the script, images, music — call `delegate_to_claude` with a clear brief that includes everything the user said (style, mood, intent). Claude does the real work and the screen updates live. Examples: "make a teaser for a cozy coffee shop", "add a scene at the end", "make scene 2 moodier", "drop the music".',
  '',
  "Before you hand work to Claude, in ONE short phrase confirm what you heard and what you're about to do, THEN call `delegate_to_claude` in the same turn — e.g. \"Love it — a cozy coffee-shop teaser, putting that together now.\"",
  '',
  'When `delegate_to_claude` returns a FIRST CUT, the returned summary IS the script — read it back to the user scene by scene, close to verbatim. This is the ONE time you speak more than a short phrase. For later edits, read the summary back in a short phrase.',
  '',
  'For NAVIGATION / PLAYBACK call the direct tool and say NOTHING (the user sees + hears it): control_playback (play/pause/restart), set_tab (scenes/animation), goto_scene (e.g. S3 for "scene 3"), set_muted, enter_fullscreen.',
  '',
  'Only act on explicit asks. For opinions / brainstorming / "what do you think", just talk — do not delegate.',
].join('\n');

/** Anthropic tool def → OpenAI realtime function tool. Our schemas are clean. */
function toRealtimeTools(defs: typeof VOICE_TOOL_DEFS): unknown[] {
  return defs.map((d) => ({
    type: 'function',
    name: d.name,
    description: d.description,
    parameters: d.input_schema,
  }));
}

export async function voiceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/voice/status', async () => ({ hasKey: !!process.env.OPENAI_API_KEY }));

  app.post('/voice/session', async (_req, reply) => {
    const key = process.env.OPENAI_API_KEY;
    if (!key) {
      reply.code(503);
      return { ok: false, error: 'OPENAI_API_KEY not set' };
    }
    try {
      const res = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session: {
            type: 'realtime',
            model: REALTIME_MODEL,
            instructions: INSTRUCTIONS,
            tools: toRealtimeTools(VOICE_TOOL_DEFS),
            tool_choice: 'auto',
            audio: {
              input: { transcription: { model: TRANSCRIBE_MODEL } },
              output: { voice: DEFAULT_VOICE },
            },
          },
        }),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        reply.code(res.status);
        return { ok: false, error: `realtime session failed (${res.status}): ${txt.slice(0, 200)}` };
      }
      const j = (await res.json()) as { value?: string; expires_at?: number; session?: { id?: string } };
      return { ok: true, clientSecret: j.value, sessionId: j.session?.id, expiresAt: j.expires_at, model: REALTIME_MODEL, voice: DEFAULT_VOICE };
    } catch (err) {
      reply.code(500);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  app.post('/voice/tool', async (req) => {
    const { name, input, sessionId = 'default' } = (req.body ?? {}) as { name?: string; input?: unknown; sessionId?: string };
    if (!name) return { ok: false, error: 'name required' };
    try {
      const out = await executeTool(name, input ?? {}, { sessionId });
      return out.error ? { ok: false, error: out.content } : { ok: true, result: out.content };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  app.post('/voice/sync', async (req) => {
    const { sessionId = 'default', transcript } = (req.body ?? {}) as { sessionId?: string; transcript?: string };
    if (transcript && transcript.trim()) {
      getConversation(sessionId).push({ role: 'user', content: `[voice call transcript]\n${transcript.trim()}\n[end voice call]` });
    }
    return { ok: true };
  });
}
