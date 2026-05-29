/**
 * Reducer: server SSE events → Zustand store actions.
 *
 * The server runs the agent loop and broadcasts state mutations over /events.
 * This is the single place that maps each event onto an existing store action
 * (setBrief, addBlock, setScenes, updateScene, updateCastMember, …). Unknown
 * event kinds are ignored, and events may arrive out of order — keep handlers
 * tolerant.
 *
 * Phase 1: the type contract + a logging stub. Phase 2 wires each case to the
 * store once the server-side tools emit these events.
 */

// Mirrors server/src/events.ts. Kept loose on payloads the client will refine.
export type AgentAction =
  | { kind: "set_brief"; title: string; description: string }
  | { kind: "set_status"; status: string }
  | { kind: "activity"; message: string; level?: string }
  | { kind: "add_block"; block: unknown }
  | { kind: "patch_block_option"; blockId: string; optionId: string; imageUrl: string }
  | { kind: "set_vibe"; vibe: unknown }
  | { kind: "patch_vibe_option"; optionId: string; imageUrl: string }
  | { kind: "set_aspect"; aspect: "16:9" | "9:16" }
  | { kind: "add_reference"; reference: unknown }
  | { kind: "set_cast"; cast: unknown }
  | { kind: "update_cast"; castId: string; patch: unknown }
  | { kind: "set_audio"; audio: unknown }
  | { kind: "set_scenes"; scenes: unknown }
  | { kind: "update_scene"; sceneId: string; patch: unknown };

export interface LiveGen {
  id: string;
  tool: string;
  model?: string;
  prompt?: string;
  status: "running" | "done" | "error";
  startedAt: number;
  endedAt?: number;
  resultPreview?: string;
  errorMessage?: string;
}

export type GenBind =
  | { kind: "scene-image"; sceneId: string }
  | { kind: "scene-video"; sceneId: string }
  | { kind: "portrait"; castId: string }
  | { kind: "probe"; blockId: string; optionId: string }
  | { kind: "vibe"; optionId: string };

export type ServerEvent =
  | { type: "hello" }
  | { type: "agent-action"; action: AgentAction }
  | { type: "pika-live-gen"; gen: LiveGen }
  | { type: "gen-bound"; bind: GenBind; status: "pending" | "ready" | "error"; url?: string; errorMessage?: string }
  | { type: "pika-auth-changed"; authenticated: boolean };

export function applyServerEvent(ev: ServerEvent): void {
  // Phase 1 stub: observe the stream end-to-end. Phase 2 dispatches to the store.
  if (import.meta.env?.DEV) console.info("[sse]", ev);
}
