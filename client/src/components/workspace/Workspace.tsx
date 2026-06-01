import { useStore } from "@/lib/store";
import { BlankState } from "./BlankState";
import { AspectRatioPicker } from "./AspectRatioPicker";
import { VibePicker } from "./VibePicker";
import { ReferencesPicker } from "./ReferencesPicker";
import { CastConfirm } from "./CastConfirm";
import { TopTabs } from "./TopTabs";
import { AudioPicker } from "./AudioPicker";
import { VisualProbePicker } from "./VisualProbePicker";
import { StageView } from "./StageView";
import { LeftRail } from "./LeftRail";
import { SceneScript } from "./SceneScript";
import { Timeline } from "./Timeline";
import type { GenUiBlock } from "@/lib/agent/types";

export function Workspace({ sidebarCollapsed, onOpenSidebar }: { sidebarCollapsed: boolean; onOpenSidebar: () => void }) {
  const project = useStore((s) => s.project);
  const blocks = useStore((s) => s.blocks);
  const isAgentThinking = useStore((s) => s.isAgentThinking);

  const active = blocks[blocks.length - 1];
  // An optional interactive probe (vibe/cast/etc.) takes over the center.
  const askBlock = active && active.kind.startsWith("ask_") ? active : undefined;
  // "started" = the user has kicked things off; show the stage even before scenes exist.
  const started = !!project.title || project.scenes.length > 0 || isAgentThinking;

  return (
    <div className="flex h-full flex-col">
      <TopTabs sidebarCollapsed={sidebarCollapsed} onOpenSidebar={onOpenSidebar} />
      <div className="relative flex-1 overflow-hidden">
        {askBlock ? renderBlock(askBlock) : started ? <StageWorkspace /> : <BlankState />}
      </div>
    </div>
  );
}

/** The staged build-up: stage (always) + rails/timeline once scenes exist. */
function StageWorkspace() {
  const hasScenes = useStore((s) => s.project.scenes.length > 0);
  return (
    <div className="flex h-full">
      {hasScenes && <LeftRail />}
      <div className="flex flex-1 flex-col gap-6 px-8 pb-6 pt-2">
        <StageView />
        {hasScenes && <Timeline />}
      </div>
      {hasScenes && <SceneScript />}
    </div>
  );
}

function renderBlock(b: GenUiBlock) {
  switch (b.kind) {
    case "ask_visual_probe":
      return <VisualProbePicker id={b.id} question={b.question} options={b.options} />;
    case "ask_vibe":
      return <VibePicker id={b.id} vibe={b.vibe} question={b.question} />;
    case "ask_aspect_ratio":
      return <AspectRatioPicker id={b.id} question={b.question} />;
    case "ask_references":
      return <ReferencesPicker id={b.id} question={b.question} />;
    case "ask_cast":
      return <CastConfirm id={b.id} suggested={b.suggested} question={b.question} />;
    case "ask_audio":
      return <AudioPicker id={b.id} question={b.question} options={b.options} />;
    default:
      return null;
  }
}
