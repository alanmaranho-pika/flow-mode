import { useStore } from "@/lib/store";
import { usePlayback } from "@/lib/playback";
import { TypeReveal } from "@/components/reveal/TypeReveal";

/** Right rail: the selected scene's heading + subject avatar + script text. */
export function SceneScript() {
  const project = useStore((s) => s.project);
  const idx = usePlayback((p) => p.idx);
  const scenes = project.scenes;
  const scene = scenes[idx] ?? scenes[0];
  if (!scene) return null;

  const num = String(idx + 1).padStart(2, "0");
  const subjectId = scene.castIds?.[0];
  const subject = subjectId ? project.cast.find((c) => c.id === subjectId) : project.cast[0];
  const script = scene.narration || scene.description;

  return (
    <aside className="flex w-[260px] shrink-0 flex-col gap-5 px-2 py-10">
      <div className="font-display text-[20px] tracking-tight text-ink-tertiary">
        <span className="text-ink-quaternary">#</span> Scene {num}
      </div>
      {subject?.portraitUrl && (
        <img src={subject.portraitUrl} alt={subject.name} className="h-9 w-9 rounded-xl object-cover ring-1 ring-border" />
      )}
      <TypeReveal
        key={scene.id}
        text={script}
        speed={12}
        className="whitespace-pre-wrap font-mono text-[13px] leading-relaxed text-ink-tertiary"
      />
    </aside>
  );
}
