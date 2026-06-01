import { Play, Pause, Volume2, VolumeX, Maximize2 } from "lucide-react";
import { useStore } from "@/lib/store";
import { usePlayback } from "@/lib/playback";

function fmt(s: number): string {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

/** Below-stage transport for the animatic: volume · elapsed · ▶️ · total · fullscreen.
 *  Occupies the same slot as PillLoader once the cut is playable. */
export function PlayControls({ onFullscreen }: { onFullscreen: () => void }) {
  const scenes = useStore((s) => s.project.scenes);
  const isPlaying = usePlayback((p) => p.isPlaying);
  const toggle = usePlayback((p) => p.toggle);
  const muted = usePlayback((p) => p.muted);
  const setMuted = usePlayback((p) => p.setMuted);
  const idx = usePlayback((p) => p.idx);
  const progress = usePlayback((p) => p.progress);

  const total = scenes.reduce((a, s) => a + (s.duration || 3), 0);
  let elapsed = 0;
  for (let i = 0; i < idx && i < scenes.length; i++) elapsed += scenes[i].duration || 3;
  elapsed += progress * (scenes[idx]?.duration || 3);

  return (
    <div className="flex items-center gap-4">
      <button
        onClick={() => setMuted(!muted)}
        aria-label={muted ? "Unmute" : "Mute"}
        className="text-ink-tertiary transition-colors hover:text-ink"
      >
        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </button>
      <span className="font-mono text-[12px] tabular-nums text-ink-tertiary">{fmt(elapsed)}</span>
      <button
        onClick={toggle}
        aria-label={isPlaying ? "Pause" : "Play"}
        className="flex h-12 w-12 items-center justify-center rounded-2xl bg-ink text-white shadow-[0_8px_24px_rgba(13,13,13,0.18)] transition-colors hover:bg-ink/90"
      >
        {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
      </button>
      <span className="font-mono text-[12px] tabular-nums text-ink-tertiary">{fmt(total)}</span>
      <button
        onClick={onFullscreen}
        aria-label="Fullscreen"
        className="text-ink-tertiary transition-colors hover:text-ink"
      >
        <Maximize2 className="h-4 w-4" />
      </button>
    </div>
  );
}
