import { useState } from "react";
import { useStore } from "@/lib/store";
import { Plus, Mic, AudioLines, History, X, Loader2 } from "lucide-react";
import { sendUserMessage, respondToBlock } from "@/lib/agent/runner";
import { useVoiceCall } from "@/lib/useVoiceCall";
import { cn } from "@/lib/utils";

export function ChatComposer() {
  const [text, setText] = useState("");
  const blocks = useStore((s) => s.blocks);
  const isThinking = useStore((s) => s.isAgentThinking);
  const hasStoryboard = useStore((s) => s.project.scenes.length > 0);
  const voice = useVoiceCall();

  const activeBlock = blocks[blocks.length - 1];
  const routesToBlock = activeBlock && activeBlock.kind !== "storyboard" && activeBlock.kind !== "confirm";
  const voiceActive = voice.phase === "requesting" || voice.phase === "connecting" || voice.phase === "live";

  function submit() {
    const v = text.trim();
    if (!v || isThinking) return;
    setText("");
    if (routesToBlock && activeBlock) respondToBlock(activeBlock.id, v);
    else sendUserMessage(v);
  }

  const toggleVoice = () => (voiceActive ? voice.stop() : voice.start());
  const statusLabel =
    voice.phase === "requesting" ? "Allow mic…" : voice.phase === "connecting" ? "Connecting…" : voice.muted ? "Muted" : "Listening…";

  return (
    <div className="flex w-full flex-col items-center gap-1.5 px-4 pb-6 pt-2">
      {voice.phase === "needs-key" && (
        <p className="text-[11px] text-ink-tertiary">Voice needs an <span className="font-mono">OPENAI_API_KEY</span> in the server <span className="font-mono">.env</span>.</p>
      )}
      {voice.phase === "error" && voice.error && (
        <p className="text-[11px] text-red-500">Voice: {voice.error}</p>
      )}

      <div className="flex w-full items-center justify-center gap-3">
        {hasStoryboard && (
          <button className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white ring-1 ring-border text-ink-tertiary hover:text-ink">
            <History className="h-4 w-4" />
          </button>
        )}

        {voiceActive ? (
          // Live voice — text input disabled; [+] add-files stays available.
          <div className="flex h-11 min-w-[420px] max-w-[560px] flex-1 items-center gap-2 rounded-full bg-lilac-soft px-2 ring-1 ring-lilac/40">
            <button aria-label="Add files" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-lilac-deep hover:bg-lilac/30">
              <Plus className="h-4 w-4" />
            </button>
            <div className="flex flex-1 items-center gap-2 text-[14px] font-medium text-lilac-deep">
              {voice.phase === "live" ? (
                <span className="flex gap-1">
                  <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-lilac-deep" />
                  <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-lilac-deep" />
                  <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-lilac-deep" />
                </span>
              ) : (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              {statusLabel}
            </div>
            <button onClick={voice.toggleMute} aria-label={voice.muted ? "Unmute" : "Mute"} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-lilac-deep hover:bg-lilac/30">
              <Mic className={cn("h-4 w-4", voice.muted && "opacity-40")} />
            </button>
            <button onClick={voice.stop} aria-label="End voice" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-lilac text-white hover:bg-lilac-deep">
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className={cn("flex h-11 min-w-[420px] max-w-[560px] flex-1 items-center gap-2 rounded-full bg-white px-2 ring-1 ring-border shadow-[0_8px_24px_rgba(13,13,13,0.04)]", isThinking && "opacity-70")}>
            <button aria-label="Add files" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:text-ink">
              <Plus className="h-4 w-4" />
            </button>
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }}
              placeholder="Type a message…"
              disabled={isThinking}
              className="flex-1 bg-transparent text-[14px] placeholder:text-ink-tertiary focus:outline-none"
            />
            <button onClick={toggleVoice} aria-label="Start voice" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:text-ink">
              <Mic className="h-4 w-4" />
            </button>
            <button onClick={submit} aria-label="Send" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-lilac-soft text-lilac-deep hover:bg-lilac/40">
              <AudioLines className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Voice toggle (exclusive with text). */}
        <button
          onClick={toggleVoice}
          aria-label={voiceActive ? "Turn voice off" : "Turn voice on"}
          className={cn(
            "flex h-11 items-center gap-2 rounded-full px-3 text-[11px] uppercase tracking-wider ring-1 transition-colors",
            voiceActive ? "bg-lilac text-white ring-transparent" : "bg-white text-ink-tertiary ring-border hover:text-ink",
          )}
        >
          <span className={cn("flex h-5 w-5 items-center justify-center rounded-full", voiceActive ? "bg-white/20" : "bg-ink/5")}>
            <span className={cn("h-2.5 w-2.5 rounded-full", voiceActive ? "bg-white" : "border border-ink-tertiary")} />
          </span>
          {voiceActive ? "ON" : "OFF"}
        </button>
      </div>
    </div>
  );
}
