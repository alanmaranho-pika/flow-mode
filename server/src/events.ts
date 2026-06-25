import type { FastifyReply } from 'fastify';

/**
 * Server → client SSE event bus. Ported from Pika-Editor (server/src/events.ts),
 * retyped for flow-studio's vocabulary. The agent + generation code broadcast
 * these; the client's applyServerEvent reducer maps each onto a store action.
 * New event kinds should be additive — the client ignores unknown ones.
 */

/** In-flight Pika generation, surfaced as a live "what's cooking" strip. */
export interface LiveGen {
  id: string;
  tool: string;
  model?: string;
  prompt?: string;
  status: 'running' | 'done' | 'error';
  startedAt: number;
  endedAt?: number;
  resultPreview?: string;
  errorMessage?: string;
}

/** What a generation result binds to in the project doc. Set by the route. */
export type GenBind =
  | { kind: 'scene-image'; sceneId: string }
  | { kind: 'scene-video'; sceneId: string }
  | { kind: 'portrait'; castId: string }
  | { kind: 'probe'; blockId: string; optionId: string }
  | { kind: 'vibe'; optionId: string };

/**
 * Store-mutation commands the agent emits to drive client UI/state. Payloads
 * for complex client shapes (vibe/scene/block/cast) are passed through as
 * JSON (`unknown`) so the server need not import client types.
 */
/** Which element the user's latest edit is acting on — drives UI focus
 *  (seek/highlight) so the user sees what's changing. */
export type FocusTarget =
  | { kind: 'scene'; sceneId: string }
  | { kind: 'audio' }
  | { kind: 'subject'; castId?: string };

/** Direct UI control (voice navigation): play/pause/tab/seek/mute/fullscreen. */
export type ControlAction =
  | 'play' | 'pause' | 'restart' | 'mute' | 'unmute' | 'fullscreen' | 'tab_scenes' | 'tab_animation' | 'goto_scene';

export type AgentAction =
  | { kind: 'set_brief'; title: string; description: string }
  | { kind: 'set_status'; status: string }
  | { kind: 'focus'; target: FocusTarget }
  | { kind: 'control'; action: ControlAction; arg?: string }
  | { kind: 'activity'; message: string; level?: string }
  | { kind: 'add_block'; block: unknown }
  | { kind: 'patch_block_option'; blockId: string; optionId: string; imageUrl: string }
  | { kind: 'set_vibe'; vibe: unknown }
  | { kind: 'patch_vibe_option'; optionId: string; imageUrl: string }
  | { kind: 'set_aspect'; aspect: '16:9' | '9:16' }
  | { kind: 'add_reference'; reference: unknown }
  | { kind: 'set_cast'; cast: unknown }
  | { kind: 'update_cast'; castId: string; patch: unknown }
  | { kind: 'set_audio'; audio: unknown }
  | { kind: 'set_scenes'; scenes: unknown }
  | { kind: 'update_scene'; sceneId: string; patch: unknown };

export type Event =
  | { type: 'hello' }
  | { type: 'agent-action'; action: AgentAction }
  | { type: 'pika-live-gen'; gen: LiveGen }
  | { type: 'gen-bound'; bind: GenBind; status: 'pending' | 'ready' | 'error'; url?: string; errorMessage?: string }
  | { type: 'pika-auth-changed'; authenticated: boolean };

class EventBus {
  private clients = new Set<FastifyReply>();

  attach(reply: FastifyReply): void {
    this.clients.add(reply);
    reply.raw.on('close', () => this.clients.delete(reply));
  }

  broadcast(ev: Event): void {
    const payload = `data: ${JSON.stringify(ev)}\n\n`;
    for (const client of this.clients) {
      try {
        client.raw.write(payload);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  count(): number {
    return this.clients.size;
  }
}

export const events = new EventBus();
