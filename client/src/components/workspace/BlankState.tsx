import { TextReveal } from "@/components/reveal/TextReveal";

export function BlankState() {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <h2 className="text-[26px] font-medium text-ink">
        <TextReveal text="What video are you making?" leadingCount={3} charDelay={24} />
      </h2>
    </div>
  );
}
