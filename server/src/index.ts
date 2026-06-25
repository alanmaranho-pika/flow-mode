import Fastify from 'fastify';
import cors from '@fastify/cors';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Tiny dotenv shim — loads the workspace-root .env (../../.env from server/src)
// so ANTHROPIC_API_KEY / ELEVENLABS_API_KEY are available without a dep.
(function loadEnv(): void {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const envPath = path.resolve(here, '../../.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const key = m[1];
    const val = m[2].replace(/^["']|["']$/g, '');
    if (val) process.env[key] = val;
  }
})();

import { eventsRoutes } from './routes/events.js';
import { chatRoutes } from './routes/chat.js';
import { assetsRoutes } from './routes/assets.js';
import { oauthRoutes } from './routes/oauth.js';
import { voiceRoutes } from './routes/voice.js';
import { generateRoutes } from './routes/generate.js';

const PORT = parseInt(process.env.FLOW_SERVER_PORT ?? '3090', 10);

async function main(): Promise<void> {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    bodyLimit: 50 * 1024 * 1024,
  });

  await app.register(cors, { origin: true });

  await app.register(eventsRoutes);
  await app.register(chatRoutes);
  await app.register(assetsRoutes);
  await app.register(oauthRoutes);
  await app.register(voiceRoutes);
  await app.register(generateRoutes);

  await app.listen({ host: '127.0.0.1', port: PORT });
  app.log.info(`flow-studio server listening at http://127.0.0.1:${PORT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
