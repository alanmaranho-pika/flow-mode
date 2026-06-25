import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { ensureAssetDir, emptyAssetDir } from '../state.js';
import { events, type GenBind } from '../events.js';
import { generateImage } from './pika-mcp.js';
import { isAuthenticated } from './pika-auth.js';

function bound(bind: GenBind, status: 'pending' | 'ready' | 'error', url?: string, errorMessage?: string): void {
  events.broadcast({ type: 'gen-bound', bind, status, url, errorMessage });
}

async function download(url: string): Promise<{ buf: Buffer; ext: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const m = url.split('?')[0].match(/\.(png|jpe?g|webp|gif)$/i);
  return { buf, ext: m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'png' };
}

/** Generate one scene still and bind it to the scene (fire-and-forget). */
export async function fireSceneImage(sceneId: string, prompt: string, aspect: '16:9' | '9:16'): Promise<void> {
  const bind: GenBind = { kind: 'scene-image', sceneId };
  bound(bind, 'pending');
  try {
    const url = await generateImage({ prompt, aspect });
    if (!url) { bound(bind, 'error', undefined, 'no image url returned'); return; }
    const { buf, ext } = await download(url);
    const dir = ensureAssetDir('stills');
    // Unique per generation so a regenerated/new-session still never collides
    // with a browser-cached (immutable) URL from a previous render.
    const name = `${sceneId}-${Date.now().toString(36)}.${ext}`;
    writeFileSync(path.join(dir, name), buf);
    bound(bind, 'ready', `/assets/stills/${name}`);
  } catch (e) {
    console.error(`scene image ${sceneId} failed`, e);
    bound(bind, 'error', undefined, e instanceof Error ? e.message : String(e));
  }
}

/**
 * Fan out scene-still generation for a first cut. No-op (with a console note)
 * when Pika isn't connected — the storyboard still renders with placeholders.
 */
export function generateFirstCutImages(
  scenes: { id: string; imagePrompt?: string }[],
  aspect: '16:9' | '9:16',
): void {
  if (!isAuthenticated()) {
    console.info('[gen] Pika not connected — skipping scene images (storyboard shows placeholders)');
    return;
  }
  // A brand-new cut supersedes any previous one — clear old stills + clips from disk.
  emptyAssetDir('stills');
  emptyAssetDir('videos');
  for (const sc of scenes) {
    if (sc.imagePrompt) void fireSceneImage(sc.id, sc.imagePrompt, aspect);
  }
}
