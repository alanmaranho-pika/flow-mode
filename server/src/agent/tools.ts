import type Anthropic from '@anthropic-ai/sdk';
import { events } from '../events.js';
import { generateMusicBed } from '../gen/music.js';
import { generateFirstCutImages, fireSceneImage } from '../gen/images.js';
import { fireSceneVideoFromSession, fireAllSceneVideos } from '../gen/videos.js';
import { getSession, totalDuration, type SessionState } from './session.js';

/**
 * Server-side agent tools (Anthropic input_schema shape). executeTool runs the
 * tool, broadcasts store-mutation events on the /events bus, and (for media)
 * fires generation. A small per-session cache (session.ts) holds the aspect +
 * scene prompts so edit tools can regenerate without the client round-tripping
 * project state.
 */

const SCENE_ITEM = {
  type: 'object' as const,
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    imagePrompt: { type: 'string', description: 'Vivid one-sentence visual prompt (subject, setting, lighting, mood, framing).' },
    duration: { type: 'number', description: 'Seconds, usually 2-6.' },
    kenBurns: { type: 'string', enum: ['in', 'out', 'left', 'right', 'none'] },
    narration: { type: 'string', description: 'OPTIONAL voiceover line — include only if narration serves this video.' },
  },
  required: ['title', 'description', 'imagePrompt', 'duration'],
};

export const TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: 'set_brief',
    description: 'Record the project title and a one-sentence logline. Call this first, then generate_first_cut in the same turn.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short project title, 2-5 words.' },
        logline: { type: 'string', description: 'One vivid sentence describing the video.' },
      },
      required: ['title', 'logline'],
    },
  },
  {
    name: 'generate_first_cut',
    description:
      'Produce the first cut in one move: title, logline, aspect, music plan, and 3-5 scenes with a script. Call this immediately after the user says what the video is about — do NOT interview first. Make confident best guesses for everything.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        logline: { type: 'string' },
        aspect: { type: 'string', enum: ['16:9', '9:16'], description: 'Default 16:9; 9:16 only if clearly vertical/social.' },
        audioPlan: {
          type: 'object',
          description: 'Audio for the first cut. Include music BY DEFAULT.',
          properties: {
            music: { type: 'boolean', description: 'Include a music bed? Default TRUE. Only false if the video clearly should not have music (pure dialogue/voiceover, ASMR, or the user said no music).' },
            musicPrompt: { type: 'string', description: 'Genre / tempo / mood, e.g. "warm acoustic indie folk, gentle, ~80bpm". Required when music is true.' },
          },
          required: ['music'],
        },
        scenes: { type: 'array', minItems: 3, maxItems: 5, items: SCENE_ITEM },
      },
      required: ['title', 'logline', 'aspect', 'audioPlan', 'scenes'],
    },
  },
  {
    name: 'patch_scene',
    description:
      "Refine a single scene in place. Pass only the fields that change. Changing imagePrompt re-renders that scene's still; other fields just update text/timing. Use this for 'make scene 2 darker', 'slow down the opening', 'change the narration on scene 3'.",
    input_schema: {
      type: 'object',
      properties: {
        sceneId: { type: 'string', description: 'The scene id, e.g. "S2".' },
        title: { type: 'string' },
        description: { type: 'string' },
        imagePrompt: { type: 'string', description: 'New full visual prompt — triggers a re-render of this scene.' },
        duration: { type: 'number' },
        kenBurns: { type: 'string', enum: ['in', 'out', 'left', 'right', 'none'] },
        narration: { type: 'string' },
      },
      required: ['sceneId'],
    },
  },
  {
    name: 'regenerate_scene_image',
    description: "Re-render a scene's still from its current prompt (e.g. 'try scene 1 again', 'give me another take'). Optionally pass a tweaked imagePrompt.",
    input_schema: {
      type: 'object',
      properties: {
        sceneId: { type: 'string' },
        imagePrompt: { type: 'string', description: 'Optional new prompt; if omitted, reuses the scene\'s current prompt.' },
      },
      required: ['sceneId'],
    },
  },
  {
    name: 'set_scene_count',
    description: "Replace the whole scene list — for 'cut it to 4 scenes', 'add a beat', reordering, or a structural rethink. Provide the COMPLETE new scene list (3-5). All stills re-render.",
    input_schema: {
      type: 'object',
      properties: { scenes: { type: 'array', minItems: 3, maxItems: 5, items: SCENE_ITEM } },
      required: ['scenes'],
    },
  },
  {
    name: 'set_audio_plan',
    description: "Change the music. 'add upbeat music' / 'make it cinematic' → music:true with a new musicPrompt (re-generates the bed). 'no music' / 'drop the track' → music:false (removes it).",
    input_schema: {
      type: 'object',
      properties: {
        music: { type: 'boolean' },
        musicPrompt: { type: 'string', description: 'Genre/tempo/mood; required when music is true.' },
      },
      required: ['music'],
    },
  },
  {
    name: 'upgrade_scene_to_video',
    description:
      "Animate ONE scene's still into a short AI video clip (image→video). Use on an explicit ask like 'animate scene 2', 'make the opening move'. Slower + costlier than a still — only when asked. The clip plays in the Animation tab; the still stays as the fallback.",
    input_schema: {
      type: 'object',
      properties: {
        sceneId: { type: 'string', description: "Scene id like 'S2'." },
        motionPrompt: { type: 'string', description: 'OPTIONAL motion direction (camera move, subject action). If omitted, the still prompt drives subtle natural motion.' },
      },
      required: ['sceneId'],
    },
  },
  {
    name: 'upgrade_all_to_video',
    description:
      "Animate EVERY scene of the current cut into video clips. Use for 'animate the whole thing', 'make it all move', 'turn this into a video'. Slow + costly — only on an explicit ask.",
    input_schema: { type: 'object', properties: {}, required: [] },
  },
];

