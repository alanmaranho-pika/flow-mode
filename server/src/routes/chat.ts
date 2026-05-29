import type { FastifyInstance, FastifyReply } from 'fastify';
import Anthropic from '@anthropic-ai/sdk';
import { TOOL_DEFS, executeTool } from '../agent/tools.js';
import { SYSTEM_PROMPT } from '../agent/systemPrompt.js';
import { resetSession } from '../agent/session.js';

/**
 * POST /chat/turn — one interview turn. Ported + simplified from Pika-Editor's
 * /chat/stream loop:
 *   1. stream messages with the conversation + tools
 *   2. relay text/thinking deltas as SSE
 *   3. on stop_reason 'tool_use', run each tool, emit tool_start/tool_end,
 *      append a tool_result for EVERY tool_use block, and loop
 *   4. stop on end_turn, after MAX_TURNS, or when a tool suspends (an ask_*
 *      that needs user input) — the next POST resumes the conversation.
 *
 * Conversation state is in-memory per sessionId (disk persistence + compaction
 * are a later hardening item).
 */

const MODEL = process.env.AGENT_MODEL ?? 'claude-opus-4-8';
const MAX_TOKENS = 8000;
const MAX_TURNS = 12;

type ConvMessage = Anthropic.MessageParam;
const conversations = new Map<string, ConvMessage[]>();

function sse(reply: FastifyReply, event: Record<string, unknown>): void {
  reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
}
function sseDone(reply: FastifyReply): void {
  reply.raw.write('data: [DONE]\n\n');
  reply.raw.end();
}

export async function chatRoutes(app: FastifyInstance): Promise<void> {
  app.post('/chat/turn', async (req, reply) => {
    const { sessionId = 'default', message } = (req.body ?? {}) as { sessionId?: string; message?: string };

    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    });

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      sse(reply, { type: 'text_delta', text: 'ANTHROPIC_API_KEY is not set — add it to the workspace-root .env and restart the server.' });
      sse(reply, { type: 'done', stop_reason: 'no_key' });
      sseDone(reply);
      return reply;
    }
    if (!message || !message.trim()) {
      sse(reply, { type: 'done', stop_reason: 'empty' });
      sseDone(reply);
      return reply;
    }

    const conv = conversations.get(sessionId) ?? [];
    conversations.set(sessionId, conv);
    conv.push({ role: 'user', content: message });

    const client = new Anthropic({ apiKey });
    let aborted = false;
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) aborted = true;
    });

    try {
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        if (aborted) break;

        const stream = client.messages.stream({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          system: SYSTEM_PROMPT,
          messages: conv,
          tools: TOOL_DEFS,
        });
        stream.on('text', (delta) => {
          if (!aborted) sse(reply, { type: 'text_delta', text: delta });
        });

        const final = await stream.finalMessage();
        conv.push({ role: 'assistant', content: final.content });

        if (final.stop_reason !== 'tool_use') {
          sse(reply, { type: 'done', stop_reason: final.stop_reason ?? 'end_turn' });
          break;
        }

        // Execute every tool_use block. We MUST emit a tool_result for each
        // (even on abort) or the next request 400s on dangling tool_use ids.
        const toolBlocks = final.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
        for (const block of toolBlocks) {
          if (!aborted) sse(reply, { type: 'tool_start', name: block.name, input: block.input });
        }
        let suspended = false;
        const toolResults: Anthropic.ToolResultBlockParam[] = await Promise.all(
          toolBlocks.map(async (block) => {
            if (aborted) {
              return { type: 'tool_result' as const, tool_use_id: block.id, content: 'aborted', is_error: true };
            }
            const out = await executeTool(block.name, block.input, { sessionId });
            if (out.suspend) suspended = true;
            sse(reply, { type: 'tool_end', name: block.name, error: out.error ?? false, preview: out.preview ?? null });
            return { type: 'tool_result' as const, tool_use_id: block.id, content: out.content, is_error: !!out.error };
          }),
        );
        conv.push({ role: 'user', content: toolResults });

        if (suspended) {
          // A blocking ask_* ran — stop and wait for the user's next POST.
          sse(reply, { type: 'done', stop_reason: 'awaiting_user' });
          break;
        }
        // else: loop again so the model can react to tool results / finish.
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      app.log.error({ err: msg }, 'chat turn failed');
      sse(reply, { type: 'text_delta', text: `\n\n[server error: ${msg}]` });
      sse(reply, { type: 'done', stop_reason: 'error' });
    }

    sseDone(reply);
    return reply;
  });

  app.post('/chat/reset', async (req) => {
    const { sessionId = 'default' } = (req.body ?? {}) as { sessionId?: string };
    conversations.delete(sessionId);
    resetSession(sessionId);
    return { ok: true };
  });
}
