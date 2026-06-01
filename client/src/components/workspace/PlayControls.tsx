import { Play, Pause, Volume2, VolumeX, Maximize2 } from "lucide-react";
import { useStore } from "@/lib/store";
import { usePlayback } from "@/lib/playback";
import { cn } from "@/lib/utils";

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
        aria-label={isPlaying ? "Previewing" : "Preview"}
        className="flex h-12 items-center rounded-2xl bg-ink px-5 text-white transition-colors hover:bg-ink/90"
      >
        <span className={cn("flex items-center gap-2", isPlaying && "animate-pulse")}>
          {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
          <span className="text-[14px] font-medium">{isPlaying ? "Previewing" : "Preview"}</span>
        </span>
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
