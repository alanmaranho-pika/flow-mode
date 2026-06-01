import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";

/** Left rail: the video's Subject(s) + Elements slots. Appears once scenes exist. */
export function LeftRail() {
  const project = useStore((s) => s.project);
  return (
    <aside className="flex w-[120px] shrink-0 flex-col items-center gap-5 px-4 py-8">
      <RailCard
        label="Subject"
        count={project.cast.length}
        thumb={project.cast[0]?.portraitUrl}
        fallback="bg-gradient-to-br from-pink-200 to-purple-200"
      />
      <RailCard label="Elements" count={0} fallback="bg-white" plus />
      <RailCard label="Elements" count={0} fallback="bg-white" plus />
    </aside>
  );
}

function RailCard({ label, count, thumb, fallback, plus }: { label: string; count: number; thumb?: string; fallback: string; plus?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className={cn("relative h-[72px] w-[72px] overflow-hidden rounded-2xl ring-1 ring-border", fallback)}>
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
        {plus && !thumb && (
          <div className="flex h-full w-full items-center justify-center text-ink-tertiary">
            <Plus className="h-5 w-5" />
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
