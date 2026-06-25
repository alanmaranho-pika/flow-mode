import type { FastifyInstance } from 'fastify';
import { startFlow, completeFlow, disconnect, statusSnapshot } from '../gen/pika-auth.js';
import { disconnect as disconnectMCP, listPikaTools } from '../gen/pika-mcp.js';
import { events } from '../events.js';

/**
 * Pika MCP OAuth routes (ported from Pika-Editor, trimmed):
 *   GET  /oauth/pika/status     → { authenticated, expiresInSec? }
 *   POST /oauth/pika/start      → { authorizeUrl }   (open in a browser)
 *   GET  /oauth/pika/callback   → HTML page (OAuth redirect lands here)
 *   POST /oauth/pika/disconnect → { ok }
 */
export async function oauthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/oauth/pika/status', async () => statusSnapshot());

  app.post('/oauth/pika/start', async (_req, reply) => {
    try {
      return await startFlow();
    } catch (err) {
      reply.code(500);
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string; error_description?: string } }>(
    '/oauth/pika/callback',
    async (req, reply) => {
      const { code, state, error, error_description } = req.query;
      reply.type('text/html');
      if (error) return renderHtml(`Pika connection failed: ${error_description ?? error}`, false);
      if (!code || !state) return renderHtml('Missing code or state parameter.', false);
      const result = await completeFlow(code, state);
      if (!result.ok) return renderHtml(result.error, false);
      // Warm the MCP connection + tool list so the first generation doesn't pay it.
      listPikaTools().catch(() => { /* lazy */ });
      events.broadcast({ type: 'pika-auth-changed', authenticated: true });
      return renderHtml('Pika connected. You can close this tab.', true);
    },
  );

  app.post('/oauth/pika/disconnect', async () => {
    disconnect();
    disconnectMCP();
    events.broadcast({ type: 'pika-auth-changed', authenticated: false });
    return { ok: true };
  });
}

function renderHtml(message: string, success: boolean): string {
  const accent = success ? '#806eca' : '#ff4c62';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Pika · ${success ? 'connected' : 'error'}</title>
<style>
  html,body { margin:0; height:100%; display:grid; place-items:center; background:#fcfaf7; color:#0d0d0d; font-family:system-ui,-apple-system,sans-serif; }
  .card { background:#fff; padding:28px 36px; border-radius:18px; box-shadow:0 12px 40px -10px #0d0d0d22; text-align:center; max-width:420px; }
  h1 { margin:0 0 8px; font-size:14px; letter-spacing:0.08em; text-transform:uppercase; color:${accent}; }
  p { margin:0 0 14px; font-size:15px; line-height:1.5; }
  button { background:#0d0d0d; color:#fff; border:none; padding:9px 18px; border-radius:999px; font-size:11px; letter-spacing:0.05em; text-transform:uppercase; cursor:pointer; }
</style></head><body><div class="card">
<h1>Pika · ${success ? 'connected' : 'failed'}</h1>
<p>${escapeHtml(message)}</p>
<button onclick="window.close()">Close</button>
</div><script>setTimeout(() => { try { window.close(); } catch {} }, ${success ? 2000 : 8000});</script>
</body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
