import { runTurn } from './loop.js';

/**
 * Voice → Claude delegation. The realtime voice agent (gpt-realtime) is light;
 * for any substantive/creative work it calls the `delegate_to_claude` tool,
 * which runs a full Claude turn here against the SAME conversation memory the
 * text chat uses (shared sessionId). Claude's tool calls broadcast agent-actions
 * + generation over the /events SSE exactly as when typing, and we return a
 * short summary the voice agent reads aloud.
 *
 * No recursion: `delegate_to_claude` is a voice-only tool and is NOT in Claude's
 * TOOL_DEFS, so the delegated turn can never call it.
 */
export interface DelegateResult {
  ok: boolean;
  summary: string;
  actions: { name: string; ok: boolean }[];
  error?: string;
}

export async function runDelegatedTurn(sessionId: string, brief: string): Promise<DelegateResult> {
  if (!brief.trim()) return { ok: false, summary: '', actions: [], error: 'empty brief' };
  try {
    const r = await runTurn({ sessionId, message: `[voice request] ${brief}` });
    return {
      ok: true,
      summary: r.text || (r.actions.length ? 'Done.' : 'Okay.'),
      actions: r.actions,
    };
  } catch (err) {
    return { ok: false, summary: '', actions: [], error: err instanceof Error ? err.message : String(err) };
  }
}
