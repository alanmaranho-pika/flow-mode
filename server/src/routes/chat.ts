import type { FastifyInstance } from 'fastify';

/**
 * POST /chat/turn — the interview turn endpoint.
 *
 * Phase 1 STUB: echoes the user's message back over a chat-style SSE stream
 * (text_delta → done) so the client transport can be wired and verified.
 * Phase 2 replaces the body with the ported Claude tool-calling loop +
 * suspend/resume semantics (see plan).
 */
export async function chatRoutes(app: FastifyInstance): Promise<void> {
  app.post('/chat/turn', async (req, reply) => {
    const { message } = (req.body ?? {}) as { sessionId?: string; message?: string };

    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      'connection': 'keep-alive',
    });
    const sse = (obj: unknown) => reply.raw.write(`data: ${JSON.stringify(obj)}\n\n`);

    const text = `(stub) you said: ${message ?? ''}`;
    for (const word of text.split(' ')) {
      sse({ type: 'text_delta', text: word + ' ' });
    }
    sse({ type: 'done', stop_reason: 'end_turn' });
    reply.raw.end();
    return reply;
  });
}
