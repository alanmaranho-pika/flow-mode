import type { FastifyInstance } from 'fastify';
import { events } from '../events.js';
import { getSession } from '../agent/session.js';
import { fireSceneVideoFromSession, fireAllSceneVideos } from '../gen/videos.js';

/**
 * Route-driven generation that the UI triggers directly (without faking a chat
 * turn). Today: video upgrades.
 *   POST /generate/video { sessionId, sceneId? }
 *     sceneId present → animate that one scene; absent → animate the whole cut.
 * Mirrors the agent tools (upgrade_scene_to_video / upgrade_all_to_video) so the
 * button and the voice/typed agent share one backend.
 */
export async function generateRoutes(app: FastifyInstance): Promise<void> {
  app.post('/generate/video', async (req) => {
    const { sessionId = 'default', sceneId } = (req.body ?? {}) as { sessionId?: string; sceneId?: string };
    const session = getSession(sessionId);

    events.broadcast({ type: 'agent-action', action: { kind: 'control', action: 'tab_animation' } });
    if (sceneId) {
      events.broadcast({ type: 'agent-action', action: { kind: 'update_scene', sceneId, patch: { videoStatus: 'pending' } } });
      fireSceneVideoFromSession(session, sceneId);
      return { ok: true, sceneId };
    }
    for (const id of session.scenes.keys()) {
      events.broadcast({ type: 'agent-action', action: { kind: 'update_scene', sceneId: id, patch: { videoStatus: 'pending' } } });
    }
    fireAllSceneVideos(session);
    return { ok: true, scenes: session.scenes.size };
  });
}
