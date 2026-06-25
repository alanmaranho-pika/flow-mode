import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ensureAssetDir, emptyAssetDir } from '../state.js';
import { events, type GenBind } from '../events.js';
import { uploadAsset, generateVideo } from './pika-mcp.js';
import { isAuthenticated } from './pika-auth.js';
import type { SessionState } from '../agent/session.js';

function bound(sceneId: string, status: 'pending' | 'ready' | 'error', url?: string, errorMessage?: string): void {
  const bind: GenBind = { kind: 'scene-video', sceneId };
  events.broadcast({ type: 'gen-bound', bind, status, url, errorMessage });
}

const IMG_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** Locate the most-recent still on disk for a scene (filenames are `${id}-${ts}.${ext}`). */
function latestStill(sceneId: string): { buf: Buffer; filename: string; mime: string } | null {
  const dir = ensureAssetDir('stills');
  let best: { file: string; mtime: number } | null = null;
  for (const file of readdirSync(dir)) {
    if (!file.startsWith(`${sceneId}-`)) continue;
    const mtime = statSync(path.join(dir, file)).mtimeMs;
    if (!best || mtime > best.mtime) best = { file, mtime };
  }
  if (!best) return null;
  const ext = best.file.split('.').pop()?.toLowerCase() ?? 'png';
  return { buf: readFileSync(path.join(dir, best.file)), filename: best.file, mime: IMG_MIME[ext] ?? 'image/png' };
}

async function downloadVideo(url: string): Promise<{ buf: Buffer; ext: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const m = url.split('?')[0].match(/\.(mp4|mov|webm)$/i);
  return { buf, ext: m ? m[1].toLowerCase() : 'mp4' };
}

/**
 * Animate one scene's still into a video clip and bind it to the scene
 * (fire-and-forget). Uploads the still to Pika first (localhost is unreachable),
 * then runs seedance image_to_video, downloads the clip, and broadcasts ready.
 */
export async function fireSceneVideo(
  sceneId: string,
  prompt: string,
  aspect: '16:9' | '9:16',
  durationSec?: number,
): Promise<void> {
  bound(sceneId, 'pending');
  try {
    const still = latestStill(sceneId);
    if (!still) { bound(sceneId, 'error', undefined, 'no still to animate'); return; }

    const refUrl = await uploadAsset(still.buf, still.filename, still.mime);
    if (!refUrl) { bound(sceneId, 'error', undefined, 'reference upload failed'); return; }

    const url = await generateVideo({ prompt, imageUrl: refUrl, aspect, durationSec });
    if (!url) { bound(sceneId, 'error', undefined, 'no video url returned'); return; }

    const { buf, ext } = await downloadVideo(url);
    const dir = ensureAssetDir('videos');
    const name = `${sceneId}-${Date.now().toString(36)}.${ext}`;
    writeFileSync(path.join(dir, name), buf);
    bound(sceneId, 'ready', `/assets/videos/${name}`);
  } catch (e) {
    console.error(`scene video ${sceneId} failed`, e);
    bound(sceneId, 'error', undefined, e instanceof Error ? e.message : String(e));
  }
}

/** Motion prompt for a scene: the agent's explicit hint, else the still prompt + a light cue. */
function motionPrompt(base: string | undefined, hint?: string): string {
  if (hint && hint.trim()) return hint.trim();
  const b = (base ?? '').trim();
  return b ? `${b}. Subtle, natural cinematic motion.` : 'Subtle, natural cinematic motion.';
}

/** Animate a single scene from session state (used by the tool + route). */
export function fireSceneVideoFromSession(session: SessionState, sceneId: string, hint?: string): void {
  if (!isAuthenticated()) { bound(sceneId, 'error', undefined, 'pika not connected'); return; }
  const sc = session.scenes.get(sceneId);
  void fireSceneVideo(sceneId, motionPrompt(sc?.imagePrompt, hint), session.aspect, sc?.duration);
}

/** Animate every scene in the cut. Clears stale clips first so a fresh batch supersedes. */
export function fireAllSceneVideos(session: SessionState): void {
  if (!isAuthenticated()) {
    console.info('[gen] Pika not connected — skipping video upgrade');
    return;
  }
  emptyAssetDir('videos');
  for (const [sceneId, sc] of session.scenes) {
    void fireSceneVideo(sceneId, motionPrompt(sc.imagePrompt), session.aspect, sc.duration);
  }
}
