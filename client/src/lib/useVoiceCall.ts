import { useCallback, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { SESSION_ID } from "@/lib/agent/runner";

/**
 * OpenAI Realtime voice call (WebRTC), ported + trimmed from Pika-Editor.
 *
 * Flow: preflight /voice/status → getUserMedia(mic) → POST /voice/session for an
 * ephemeral key → RTCPeerConnection + SDP exchange with OpenAI → data channel
 * `oai-events`. The realtime agent's function calls POST to /voice/tool (which
 * runs executeTool — delegate_to_claude or a direct UI-control action) and the
 * result is fed back as function_call_output. The agent's spoken transcript and
 * the user's transcribed speech land in the chat store. Tokens never reach the
 * browser beyond the short-lived ephemeral secret; WebRTC echo-cancellation
 * keeps the agent from hearing itself.
 */

export type VoicePhase = "idle" | "requesting" | "connecting" | "live" | "needs-key" | "error";

// Direct UI-control tools complete silently (no spoken narration follow-up).
const SILENT_TOOLS = new Set(["control_playback", "set_tab", "goto_scene", "set_muted", "enter_fullscreen"]);

const OPENAI_REALTIME_CALLS = "https://api.openai.com/v1/realtime/calls";

export function useVoiceCall() {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const assistantIdRef = useRef<string | null>(null);

  const teardown = useCallback(() => {
    try { dcRef.current?.close(); } catch { /* */ }
    try { pcRef.current?.close(); } catch { /* */ }
    micRef.current?.getTracks().forEach((t) => t.stop());
    if (audioRef.current) { audioRef.current.srcObject = null; audioRef.current.remove(); }
    dcRef.current = null; pcRef.current = null; micRef.current = null; audioRef.current = null;
    assistantIdRef.current = null;
  }, []);

  const stop = useCallback(() => {
    teardown();
    setPhase("idle");
    setMuted(false);
  }, [teardown]);

  const runTool = useCallback(async (name: string, input: unknown, callId: string) => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== "open") return;
    let output: string;
    try {
      const res = await fetch("/voice/tool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, input, sessionId: SESSION_ID }),
      });
      const r = await res.json();
      output = JSON.stringify(r.ok ? { result: r.result ?? "ok" } : { error: r.error ?? "tool failed" });
    } catch (e) {
      output = JSON.stringify({ error: e instanceof Error ? e.message : "tool failed" });
    }
    dc.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output } }));
    // Direct UI commands stay silent; delegate + reads get a spoken response.
    if (!SILENT_TOOLS.has(name)) dc.send(JSON.stringify({ type: "response.create" }));
  }, []);

  const handleEvent = useCallback((raw: string) => {
    let ev: any;
    try { ev = JSON.parse(raw); } catch { return; }
    const t: string = ev.type ?? "";
    const store = useStore.getState();

    // User's transcribed utterance → ephemeral chat pill.
    if (t === "conversation.item.input_audio_transcription.completed" && ev.transcript) {
      store.pushUser(String(ev.transcript).trim());
      return;
    }
    // Assistant spoken transcript (several event-name variants across API versions).
    if (/transcript\.delta$/.test(t) && typeof ev.delta === "string") {
      if (!assistantIdRef.current) assistantIdRef.current = store.pushAssistant("");
      store.appendAssistantDelta(assistantIdRef.current, ev.delta);
      return;
    }
    if (/transcript\.done$/.test(t) || t === "response.done") {
      assistantIdRef.current = null;
      return;
    }
    // Tool call from the realtime agent.
    if (t === "response.function_call_arguments.done") {
      let input: unknown = {};
      try { input = ev.arguments ? JSON.parse(ev.arguments) : {}; } catch { /* */ }
      void runTool(String(ev.name ?? ""), input, String(ev.call_id ?? ev.callId ?? ""));
    }
  }, [runTool]);

  const start = useCallback(async () => {
    if (phase === "live" || phase === "connecting" || phase === "requesting") return;
    setError(null);
    setPhase("requesting");
    try {
      // Preflight: is the server's OpenAI key set?
      const status = await fetch("/voice/status").then((r) => r.json()).catch(() => ({ hasKey: false }));
      if (!status.hasKey) { setPhase("needs-key"); return; }

      const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      micRef.current = mic;

      const session = await fetch("/voice/session", { method: "POST" }).then((r) => r.json());
      if (!session.ok || !session.clientSecret) { setError(session.error ?? "session failed"); setPhase("error"); return; }

      setPhase("connecting");
      const pc = new RTCPeerConnection();
      pcRef.current = pc;

      const audio = document.createElement("audio");
      audio.autoplay = true;
      audio.style.display = "none";
      document.body.appendChild(audio);
      audioRef.current = audio;
      pc.ontrack = (e) => { audio.srcObject = e.streams[0]; };

      mic.getTracks().forEach((tr) => pc.addTrack(tr, mic));

      const dc = pc.createDataChannel("oai-events");
      dcRef.current = dc;
      dc.onmessage = (m) => handleEvent(m.data);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpRes = await fetch(OPENAI_REALTIME_CALLS, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.clientSecret}`, "Content-Type": "application/sdp" },
        body: offer.sdp ?? "",
      });
      if (!sdpRes.ok) { setError(`realtime connect failed (${sdpRes.status})`); setPhase("error"); teardown(); return; }
      const answerSdp = await sdpRes.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });

      setPhase("live");
    } catch (e) {
      setError(e instanceof Error ? e.message : "voice failed");
      setPhase("error");
      teardown();
    }
  }, [phase, handleEvent, teardown]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    micRef.current?.getAudioTracks().forEach((tr) => (tr.enabled = !next));
    setMuted(next);
  }, [muted]);

  return { phase, muted, error, start, stop, toggleMute };
}
