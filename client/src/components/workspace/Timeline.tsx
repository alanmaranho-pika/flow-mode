import { Plus, Loader2, Video, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { usePlayback } from "@/lib/playback";
import { SESSION_ID } from "@/lib/agent/runner";

/** Fire a video upgrade directly (same backend as the agent tools). */
function animate(sceneId?: string): void {
  void fetch("/generate/video", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: SESSION_ID, ...(sceneId ? { sceneId } : {}) }),
  }).catch(() => {});
}

/** The timeline below the stage: ruler · scene-thumbnail strip · audio row · playhead.
 *  Thumbnails fill in left→right as each scene image resolves; the audio row shows
 *  "Generating…" while the music bed is pending. */
export function Timeline() {
  const project = useStore((s) => s.project);
  const focused = useStore((s) => s.focusedTarget);
  const idx = usePlayback((p) => p.idx);
  const progress = usePlayback((p) => p.progress);
  const seek = usePlayback((p) => p.seek);
  const scenes = project.scenes;
  const audio = project.audio;

  const totalDur = scenes.reduce((sum, s) => sum + (s.duration || 3), 0) || 1;
  let elapsed = 0;
  for (let i = 0; i < idx && i < scenes.length; i++) elapsed += scenes[i].duration || 3;
  elapsed += progress * (scenes[idx]?.duration || 3);
  const playheadPct = Math.min(100, (elapsed / totalDur) * 100);

  const audioPending = !!audio && audio.kind !== "silent" && audio.trackStatus === "pending";
  const audioReady = !!audio && audio.kind !== "silent" && audio.trackStatus === "ready";

  return (
    <div className="relative flex flex-col gap-2">
      {/* ruler */}
      <div className="relative h-3 px-1 text-[10px] text-ink-quaternary">
        {[5, 10, 15].map((s) => (
          <span key={s} className="absolute" style={{ left: `${(s / 15) * 100}%` }}>
            {s}s
          </span>
        ))}
      </div>

      {/* scene strip */}
      <div className="flex items-center gap-2">
        {scenes.map((s, i) => {
          const isFocused = focused?.kind === "scene" && focused.sceneId === s.id;
          return (
            <button
              key={s.id}
              onClick={() => seek(i, { pause: true })}
              style={{ flexGrow: s.duration || 3 }}
              className={cn(
                "group relative h-[56px] flex-1 shrink-0 overflow-hidden rounded-xl transition-all",
                isFocused ? "ring-2 ring-lilac-deep" : idx === i ? "ring-2 ring-ink" : "ring-1 ring-border",
              )}
            >
              {s.imageUrl ? (
                <img src={s.imageUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-white/60 text-[11px] text-ink-quaternary">
                  {s.imageStatus === "error" ? "—" : ""}
                </div>
              )}
              {s.imageStatus === "pending" && (
                <div className="absolute inset-0 flex items-center justify-center bg-ink/25 backdrop-blur-[1px]">
                  <Loader2 className="h-4 w-4 animate-spin text-white" />
                </div>
              )}
              {/* Video upgrade state. */}
              {s.videoStatus === "pending" ? (
                <div className="absolute inset-0 flex items-center justify-center bg-lilac-deep/30 backdrop-blur-[1px]">
                  <Loader2 className="h-4 w-4 animate-spin text-white" />
                </div>
              ) : s.videoUrl && s.videoStatus === "ready" ? (
                <span className="absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-lilac-deep text-white" title="Animated">
                  <Play className="h-2.5 w-2.5 fill-current" />
                </span>
              ) : (
                s.imageUrl &&
                s.imageStatus === "ready" && (
                  <span
                    role="button"
                    tabIndex={-1}
                    onClick={(e) => { e.stopPropagation(); animate(s.id); }}
                    title="Animate this scene"
                    className="absolute bottom-1 right-1 flex items-center gap-1 rounded-full bg-ink/70 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-lilac-deep group-hover:opacity-100"
                  >
                    <Video className="h-2.5 w-2.5" />
                    Animate
                  </span>
                )
              )}
            </button>
          );
        })}
        <button className="flex h-[56px] w-[56px] items-center justify-center rounded-xl bg-ink/5 text-ink-tertiary hover:bg-ink/10">
          <Plus className="h-4 w-4" />
        </button>
        {scenes.some((s) => s.imageStatus === "ready") && (
          <button
            onClick={() => animate()}
            title="Animate all scenes into video"
            className="flex h-[56px] shrink-0 items-center gap-1.5 rounded-xl bg-lilac-soft px-3 text-[12px] font-medium text-lilac-deep transition-colors hover:bg-lilac/40"
          >
            <Video className="h-4 w-4" />
            Animate all
          </button>
        )}
      </div>

      {/* audio row */}
      <div
        className={cn(
          "relative flex items-center gap-3 rounded-xl bg-lilac-soft px-4 py-2 transition-all",
          focused?.kind === "audio" && "ring-2 ring-lilac-deep",
        )}
      >
        <span className="text-[12px] font-medium text-lilac-deep">
          {audioPending
            ? "Generating…"
            : audioReady
              ? `${audio!.label}${audio!.trackSource ? ` · ${audio!.trackSource}` : ""}`
              : ""}
        </span>
        {(audioPending || audioReady) && (
          <div className={cn("flex h-5 flex-1 items-end gap-[2px]", audioPending && "opacity-50")}>
            {Array.from({ length: 80 }).map((_, i) => (
              <div
                key={i}
                className="w-[2px] rounded-full bg-lilac-deep/50"
                style={{ height: `${30 + Math.sin(i * 0.6) * 40 + ((i * 37) % 30)}%` }}
              />
            ))}
          </div>
        )}
      </div>

      {/* orange playhead spans strip + audio */}
      <div
        aria-hidden
        className="pointer-events-none absolute top-3 bottom-0 z-10 w-[2px] bg-[color:var(--playhead)]"
        style={{ left: `calc(${playheadPct}%)` }}
      />
    </div>
  );
}
