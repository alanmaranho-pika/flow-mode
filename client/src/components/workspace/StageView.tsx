import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore, isPlayable } from "@/lib/store";
import { usePlayback } from "@/lib/playback";
import { ShimmerReveal } from "@/components/reveal/ShimmerReveal";
import { PillLoader } from "./PillLoader";
import { PlayControls } from "./PlayControls";
import { VideoStage } from "./VideoStage";

/** The center column: the aspect-locked stage frame + the below-stage slot
 *  (PillLoader while generating, PlayControls once playable). Used from the
 *  first "generating" moment (before scenes exist) through the playable cut. */
export function StageView() {
  const project = useStore((s) => s.project);
  const tab = useStore((s) => s.activeTab);
  const idx = usePlayback((p) => p.idx);
  const isPlaying = usePlayback((p) => p.isPlaying);
  const hasBeenPlayable = usePlayback((p) => p.hasBeenPlayable);
  const scenes = project.scenes;
  const selected = scenes[idx] ?? scenes[0];
  // Latched so a single-scene refinement re-render keeps the play controls.
  const playable = isPlayable(project) || hasBeenPlayable;

  const aspectCls = project.aspect === "9:16" ? "aspect-[9/16] max-w-[340px]" : "aspect-video max-w-[820px]";
  const stageRef = useRef<HTMLDivElement>(null);
  const stageKey = selected ? `${selected.id}-${idx}-${tab}` : "stage-empty";
  const onFullscreen = () => {
    void stageRef.current?.requestFullscreen?.().catch(() => {});
  };

  // Voice "fullscreen" command bumps fullscreenNonce; honor it here.
  const fullscreenNonce = useStore((s) => s.fullscreenNonce);
  useEffect(() => {
    if (fullscreenNonce > 0) onFullscreen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreenNonce]);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6">
      <div
        ref={stageRef}
        key={stageKey}
        className={cn(
          "animatic-in w-full overflow-hidden rounded-3xl bg-white ring-1 ring-border",
          aspectCls,
        )}
      >
        <StageContent tab={tab} selected={selected} isPlaying={isPlaying} />
      </div>

      <div className="flex h-12 items-center justify-center">
        {playable ? <PlayControls onFullscreen={onFullscreen} /> : <PillLoader />}
      </div>
    </div>
  );
}

function StageContent({
  tab,
  selected,
  isPlaying,
}: {
  tab: "scenes" | "animation";
  selected: ReturnType<typeof useStore.getState>["project"]["scenes"][number] | undefined;
  isPlaying: boolean;
}) {
  // Animation tab = the animated cut. Ready clip plays; otherwise fall back to
  // the still (so the cut plays end-to-end while scenes are still rendering).
  if (tab === "animation" && selected?.videoUrl && selected.videoStatus === "ready") {
    return (
      <div className="relative h-full w-full">
        <VideoStage scene={selected} />
      </div>
    );
  }

  // Scenes tab = stills + animatic; also the Animation-tab fallback. Ken-burns
  // only while playing.
  if (selected?.imageUrl) {
    return (
      <div className="relative h-full w-full">
        <img
          src={selected.imageUrl}
          alt={selected.title}
          style={{ ["--kb-dur" as never]: `${Math.max(0.5, selected.duration || 3)}s` }}
          className={cn(
            "h-full w-full object-cover",
            isPlaying && selected.kenBurns !== "none" && `kenburns-${selected.kenBurns || "in"}`,
          )}
        />
        {/* Re-rendering this scene: keep the old frame, badge the regen. */}
        {selected.imageStatus === "pending" && (
          <div className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-ink/70 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
            <Loader2 className="h-3 w-3 animate-spin" />
            regenerating
          </div>
        )}
        {/* Animating this scene into video: badge over the still. */}
        {tab === "animation" && selected.videoStatus === "pending" && (
          <div className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-lilac-deep/80 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
            <Loader2 className="h-3 w-3 animate-spin" />
            animating
          </div>
        )}
      </div>
    );
  }

  // Generating / building: gradient placeholder (shimmer + spinner while pending).
  return (
    <ShimmerReveal active={!!selected && selected.imageStatus !== "error"}>
      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-lilac-soft to-transparent text-[13px] text-ink-quaternary">
        {selected?.imageStatus === "error" ? (
          "couldn't render this scene"
        ) : selected?.imageStatus === "pending" ? (
          <Loader2 className="h-5 w-5 animate-spin text-lilac-deep" />
        ) : (
          ""
        )}
      </div>
    </ShimmerReveal>
  );
}
