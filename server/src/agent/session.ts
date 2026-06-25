/**
 * Tiny per-session project cache. The client owns the canonical Project
 * (state option B), but the server needs a few fields to regenerate media on
 * edit tools — the aspect ratio and each scene's image prompt. Keyed by the
 * chat sessionId. (A step toward server-authoritative state; kept minimal.)
 */
export interface SessionScene {
  imagePrompt?: string;
  narration?: string;
  duration?: number;
}

export interface SessionState {
  aspect: '16:9' | '9:16';
  musicPrompt?: string;
  scenes: Map<string, SessionScene>;
  /** Spoken script readout from the most recent first cut — read aloud in voice mode. */
  lastCutScript?: string;
}

const sessions = new Map<string, SessionState>();

export function getSession(id: string): SessionState {
  let s = sessions.get(id);
  if (!s) {
    s = { aspect: '16:9', scenes: new Map() };
    sessions.set(id, s);
  }
  return s;
}

export function resetSession(id: string): void {
  sessions.delete(id);
}

export function totalDuration(s: SessionState): number {
  let t = 0;
  for (const sc of s.scenes.values()) t += sc.duration ?? 3;
  return t || 15;
}