/**
 * Voice-only tools exposed to the OpenAI Realtime agent (NOT to Claude). The
 * realtime agent delegates creative work to Claude via `delegate_to_claude`
 * and drives navigation/playback via the direct UI-control tools (which
 * broadcast `control` agent-actions and run silently on the client).
 */
export const VOICE_TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: 'delegate_to_claude',
    description:
      "Hand a substantive/creative request to the main agent (Claude) — anything that creates or changes the video: the brief/first cut, scenes, script, images, audio. Claude runs the full toolbelt and returns a short summary you read back. Use this for 'make a video about X', 'add a scene', 'make scene 2 moodier', 'no music', etc. Do NOT use it for navigation/playback — call those tools directly.",
    input_schema: {
      type: 'object',
      properties: { brief: { type: 'string', description: 'Clear, complete description of what the user wants, including any style/intent they mentioned. Claude only reads this brief.' } },
      required: ['brief'],
    },
  },
  {
    name: 'control_playback',
    description: "Control the animatic preview. play / pause / restart (restart returns to the start and plays).",
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['play', 'pause', 'restart'] } }, required: ['action'] },
  },
  {
    name: 'set_tab',
    description: "Switch the workspace tab.",
    input_schema: { type: 'object', properties: { tab: { type: 'string', enum: ['scenes', 'animation'] } }, required: ['tab'] },
  },
  {
    name: 'goto_scene',
    description: "Jump the preview to a specific scene by id, e.g. 'S3' for scene 3.",
    input_schema: { type: 'object', properties: { sceneId: { type: 'string', description: "Scene id like 'S1', 'S2'. For 'scene 3' pass 'S3'." } }, required: ['sceneId'] },
  },
  {
    name: 'set_muted',
    description: "Mute or unmute the preview audio.",
    input_schema: { type: 'object', properties: { muted: { type: 'boolean' } }, required: ['muted'] },
  },
  {
    name: 'enter_fullscreen',
    description: "Expand the preview stage to fullscreen.",
    input_schema: { type: 'object', properties: {}, required: [] },
  },
];

export interface ToolOutcome {
  content: string;
  error?: boolean;
  preview?: string;
  suspend?: boolean;
}

export interface ToolContext {
  sessionId: string;
}

interface SceneInput {
  title: string;
  description: string;
  imagePrompt: string;
  duration: number;
  kenBurns?: 'in' | 'out' | 'left' | 'right' | 'none';
  narration?: string;
}

function buildScenes(raw: SceneInput[], session: SessionState) {
  session.scenes.clear();
  return raw.map((sc, i) => {
    const id = `S${i + 1}`;
    session.scenes.set(id, { imagePrompt: sc.imagePrompt, narration: sc.narration, duration: sc.duration });
    return {
      id,
      title: String(sc.title ?? `Scene ${i + 1}`),
      description: String(sc.description ?? ''),
      imagePrompt: String(sc.imagePrompt ?? ''),
      duration: typeof sc.duration === 'number' ? sc.duration : 3,
      kenBurns: sc.kenBurns ?? 'in',
      narration: sc.narration ? String(sc.narration) : undefined,
      castIds: [] as string[],
      imageStatus: 'idle' as const,
    };
  });
}

