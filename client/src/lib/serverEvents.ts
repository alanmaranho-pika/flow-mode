/**
 * Reducer: server SSE events (the /events bus) → Zustand store actions.
 *
 * The server runs the agent loop and broadcasts state mutations here; this is
 * the single place mapping each onto an existing store action. Unknown kinds
 * are ignored and events may arrive out of order — handlers stay tolerant.
 */

import { useStore } from "@/lib/store";
import { usePlayback } from "@/lib/playback";
import type {
  AudioDirection,
  CastMember,
  GenUiBlock,
  Reference,
  Scene,
  Vibe,
} from "@/lib/agent/types";

export type FocusTarget =
  | { kind: "scene"; sceneId: string }
  | { kind: "audio" }
  | { kind: "subject"; castId?: string };

// Mirrors server/src/events.ts.
export type AgentAction =
  | { kind: "set_brief"; title: string; description: string }
  | { kind: "set_status"; status: string }
  | { kind: "focus"; target: FocusTarget }
  | { kind: "control"; action: "play" | "pause" | "restart" | "mute" | "unmute" | "fullscreen" | "tab_scenes" | "tab_animation" | "goto_scene"; arg?: string }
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

function applyAgentAction(action: AgentAction): void {
  const s = useStore.getState();
  switch (action.kind) {
    case "set_brief":
      s.setBrief(action.title, action.description);
      break;
    case "set_aspect":
      s.setAspect(action.aspect);
      break;
    case "set_scenes":
      s.setScenes(action.scenes as Scene[]);
      break;
    case "update_scene":
      s.updateScene(action.sceneId, action.patch as Partial<Scene>);
      break;
    case "add_block":
      s.addBlock(action.block as GenUiBlock);
      break;
    case "set_status":
      s.setStatus(action.status as Parameters<typeof s.setStatus>[0]);
      break;
    case "focus": {
      // Seek the timeline/stage to the edited scene so the user sees the change.
      if (action.target.kind === "scene") {
        const i = s.project.scenes.findIndex((sc) => sc.id === action.target.sceneId);
        if (i >= 0) usePlayback.getState().seek(i, { pause: true });
      }
      s.setFocus(action.target);
      break;
    }
    case "control": {
      // Voice navigation/playback — drive the existing client actions directly.
      const pb = usePlayback.getState();
      switch (action.action) {
        case "play": pb.play(); break;
        case "pause": pb.pause(); break;
        case "restart": pb.seek(0); pb.play(); break;
        case "mute": pb.setMuted(true); break;
        case "unmute": pb.setMuted(false); break;
        case "tab_scenes": s.setActiveTab("scenes"); break;
        case "tab_animation": s.setActiveTab("animation"); break;
        case "goto_scene": {
          const i = s.project.scenes.findIndex((sc) => sc.id === action.arg);
          if (i >= 0) pb.seek(i, { pause: true });
          break;
        }
        case "fullscreen": s.requestFullscreen(); break;
      }
      break;
    }
    case "set_vibe":
      s.setVibe(action.vibe as Vibe);
      break;
    case "patch_vibe_option": {
      const vibe = s.project.vibe;
      if (!vibe) break;
      s.setVibe({
        ...vibe,
        options: vibe.options.map((o) => (o.id === action.optionId ? { ...o, imageUrl: action.imageUrl } : o)),
      });
      break;
    }
    case "set_cast":
      s.setCast(action.cast as CastMember[]);
      break;
    case "update_cast":
      s.updateCastMember(action.castId, action.patch as Partial<CastMember>);
      break;
    case "set_audio":
      s.setAudio(action.audio as AudioDirection);
      break;
    case "add_reference":
      s.addReference(action.reference as Reference);
      break;
    case "patch_block_option": {
      const blocks = s.blocks.map((b) => {
        if (b.id !== action.blockId || b.kind !== "ask_visual_probe") return b;
        return { ...b, options: b.options.map((o) => (o.id === action.optionId ? { ...o, imageUrl: action.imageUrl } : o)) };
      });
      useStore.setState({ blocks });
      break;
    }
    case "activity":
      s.logActivity(action.message, (action.level as Parameters<typeof s.logActivity>[1]) ?? "tool");
      break;
  }
}

export function applyServerEvent(ev: ServerEvent): void {
  if (import.meta.env?.DEV) console.info("[sse]", ev);
  const s = useStore.getState();
  switch (ev.type) {
    case "agent-action":
      applyAgentAction(ev.action);
      break;
    case "gen-bound": {
      // Phase 3: a generation result bound to a scene/cast slot.
      const { bind, status, url } = ev;
      const imageStatus = status === "ready" ? ("ready" as const) : status === "error" ? ("error" as const) : ("pending" as const);
      // On pending (re-render), keep the existing image so the stage doesn't flash to a placeholder.
      if (bind.kind === "scene-image") s.updateScene(bind.sceneId, url ? { imageUrl: url, imageStatus } : { imageStatus });
      else if (bind.kind === "scene-video") s.updateScene(bind.sceneId, url ? { videoUrl: url, videoStatus: imageStatus } : { videoStatus: imageStatus });
      else if (bind.kind === "portrait") s.updateCastMember(bind.castId, { portraitUrl: url, portraitStatus: imageStatus });
      break;
    }
    case "hello":
    case "pika-live-gen":
    case "pika-auth-changed":
      break;
  }
}
