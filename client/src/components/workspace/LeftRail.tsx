import { Plus, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";

/** Left rail: the video's Subject(s) + Elements slots. Appears once scenes exist. */
export function LeftRail() {
  const project = useStore((s) => s.project);
  const focused = useStore((s) => s.focusedTarget);
  return (
    <aside className="flex w-[120px] shrink-0 flex-col items-center gap-5 px-4 py-8">
      <RailCard
        label="Subject"
        count={project.cast.length}
        thumb={project.cast[0]?.portraitUrl}
        fallback="bg-gradient-to-br from-pink-200 to-purple-200"
        focused={focused?.kind === "subject"}
        generating={project.cast.some((c) => c.portraitStatus === "pending")}
      />
      <RailCard label="Elements" count={0} fallback="bg-white" plus />
      <RailCard label="Elements" count={0} fallback="bg-white" plus />
    </aside>
  );
}

function RailCard({ label, count, thumb, fallback, plus, focused, generating }: { label: string; count: number; thumb?: string; fallback: string; plus?: boolean; focused?: boolean; generating?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className={cn("relative h-[72px] w-[72px] overflow-hidden rounded-2xl ring-1 ring-border transition-all", focused && "ring-2 ring-lilac-deep")}>
        <div className={cn("h-full w-full", fallback)}>
          {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
          {plus && !thumb && (
            <div className="flex h-full w-full items-center justify-center text-ink-tertiary">
              <Plus className="h-5 w-5" />
            </div>
          )}
        </div>
        {generating && (
          <div className="absolute inset-0 flex items-center justify-center bg-ink/25 backdrop-blur-[1px]">
            <Loader2 className="h-4 w-4 animate-spin text-white" />
          </div>
        )}
      </div>
      <div className="flex items-center gap-1 text-[12px]">
        <span className="font-medium text-ink">{label}</span>
        <span className="text-lilac-deep">{count}</span>
      </div>
    </div>
  );
}
