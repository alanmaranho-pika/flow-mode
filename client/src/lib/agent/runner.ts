import { useStore } from "@/lib/store";

/**
 * Thin client transport for the server-side agent.
 *
 * The agent loop now runs on the Node server (see server/src/routes/chat.ts).
 * The client POSTs each user turn to /chat/turn and relays the chat SSE stream
 * (text_delta / tool_start / tool_end / done) into the chat UI. Store mutations
 * (scenes, blocks, brief) arrive separately on the /events bus and are applied
 * by applyServerEvent (see lib/serverEvents.ts) — NOT here.
 */

// Stable session id per page load. The server keys conversation memory by this.
// Exported so voice mode delegates into the SAME Claude conversation.
export const SESSION_ID = Math.random().toString(36).slice(2, 12);

const TOOL_LABEL: Record<string, string> = {
  set_brief: "noting the brief",
  generate_first_cut: "directing the first cut",
  patch_scene: "tweaking a scene",
  regenerate_scene_image: "re-rendering a scene",
  set_audio_plan: "scoring the audio",
  revise_script: "rewriting the script",
};

async function runTurn(message: string): Promise<void> {
  const s = useStore.getState();
  s.setAgentThinking(true);
  s.logActivity("thinking…", "thinking");

  let assistantId: string | null = null;

  try {
    const res = await fetch("/chat/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: SESSION_ID, message }),
    });
    if (!res.ok || !res.body) throw new Error(`chat failed: ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let done = false;

    while (!done) {
      const { value, done: d } = await reader.read();
      if (d) break;
      buf += decoder.decode(value, { stream: true });

      let i: number;
      while ((i = buf.indexOf("\n")) !== -1) {
        let line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (!line.startsWith("data: ")) continue;
        const json = line.slice(6);
        if (json === "[DONE]") { done = true; break; }

        try {
          const ev = JSON.parse(json);
          if (ev.type === "text_delta" && ev.text) {
            if (!assistantId) assistantId = useStore.getState().pushAssistant("");
            useStore.getState().appendAssistantDelta(assistantId, ev.text);
          } else if (ev.type === "tool_start") {
            useStore.getState().logActivity(TOOL_LABEL[ev.name] ?? ev.name, "tool");
          } else if (ev.type === "done") {
            // handled when the stream closes
          }
        } catch {
          // partial frame — re-buffer and wait for more
          buf = line + "\n" + buf;
          break;
        }
      }
    }

    useStore.getState().setAgentThinking(false);
    useStore.getState().logActivity("waiting on you", "done");
  } catch (e) {
    console.error("runTurn error", e);
    useStore.getState().setAgentThinking(false);
    useStore.getState().pushAssistant("hmm, something hiccupped. try again?");
  }
}

export function sendUserMessage(text: string): void {
  const s = useStore.getState();
  s.pushUser(text);
  void runTurn(text);
}

export function respondToBlock(blockId: string, userText: string): void {
  const s = useStore.getState();
  s.pushUser(userText);
  s.removeBlock(blockId);
  void runTurn(userText);
}

// --- Phase 3 stubs (media generation moves to the server via Pika MCP) ------
// Kept as exports so existing components compile; wired in Phase 3.

export function generateStoryboardImages(): void {
  if (import.meta.env?.DEV) console.info("[gen] generateStoryboardImages: server-side via Pika MCP (Phase 3) — not wired yet");
}

export function generatePortrait(_castId: string): void {
  if (import.meta.env?.DEV) console.info("[gen] generatePortrait: server-side via Pika MCP (Phase 3) — not wired yet");
}