function emitStoryboard(scenes: ReturnType<typeof buildScenes>): void {
  events.broadcast({ type: 'agent-action', action: { kind: 'set_scenes', scenes } });
  events.broadcast({
    type: 'agent-action',
    action: { kind: 'add_block', block: { kind: 'storyboard', id: `blk_${Date.now().toString(36)}`, sceneIds: scenes.map((s) => s.id) } },
  });
  events.broadcast({ type: 'agent-action', action: { kind: 'set_status', status: 'storyboarding' } });
}

function focus(target: { kind: 'scene'; sceneId: string } | { kind: 'audio' } | { kind: 'subject'; castId?: string }): void {
  events.broadcast({ type: 'agent-action', action: { kind: 'focus', target } });
}

function kickMusic(session: SessionState, prompt: string): void {
  session.musicPrompt = prompt;
  events.broadcast({ type: 'agent-action', action: { kind: 'set_audio', audio: { kind: 'ai_music', label: 'Music', note: prompt, trackStatus: 'pending' } } });
  void generateMusicBed(prompt, totalDuration(session));
}

export async function executeTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const args = (input ?? {}) as Record<string, unknown>;
  const session = getSession(ctx.sessionId);

  switch (name) {
    case 'set_brief': {
      const title = String(args.title ?? '');
      events.broadcast({ type: 'agent-action', action: { kind: 'set_brief', title, description: String(args.logline ?? '') } });
      return { content: JSON.stringify({ ok: true }), preview: title };
    }

    case 'generate_first_cut': {
      const title = String(args.title ?? '');
      const logline = String(args.logline ?? '');
      const aspect = (args.aspect === '9:16' ? '9:16' : '16:9') as '16:9' | '9:16';
      session.aspect = aspect;
      const scenes = buildScenes(Array.isArray(args.scenes) ? (args.scenes as SceneInput[]) : [], session);

      // Spoken script readout for voice mode (prefer the VO line, fall back to the description).
      session.lastCutScript = scenes
        .map((s, i) => `Scene ${i + 1}, ${s.title}. ${(s.narration?.trim() || s.description?.trim() || '')}`.trim())
        .join(' ');

      events.broadcast({ type: 'agent-action', action: { kind: 'set_brief', title, description: logline } });
      events.broadcast({ type: 'agent-action', action: { kind: 'set_aspect', aspect } });
      emitStoryboard(scenes);
      generateFirstCutImages(scenes, aspect);

      const audioPlan = (args.audioPlan ?? {}) as { music?: boolean; musicPrompt?: string };
      const includeMusic = audioPlan.music !== false;
      if (includeMusic) kickMusic(session, audioPlan.musicPrompt?.trim() || `instrumental score matching: ${logline}`);

      return { content: JSON.stringify({ ok: true, sceneCount: scenes.length, music: includeMusic }), preview: `${title} — ${scenes.length} scenes${includeMusic ? ' + music' : ''}` };
    }

    case 'patch_scene': {
      const sceneId = String(args.sceneId ?? '');
      if (!sceneId) return { content: JSON.stringify({ error: 'sceneId required' }), error: true };
      focus({ kind: 'scene', sceneId });
      const patch: Record<string, unknown> = {};
      for (const k of ['title', 'description', 'duration', 'kenBurns', 'narration'] as const) {
        if (args[k] !== undefined) patch[k] = args[k];
      }
      const sess = session.scenes.get(sceneId) ?? {};
      if (typeof args.duration === 'number') sess.duration = args.duration;
      if (typeof args.narration === 'string') sess.narration = args.narration;

      const newPrompt = typeof args.imagePrompt === 'string' ? args.imagePrompt : undefined;
      if (newPrompt) {
        sess.imagePrompt = newPrompt;
        patch.imageStatus = 'pending';
      }
      session.scenes.set(sceneId, sess);
      if (Object.keys(patch).length) events.broadcast({ type: 'agent-action', action: { kind: 'update_scene', sceneId, patch } });
      if (newPrompt) void fireSceneImage(sceneId, newPrompt, session.aspect);
      return { content: JSON.stringify({ ok: true, rerendered: !!newPrompt }), preview: `patched ${sceneId}` };
    }

    case 'regenerate_scene_image': {
      const sceneId = String(args.sceneId ?? '');
      const sess = session.scenes.get(sceneId);
      const prompt = (typeof args.imagePrompt === 'string' && args.imagePrompt) || sess?.imagePrompt;
      if (!prompt) return { content: JSON.stringify({ error: `no prompt known for ${sceneId}` }), error: true };
      if (sess) { sess.imagePrompt = prompt; session.scenes.set(sceneId, sess); }
      focus({ kind: 'scene', sceneId });
      events.broadcast({ type: 'agent-action', action: { kind: 'update_scene', sceneId, patch: { imageStatus: 'pending' } } });
      void fireSceneImage(sceneId, prompt, session.aspect);
      return { content: JSON.stringify({ ok: true }), preview: `re-rendering ${sceneId}` };
    }

    case 'set_scene_count': {
      const scenes = buildScenes(Array.isArray(args.scenes) ? (args.scenes as SceneInput[]) : [], session);
      emitStoryboard(scenes);
      generateFirstCutImages(scenes, session.aspect);
      if (scenes[0]) focus({ kind: 'scene', sceneId: scenes[0].id });
      return { content: JSON.stringify({ ok: true, sceneCount: scenes.length }), preview: `${scenes.length} scenes` };
    }

    case 'set_audio_plan': {
      focus({ kind: 'audio' });
      const music = args.music !== false;
      if (music) {
        kickMusic(session, (typeof args.musicPrompt === 'string' && args.musicPrompt.trim()) || session.musicPrompt || 'instrumental score');
        return { content: JSON.stringify({ ok: true, music: true }), preview: 'new music' };
      }
      session.musicPrompt = undefined;
      events.broadcast({ type: 'agent-action', action: { kind: 'set_audio', audio: { kind: 'silent', label: 'No music', trackStatus: 'idle' } } });
      return { content: JSON.stringify({ ok: true, music: false }), preview: 'music off' };
    }

    case 'upgrade_scene_to_video': {
      const sceneId = String(args.sceneId ?? '');
      if (!sceneId) return { content: JSON.stringify({ error: 'sceneId required' }), error: true };
      focus({ kind: 'scene', sceneId });
      events.broadcast({ type: 'agent-action', action: { kind: 'control', action: 'tab_animation' } });
      events.broadcast({ type: 'agent-action', action: { kind: 'update_scene', sceneId, patch: { videoStatus: 'pending' } } });
      fireSceneVideoFromSession(session, sceneId, typeof args.motionPrompt === 'string' ? args.motionPrompt : undefined);
      return { content: JSON.stringify({ ok: true }), preview: `animating ${sceneId}` };
    }

    case 'upgrade_all_to_video': {
      events.broadcast({ type: 'agent-action', action: { kind: 'control', action: 'tab_animation' } });
      for (const sceneId of session.scenes.keys()) {
        events.broadcast({ type: 'agent-action', action: { kind: 'update_scene', sceneId, patch: { videoStatus: 'pending' } } });
      }
      fireAllSceneVideos(session);
      return { content: JSON.stringify({ ok: true, scenes: session.scenes.size }), preview: 'animating all scenes' };
    }

    // ---- Voice-only tools ----
    case 'delegate_to_claude': {
      const brief = String(args.brief ?? '').trim();
      if (!brief) return { content: 'brief is required', error: true };
      const { runDelegatedTurn } = await import('./delegate.js'); // lazy: avoids static cycle
      const r = await runDelegatedTurn(ctx.sessionId, brief);
      if (!r.ok) return { content: r.error ?? 'delegation failed', error: true };
      return { content: r.summary, preview: r.summary.slice(0, 60) };
    }
    case 'control_playback': {
      const action = args.action === 'pause' ? 'pause' : args.action === 'restart' ? 'restart' : 'play';
      events.broadcast({ type: 'agent-action', action: { kind: 'control', action } });
      return { content: JSON.stringify({ ok: true }) };
    }
    case 'set_tab': {
      const action = args.tab === 'animation' ? 'tab_animation' : 'tab_scenes';
      events.broadcast({ type: 'agent-action', action: { kind: 'control', action } });
      return { content: JSON.stringify({ ok: true }) };
    }
    case 'goto_scene': {
      const sceneId = String(args.sceneId ?? '');
      if (!sceneId) return { content: JSON.stringify({ error: 'sceneId required' }), error: true };
      events.broadcast({ type: 'agent-action', action: { kind: 'control', action: 'goto_scene', arg: sceneId } });
      return { content: JSON.stringify({ ok: true }) };
    }
    case 'set_muted': {
      events.broadcast({ type: 'agent-action', action: { kind: 'control', action: args.muted ? 'mute' : 'unmute' } });
      return { content: JSON.stringify({ ok: true }) };
    }
    case 'enter_fullscreen': {
      events.broadcast({ type: 'agent-action', action: { kind: 'control', action: 'fullscreen' } });
      return { content: JSON.stringify({ ok: true }) };
    }

    default:
      return { content: JSON.stringify({ error: `unknown tool ${name}` }), error: true };
  }
}
