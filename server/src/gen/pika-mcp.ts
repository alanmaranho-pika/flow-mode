/**
 * Lean local MCP client for Pika MCP (https://mcp.pika.me/api/mcp).
 *
 * Hosts the MCP client in-process; the OAuth bearer token (pika-auth.ts) flows
 * straight to Pika over Streamable HTTP and never reaches Anthropic. Trimmed
 * from Pika-Editor's pika-mcp.ts: no timeline/workspace-tile binding, no
 * pending-gens persistence, no live-gen registry — just connect, call, and the
 * call+poll+extract helpers needed to generate an asset and get its URL.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool as MCPTool, CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { getAccessToken, isAuthenticated } from './pika-auth.js';

const PIKA_MCP_URL = 'https://mcp.pika.me/api/mcp';
const CALL_TIMEOUT_MS = 300_000; // Pika blocks server-side up to ~260s before returning a task_id
const POLL_TIMEOUT_MS = 5 * 60_000; // images are quick; cap total poll time
const VIDEO_POLL_TIMEOUT_MS = 15 * 60_000; // video is far slower than stills
const VIDEO_POLL_INTERVAL_MS = 3_000; // don't hammer task_status across a 15-min render

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let client: Client | null = null;
let connecting: Promise<Client> | null = null;

async function ensureConnected(): Promise<Client> {
  if (client) return client;
  if (connecting) return connecting;
  connecting = (async () => {
    const token = await getAccessToken();
    if (!token) throw new Error('not connected to pika');
    const transport = new StreamableHTTPClientTransport(new URL(PIKA_MCP_URL), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const c = new Client({ name: 'flow-studio', version: '0.1.0' });
    await c.connect(transport);
    client = c;
    return c;
  })();
  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}

export function disconnect(): void {
  if (client) {
    try { void client.close(); } catch { /* best effort */ }
    client = null;
  }
}

export async function listPikaTools(): Promise<MCPTool[]> {
  const c = await ensureConnected();
  const res = await c.listTools();
  return res.tools ?? [];
}

/** Raw tool call with one reconnect-on-auth-error retry. */
async function callRaw(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  const attempt = async (): Promise<CallToolResult> => {
    const c = await ensureConnected();
    return (await c.callTool({ name, arguments: args }, undefined, { timeout: CALL_TIMEOUT_MS })) as CallToolResult;
  };
  try {
    return await attempt();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/401|unauthor|forbidden|token/i.test(msg)) {
      disconnect();
      return await attempt();
    }
    throw err;
  }
}

const TERMINAL = new Set(['done', 'completed', 'failed', 'cancelled', 'canceled', 'error', 'errored']);
export function isTerminalStatus(status: string | undefined): boolean {
  return !!status && TERMINAL.has(status.toLowerCase());
}

function walkForUrl(node: unknown, depth = 0): string | undefined {
  if (depth > 5 || !node || typeof node !== 'object') return undefined;
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === 'url' && typeof v === 'string' && /^https?:\/\//.test(v)) return v;
    if (typeof v === 'object' && v !== null) {
      const r = walkForUrl(v, depth + 1);
      if (r) return r;
    }
  }
  return undefined;
}

