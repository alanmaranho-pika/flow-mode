import { useStore, isPlayable } from "@/lib/store";
import { usePlayback } from "@/lib/playback";
import { cn } from "@/lib/utils";
import { PanelLeftOpen } from "lucide-react";

/** Top header: the minimal project title + sidebar opener (left), and the
 *  Scenes | Animation tabs (center) — tabs appear only once the cut is playable. */
export function TopTabs({ sidebarCollapsed, onOpenSidebar }: { sidebarCollapsed: boolean; onOpenSidebar: () => void }) {
  const project = useStore((s) => s.project);
  const tab = useStore((s) => s.activeTab);
  const setTab = useStore((s) => s.setActiveTab);
  const hasBeenPlayable = usePlayback((p) => p.hasBeenPlayable);
  const playable = isPlayable(project) || hasBeenPlayable;

  const tabs: Array<{ id: typeof tab; label: string; enabled: boolean }> = [
    { id: "scenes", label: "Scenes", enabled: true },
    { id: "animation", label: "Animation", enabled: project.scenes.some((s) => s.videoUrl || s.videoStatus === "pending") || project.status === "rendering" || project.status === "done" },
  ];

  return (
    <div className="relative flex items-center justify-between px-6 py-4">
      {/* left: opener + project title (the collapsed-sidebar header) */}
      <div className="flex items-center gap-3">
        {sidebarCollapsed && (
          <>
            <button
              onClick={onOpenSidebar}
              aria-label="Open project panel"
              className="flex h-8 w-8 items-center justify-center rounded-md text-ink-tertiary hover:text-ink"
            >
              <PanelLeftOpen className="h-5 w-5" />
            </button>
            <span className="text-[15px] font-semibold text-ink">{project.title || "New Project"}</span>
          </>
        )}
      </div>

      {/* center: tabs (only once playable) */}
      {playable && (
        <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full bg-ink/5 p-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              disabled={!t.enabled}
              onClick={() => setTab(t.id)}
              className={cn(
                "rounded-full px-5 py-2 text-[14px] font-medium transition-colors disabled:opacity-30",
                tab === t.id ? "bg-white text-ink shadow-sm" : "text-ink-tertiary hover:text-ink",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      <div />
    </div>
  );
}
