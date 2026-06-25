import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { ensureAssetDir } from '../state.js';
import { events } from '../events.js';

// ElevenLabs music (direct — no Pika MCP). Instrumental bed for the animatic.
const OUTPUT_FORMAT = 'mp3_44100_128';

function broadcastAudio(note: string, patch: Record<string, unknown>): void {
  events.broadcast({
    type: 'agent-action',
    action: { kind: 'set_audio', audio: { kind: 'ai_music', label: 'Music', note, ...patch } },
  });
}

/**
 * Fire-and-forget music-bed generation. Broadcasts set_audio(pending) is done
 * by the caller; this resolves the track and broadcasts ready/error. Length is
 * derived from the total video duration (clamped to ElevenLabs' 10s–5min).
 */
export async function generateMusicBed(prompt: string, totalDurationSec: number): Promise<void> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) {
    broadcastAudio(prompt, { trackStatus: 'error' });
    return;
  }
  const ms = Math.min(300_000, Math.max(10_000, Math.round((totalDurationSec || 15) * 1000)));
  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/music?output_format=${OUTPUT_FORMAT}`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt, music_length_ms: ms, force_instrumental: true, model_id: 'music_v1' }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      console.error('music gen failed', res.status, txt.slice(0, 200));
      broadcastAudio(prompt, { trackStatus: 'error' });
      return;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const dir = ensureAssetDir('music');
    const name = `mu_${Date.now().toString(36)}.mp3`;
    writeFileSync(path.join(dir, name), buf);
    broadcastAudio(prompt, { trackUrl: `/assets/music/${name}`, trackStatus: 'ready', trackSource: 'generated' });
  } catch (e) {
    console.error('music gen error', e);
    broadcastAudio(prompt, { trackStatus: 'error' });
  }
}
