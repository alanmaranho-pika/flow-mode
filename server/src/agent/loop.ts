import Anthropic from '@anthropic-ai/sdk';
import { TOOL_DEFS, executeTool } from './tools.js';
import { SYSTEM_PROMPT } from './systemPrompt.js';

/**
 * The Claude tool-calling loop, shared by POST /chat/turn (streams to the
 * client via `emit`) and the voice delegate (headless, returns the summary).
 * Conversation state is in-memory per sessionId — voice + text share it.
 */

const MODEL = process.env.AGENT_MODEL ?? 'claude-opus-4-8';
const MAX_TOKENS = 8000;
const MAX_TURNS = 12;

export type ConvMessage = Anthropic.MessageParam;
const conversations = new Map<string, ConvMessage[]>();

export function getConversation(sessionId: string): ConvMessage[] {
  let conv = conversations.get(sessionId);
  if (!conv) { conv = []; conversations.set(sessionId, conv); }
  return conv;
}
export function clearConversation(sessionId: string): void {
  conversations.delete(sessionId);
}

export interface TurnEmit {
  text?: (delta: string) => void;
  toolStart?: (name: string, input: unknown) => void;
  toolEnd?: (name: string, error: boolean, preview: string | null) => void;
}

export interface TurnResult {
  text: string;
  actions: { name: string; ok: boolean }[];
  suspended: boolean;
  stopReason: string;
}

/**
 * Run one user turn through Claude. Appends the user message to the shared
 * conversation, loops over tool_use (executing every block, emitting a
 * tool_result for each — the non-negotiable invariant), and stops on end_turn,
 * a suspending ask_* tool, or MAX_TURNS.
 */
export async function runTurn(opts: {
  sessionId: string;
  message: string;
  emit?: TurnEmit;
  isAborted?: () => boolean;
}): Promise<TurnResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');

  const conv = getConversation(opts.sessionId);
  conv.push({ role: 'user', content: opts.message });

  const client = new Anthropic({ apiKey });
  const actions: { name: string; ok: boolean }[] = [];
  let fullText = '';
  let suspended = false;
  let stopReason = 'end_turn';

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    if (opts.isAborted?.()) break;

    const stream = client.messages.stream({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: SYSTEM_PROMPT,
      messages: conv,
      tools: TOOL_DEFS,
    });
    if (opts.emit?.text) stream.on('text', (d) => { if (!opts.isAborted?.()) opts.emit!.text!(d); });

    const final = await stream.finalMessage();
    conv.push({ role: 'assistant', content: final.content });
    for (const b of final.content) if (b.type === 'text') fullText += b.text;
    stopReason = final.stop_reason ?? 'end_turn';

    if (final.stop_reason !== 'tool_use') break;

    const toolBlocks = final.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    for (const b of toolBlocks) opts.emit?.toolStart?.(b.name, b.input);

    const results: Anthropic.ToolResultBlockParam[] = await Promise.all(
      toolBlocks.map(async (b) => {
        if (opts.isAborted?.()) {
          return { type: 'tool_result' as const, tool_use_id: b.id, content: 'aborted', is_error: true };
        }
        const out = await executeTool(b.name, b.input, { sessionId: opts.sessionId });
        if (out.suspend) suspended = true;
        actions.push({ name: b.name, ok: !out.error });
        opts.emit?.toolEnd?.(b.name, !!out.error, out.preview ?? null);
        return { type: 'tool_result' as const, tool_use_id: b.id, content: out.content, is_error: !!out.error };
      }),
    );
    conv.push({ role: 'user', content: results });

    if (suspended) { stopReason = 'awaiting_user'; break; }
  }

  return { text: fullText.trim(), actions, suspended, stopReason };
}
