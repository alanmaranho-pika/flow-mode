import type { FastifyInstance } from 'fastify';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { ASSETS_DIR } from '../state.js';

const CONTENT_TYPE: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
};

/** GET /assets/* — serve generated media from server/assets, with a path-traversal guard. */
export async function assetsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/assets/*', async (req, reply) => {
    const rel = (req.params as Record<string, string>)['*'] ?? '';
    const full = path.resolve(ASSETS_DIR, rel);
    if (full !== ASSETS_DIR && !full.startsWith(ASSETS_DIR + path.sep)) {
      reply.code(403);
      return { error: 'forbidden' };
    }
    if (!existsSync(full) || !statSync(full).isFile()) {
      reply.code(404);
      return { error: 'not found' };
    }
    const ext = path.extname(full).toLowerCase();
    reply.header('content-type', CONTENT_TYPE[ext] ?? 'application/octet-stream');
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    return reply.send(createReadStream(full));
  });
}
