/** Black pill with two pulsing dots — the "generating…" indicator that sits
 *  below the stage while the cut isn't playable yet. Reuses the staggered
 *  `.thinking-dot` keyframes in styles.css. */
export function PillLoader() {
  return (
    <div className="flex h-12 w-[68px] items-center justify-center gap-2 rounded-2xl bg-ink shadow-[0_8px_24px_rgba(13,13,13,0.18)]">
      <span className="thinking-dot h-2 w-2 rounded-full bg-white" />
      <span className="thinking-dot h-2 w-2 rounded-full bg-white" />
    </div>
  );
}
