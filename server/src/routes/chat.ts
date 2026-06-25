import type { FastifyInstance, FastifyReply } from 'fastify';
import { runTurn, clearConversation } from '../agent/loop.js';
import { resetSession } from '../agent/session.js';

/**
 * POST /chat/turn — one interview turn, streamed as SSE. The Claude
 * tool-calling loop lives in agent/loop.ts (shared with the voice delegate);
 * here we just wire its emits to the SSE channel.
 */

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

    if (!process.env.ANTHROPIC_API_KEY) {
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

    let aborted = false;
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) aborted = true;
    });

    try {
      const result = await runTurn({
        sessionId,
        message,
        isAborted: () => aborted,
        emit: {
          text: (delta) => sse(reply, { type: 'text_delta', text: delta }),
          toolStart: (name, input) => sse(reply, { type: 'tool_start', name, input }),
          toolEnd: (name, error, preview) => sse(reply, { type: 'tool_end', name, error, preview }),
        },
      });
      sse(reply, { type: 'done', stop_reason: result.stopReason });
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
    clearConversation(sessionId);
    resetSession(sessionId);
    return { ok: true };
  });
}
