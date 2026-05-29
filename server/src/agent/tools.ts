import type Anthropic from '@anthropic-ai/sdk';
import { events } from '../events.js';
import { generateMusicBed } from '../gen/music.js';
import { generateFirstCutImages } from '../gen/images.js';

/**
 * Server-side agent tools (Anthropic input_schema shape). executeTool runs the
 * tool and broadcasts store-mutation events on the /events bus; the client's
 * applyServerEvent maps each onto a Zustand store action.
 *
 * Phase 2(B): the best-shot flow — set_brief + generate_first_cut produce a
 * script + storyboard in one move (no image generation yet; Phase 3 wires the
 * Pika MCP). Refinement edit-tools and optional ask_* probes come next.
 */

export const TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: 'set_brief',
    description:
      'Record the project title and a one-sentence logline. Call this first, then generate_first_cut in the same turn.',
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
      "Produce the first cut in one move: title, logline, aspect, and 3-5 scenes with a script. Call this immediately after the user says what the video is about — do NOT interview first. Make confident best guesses for everything.",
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
            music: {
              type: 'boolean',
              description: 'Include a music bed? Default TRUE. Only set false if the video clearly should not have music (e.g. pure dialogue/voiceover, ASMR, or the user said no music).',
            },
            musicPrompt: {
              type: 'string',
              description: 'Genre / tempo / mood for the music bed, e.g. "warm acoustic indie folk, gentle fingerpicked guitar, ~80bpm, intimate". Required when music is true.',
            },
          },
          required: ['music'],
        },
        scenes: {
          type: 'array',
          minItems: 3,
          maxItems: 5,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              description: { type: 'string' },
              imagePrompt: { type: 'string', description: 'Vivid one-sentence visual prompt (subject, setting, lighting, mood, framing).' },
              duration: { type: 'number', description: 'Seconds, usually 2-6.' },
              kenBurns: { type: 'string', enum: ['in', 'out', 'left', 'right', 'none'] },
              narration: { type: 'string', description: 'OPTIONAL voiceover line — include only if narration serves this video; omit otherwise.' },
            },
            required: ['title', 'description', 'imagePrompt', 'duration'],
          },
        },
      },
      required: ['title', 'logline', 'aspect', 'audioPlan', 'scenes'],
    },
  },
];

export interface ToolOutcome {
  content: string;
  error?: boolean;
  preview?: string;
  /** When true, the agent loop stops this turn and waits for the next user POST. */
  suspend?: boolean;
}

interface FirstCutScene {
  title: string;
  description: string;
  imagePrompt: string;
  duration: number;
  kenBurns?: 'in' | 'out' | 'left' | 'right' | 'none';
  narration?: string;
}

export async function executeTool(name: string, input: unknown): Promise<ToolOutcome> {
  const args = (input ?? {}) as Record<string, unknown>;

  switch (name) {
    case 'set_brief': {
      const title = String(args.title ?? '');
      const description = String(args.logline ?? '');
      events.broadcast({ type: 'agent-action', action: { kind: 'set_brief', title, description } });
      return { content: JSON.stringify({ ok: true }), preview: title };
    }

    case 'generate_first_cut': {
      const title = String(args.title ?? '');
      const logline = String(args.logline ?? '');
      const aspect = (args.aspect === '9:16' ? '9:16' : '16:9') as '16:9' | '9:16';
      const rawScenes = Array.isArray(args.scenes) ? (args.scenes as FirstCutScene[]) : [];
      const scenes = rawScenes.map((sc, i) => ({
        id: `S${i + 1}`,
        title: String(sc.title ?? `Scene ${i + 1}`),
        description: String(sc.description ?? ''),
        imagePrompt: String(sc.imagePrompt ?? ''),
        duration: typeof sc.duration === 'number' ? sc.duration : 3,
        kenBurns: sc.kenBurns ?? 'in',
        narration: sc.narration ? String(sc.narration) : undefined,
        castIds: [] as string[],
        imageStatus: 'idle' as const,
      }));

      // Fan out store mutations over the bus, reusing existing store actions.
      events.broadcast({ type: 'agent-action', action: { kind: 'set_brief', title, description: logline } });
      events.broadcast({ type: 'agent-action', action: { kind: 'set_aspect', aspect } });
      events.broadcast({ type: 'agent-action', action: { kind: 'set_scenes', scenes } });
      events.broadcast({
        type: 'agent-action',
        action: { kind: 'add_block', block: { kind: 'storyboard', id: `blk_${Date.now().toString(36)}`, sceneIds: scenes.map((s) => s.id) } },
      });
      events.broadcast({ type: 'agent-action', action: { kind: 'set_status', status: 'storyboarding' } });

      // Scene stills — fire-and-forget via Pika MCP (gpt-image-2). No-op if
      // Pika isn't connected; the storyboard renders placeholders meanwhile.
      generateFirstCutImages(scenes, aspect);

      // Music bed — part of the first cut by default. The agent opts out only
      // when it has a reason (audioPlan.music === false).
      const audioPlan = (args.audioPlan ?? {}) as { music?: boolean; musicPrompt?: string };
      const includeMusic = audioPlan.music !== false;
      let musicNote: string | undefined;
      if (includeMusic) {
        musicNote = audioPlan.musicPrompt?.trim() || `instrumental score matching: ${logline}`;
        const totalDuration = scenes.reduce((sum, s) => sum + (s.duration || 3), 0);
        // Show the track as pending immediately, then fill in when ready.
        events.broadcast({
          type: 'agent-action',
          action: { kind: 'set_audio', audio: { kind: 'ai_music', label: 'Music', note: musicNote, trackStatus: 'pending' } },
        });
        void generateMusicBed(musicNote, totalDuration);
      }

      return {
        content: JSON.stringify({ ok: true, sceneCount: scenes.length, music: includeMusic, musicPrompt: musicNote }),
        preview: `${title} — ${scenes.length} scenes${includeMusic ? ' + music' : ''}`,
      };
    }

    default:
      return { content: JSON.stringify({ error: `unknown tool ${name}` }), error: true };
  }
}
