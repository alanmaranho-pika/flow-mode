import { TextReveal } from "@/components/reveal/TextReveal";

export function BlankState() {
  return (
    <div className="flex h-full flex-col items-center justify-end px-6 pb-8 text-center">
      <h2 className="text-[22px] font-medium text-ink">
        <TextReveal text="Tell me about your video in one line." leadingCount={3} charDelay={24} />
      </h2>
      <p className="mt-3 text-[13px] text-ink-tertiary">
        I'll take my best shot — script, storyboard, and music — then we refine it together.
      </p>
    </div>
  );
}
