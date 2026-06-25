import { useEffect, useRef } from "react";
import { useStore } from "@/lib/store";
import { usePlayback } from "@/lib/playback";
import type { Scene } from "@/lib/agent/types";

/**
 * Plays one scene's animated clip inside the stage, driven by the shared
 * transport. The rAF loop in playback.ts stays the master clock (it advances
 * scenes by `duration`); this element just follows play/pause and adopts the
 * clip's real length on load so the timeline/playhead stay in sync. The clip is
 * muted — the project's music bed is the only audio.
 */
export function VideoStage({ scene }: { scene: Scene }) {
  const ref = useRef<HTMLVideoElement>(null);
  const isPlaying = usePlayback((p) => p.isPlaying);
  const updateScene = useStore((s) => s.updateScene);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (isPlaying) void v.play().catch(() => {});
    else v.pause();
  }, [isPlaying]);

  return (
    <video
      ref={ref}
      key={scene.videoUrl}
      src={scene.videoUrl}
      muted
      playsInline
      autoPlay={isPlaying}
      onLoadedMetadata={(e) => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d) && d > 0.3 && Math.abs(d - (scene.duration || 3)) > 0.25) {
          updateScene(scene.id, { duration: Math.round(d * 10) / 10 });
        }
      }}
      className="h-full w-full object-cover"
    />
  );
}