export function extractAssetUrl(result: CallToolResult): string | undefined {
  const nested = walkForUrl((result as { structuredContent?: unknown }).structuredContent);
  if (nested) return nested;
  if (!Array.isArray(result?.content)) return undefined;
  for (const b of result.content) {
    if ((b as { type?: string }).type !== 'text') continue;
    const text = String((b as { text?: string }).text ?? '').replace(/\\\//g, '/');
    for (const c of text.match(/https?:\/\/[^\s"'<>()]+/gi) ?? []) {
      if (/\.(png|jpe?g|webp|gif|mp4|mov|webm|mp3|wav)(\?|$|#)/i.test(c)) return c;
    }
  }
  return undefined;
}

function tryParseTaskShape(result: CallToolResult): { task_id?: string; status?: string } | null {
  const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
  if (sc && typeof sc === 'object') {
    const tid = typeof sc.taskId === 'string' ? sc.taskId : typeof sc.task_id === 'string' ? sc.task_id : undefined;
    if (tid) return { task_id: tid, status: typeof sc.status === 'string' ? sc.status : undefined };
  }
  if (!Array.isArray(result?.content)) return null;
  for (const b of result.content) {
    if ((b as { type?: string }).type !== 'text') continue;
    const text = String((b as { text?: string }).text ?? '').trim();
    if (!text.startsWith('{')) continue;
    try {
      const obj = JSON.parse(text);
      if (obj && (typeof obj.task_id === 'string' || typeof obj.taskId === 'string')) {
        return { task_id: obj.task_id ?? obj.taskId, status: typeof obj.status === 'string' ? obj.status : undefined };
      }
    } catch { /* next block */ }
  }
  return null;
}

/**
 * Generate an image via Pika MCP and return its URL. Handles the task envelope:
 * if the initial call returns a task_id (long-running), polls task_status until
 * terminal, then extracts the asset URL.
 */
export async function generateImage(opts: {
  prompt: string;
  aspect?: '16:9' | '9:16';
  referenceImages?: string[];
}): Promise<string | null> {
  if (!isAuthenticated()) throw new Error('not connected to pika');

  // Pika's generate_image selects the model via `provider` (enum includes
  // gpt-image-2); there is no separate `model` arg.
  const args: Record<string, unknown> = {
    prompt: opts.prompt,
    provider: 'gpt-image-2',
    aspect_ratio: opts.aspect ?? '16:9',
  };
  if (opts.referenceImages?.length) {
    // Must be reachable HTTPS URLs — Pika fetches them server-side (localhost
    // is unreachable, so refs need upload_asset first; wired in a later slice).
    args.reference_images = opts.referenceImages;
  }

  let result = await callRaw('generate_image', args);
  let url = extractAssetUrl(result);
  if (url) return url;

  // Long-running: poll task_status until terminal.
  const task = tryParseTaskShape(result);
  if (!task?.task_id) return null;
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let status = task.status;
  while (!isTerminalStatus(status) && Date.now() < deadline) {
    result = await callRaw('task_status', { task_id: task.task_id });
    url = extractAssetUrl(result);
    if (url) return url;
    status = tryParseTaskShape(result)?.status ?? status;
  }
  url = extractAssetUrl(result);
  return url ?? null;
}

/** Pull {presigned_url, public_url} from an upload_asset result (snake or camel). */
function parseUploadInfo(result: CallToolResult): { presignedUrl?: string; publicUrl?: string } {
  const pick = (o: Record<string, unknown>) => ({
    presignedUrl: (o.presigned_url ?? o.presignedUrl) as string | undefined,
    publicUrl: (o.public_url ?? o.publicUrl) as string | undefined,
  });
  const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
  if (sc && typeof sc === 'object') {
    const r = pick(sc);
    if (r.presignedUrl || r.publicUrl) return r;
  }
  if (Array.isArray(result?.content)) {
    for (const b of result.content) {
      if ((b as { type?: string }).type !== 'text') continue;
      const text = String((b as { text?: string }).text ?? '').trim();
      if (!text.startsWith('{')) continue;
      try { return pick(JSON.parse(text)); } catch { /* next */ }
    }
  }
  return {};
}

/**
 * Stage local bytes on Pika's CDN and return a permanent public HTTPS URL.
 * upload_asset mints a presigned PUT; we upload the bytes, then the public_url
 * is reachable by Pika's media tools (localhost /assets URLs are NOT).
 */
export async function uploadAsset(bytes: Buffer, filename: string, mime: string): Promise<string | null> {
  if (!isAuthenticated()) throw new Error('not connected to pika');
  const res = await callRaw('upload_asset', { filename, mime_type: mime, size_bytes: bytes.length });
  const { presignedUrl, publicUrl } = parseUploadInfo(res);
  if (!presignedUrl || !publicUrl) return null;
  const put = await fetch(presignedUrl, { method: 'PUT', headers: { 'Content-Type': mime }, body: new Uint8Array(bytes) });
  if (!put.ok) throw new Error(`asset PUT failed ${put.status}`);
  return publicUrl;
}

/**
 * Animate a still into a video clip via Pika MCP (seedance image_to_video).
 * `imageUrl` MUST be Pika-reachable (use uploadAsset first). Returns the clip
 * URL. sound is suppressed so the app's music bed stays the only audio.
 */
export async function generateVideo(opts: {
  prompt: string;
  imageUrl: string;
  aspect?: '16:9' | '9:16';
  durationSec?: number;
  provider?: string;
}): Promise<string | null> {
  if (!isAuthenticated()) throw new Error('not connected to pika');
  const duration = Math.max(4, Math.min(15, Math.round(opts.durationSec ?? 5)));
  const args: Record<string, unknown> = {
    provider: opts.provider ?? 'seedance',
    mode: 'image_to_video',
    image: opts.imageUrl,
    prompt: opts.prompt,
    aspect_ratio: opts.aspect ?? '16:9',
    duration,
    sound: false, // keep our music bed; suppress the clip's native audio
    fast: true, // seedance fast tier: cheaper + faster (720p)
    background: true, // return a task_id immediately, then poll
  };

  let result = await callRaw('generate_video', args);
  let url = extractAssetUrl(result);
  if (url) return url;

  const task = tryParseTaskShape(result);
  if (!task?.task_id) return null;
  const deadline = Date.now() + VIDEO_POLL_TIMEOUT_MS;
  let status = task.status;
  while (!isTerminalStatus(status) && Date.now() < deadline) {
    await sleep(VIDEO_POLL_INTERVAL_MS);
    result = await callRaw('task_status', { task_id: task.task_id });
    url = extractAssetUrl(result);
    if (url) return url;
    status = tryParseTaskShape(result)?.status ?? status;
  }
  return extractAssetUrl(result) ?? null;
}

export { isAuthenticated };
