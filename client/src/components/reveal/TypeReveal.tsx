import { useEffect, useRef, useState } from "react";

interface Props {
  text: string;
  /** ms per character */
  speed?: number;
  className?: string;
}

/**
 * Types `text` in character-by-character by revealing a growing substring.
 * Unlike TextReveal (per-char inline-block spans, non-breaking — for short
 * headings), this renders normal text so it wraps cleanly in a column. A soft
 * caret shows while typing. Restarts whenever `text` changes.
 */
export function TypeReveal({ text, speed = 12, className }: Props) {
  const [n, setN] = useState(0);
  const raf = useRef<number | null>(null);
  const start = useRef(0);

  useEffect(() => {
    setN(0);
    start.current = performance.now();
    const tick = (t: number) => {
      const shown = Math.min(text.length, Math.floor((t - start.current) / speed));
      setN(shown);
      if (shown < text.length) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current != null) cancelAnimationFrame(raf.current);
    };
  }, [text, speed]);

  const done = n >= text.length;
  return (
    <span className={className}>
      {text.slice(0, n)}
      {!done && <span className="animate-pulse text-lilac-deep">▍</span>}
    </span>
  );
}
