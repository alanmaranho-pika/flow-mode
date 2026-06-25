import { runTurn } from './loop.js';
import { getSession } from './session.js';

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
    // If this turn produced a first cut, hand the voice agent the scene scripts to read
    // back. Otherwise (edits, chat) keep Claude's terse prose summary.
    const session = getSession(sessionId);
    const madeCut = r.actions.some((a) => a.name === 'generate_first_cut' && a.ok);
    const summary =
      madeCut && session.lastCutScript
        ? session.lastCutScript
        : r.text || (r.actions.length ? 'Done.' : 'Okay.');
    return { ok: true, summary, actions: r.actions };
  } catch (err) {
    return { ok: false, summary: '', actions: [], error: err instanceof Error ? err.message : String(err) };
  }
}
