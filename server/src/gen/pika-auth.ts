/**
 * Pika MCP OAuth client. Ported ~verbatim from Pika-Editor (server/src/agent/
 * pika-auth.ts); only the client name, redirect port, and cred dir differ.
 *
 * Pika MCP lives at https://mcp.pika.me/api/mcp and needs a Bearer token from
 * the Supabase auth server discovered via the protected-resource metadata.
 * Flow: Dynamic Client Registration → Authorization Code + PKCE (S256) →
 * token exchange → silent refresh. Token stored at ~/.config/flowstudio/pika.json
 * (chmod 0600), user-scoped.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync, statSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';

const RESOURCE_METADATA_URL = 'https://mcp.pika.me/.well-known/oauth-protected-resource';
const REDIRECT_URI = `http://127.0.0.1:${process.env.FLOW_SERVER_PORT ?? '3090'}/oauth/pika/callback`;
const CLIENT_NAME = 'flow-studio';

interface OAuthMetadata {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
}

interface StoredCredentials {
  client_id: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
}

interface PendingFlow {
  state: string;
  code_verifier: string;
  client_id: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  createdAt: number;
}

const CRED_DIR = path.join(homedir(), '.config', 'flowstudio');
const CRED_FILE = path.join(CRED_DIR, 'pika.json');

const pendingFlows = new Map<string, PendingFlow>();

export function isAuthenticated(): boolean {
  const c = load();
  return !!(c?.refresh_token && c?.access_token);
}

export function statusSnapshot(): { authenticated: boolean; expiresInSec?: number } {
  const c = load();
  if (!c?.access_token) return { authenticated: false };
  const now = Math.floor(Date.now() / 1000);
  return { authenticated: true, expiresInSec: c.expires_at ? c.expires_at - now : undefined };
}

/** Fresh access token; refreshes silently within 60s of expiry. null if not connected. */
export async function getAccessToken(): Promise<string | null> {
  const c = load();
  if (!c?.access_token) return null;
  const now = Math.floor(Date.now() / 1000);
  if (!c.expires_at || c.expires_at - now > 60) return c.access_token;
  if (!c.refresh_token) return null;
  const refreshed = await refresh(c);
  return refreshed?.access_token ?? null;
}

export async function startFlow(): Promise<{ authorizeUrl: string }> {
  const metadata = await discoverMetadata();
  const creds: StoredCredentials = load() ?? {
    client_id: '',
    authorization_endpoint: metadata.authorization_endpoint,
    token_endpoint: metadata.token_endpoint,
    registration_endpoint: metadata.registration_endpoint,
  };
  creds.authorization_endpoint = metadata.authorization_endpoint;
  creds.token_endpoint = metadata.token_endpoint;
  creds.registration_endpoint = metadata.registration_endpoint;

  if (!creds.client_id) {
    if (!metadata.registration_endpoint) throw new Error('auth server does not support dynamic registration');
    creds.client_id = await dynamicRegister(metadata.registration_endpoint);
    save(creds);
  }

  const state = randomBytes(16).toString('base64url');
  const code_verifier = randomBytes(32).toString('base64url');
  const code_challenge = createHash('sha256').update(code_verifier).digest('base64url');

  pendingFlows.set(state, {
    state, code_verifier,
    client_id: creds.client_id,
    authorization_endpoint: creds.authorization_endpoint,
    token_endpoint: creds.token_endpoint,
    registration_endpoint: creds.registration_endpoint,
    createdAt: Date.now(),
  });

  const url = new URL(creds.authorization_endpoint);
  url.searchParams.set('client_id', creds.client_id);
  url.searchParams.set('redirect_uri', REDIRECT_URI);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('code_challenge', code_challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  return { authorizeUrl: url.toString() };
}

export async function completeFlow(code: string, state: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const flow = pendingFlows.get(state);
  if (!flow) return { ok: false, error: 'invalid or expired state — please restart the connect flow' };
  pendingFlows.delete(state);

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    client_id: flow.client_id,
    code_verifier: flow.code_verifier,
  });
  const res = await fetch(flow.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: body.toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return { ok: false, error: `token exchange failed (${res.status}): ${text.slice(0, 200)}` };
  }
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  save({
    client_id: flow.client_id,
    authorization_endpoint: flow.authorization_endpoint,
    token_endpoint: flow.token_endpoint,
    registration_endpoint: flow.registration_endpoint,
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : undefined,
  });
  return { ok: true };
}

export function disconnect(): void {
  const c = load();
  if (!c) return;
  save({
    client_id: c.client_id,
    authorization_endpoint: c.authorization_endpoint,
    token_endpoint: c.token_endpoint,
    registration_endpoint: c.registration_endpoint,
  });
}

/* ------- internals ------- */

async function discoverMetadata(): Promise<OAuthMetadata> {
  const rr = await fetch(RESOURCE_METADATA_URL);
  if (!rr.ok) throw new Error(`pika resource metadata failed: ${rr.status}`);
  const resource = (await rr.json()) as { authorization_servers: string[] };
  const authServer = resource.authorization_servers?.[0];
  if (!authServer) throw new Error('no authorization server advertised by pika MCP');
  const ar = await fetch(`${authServer.replace(/\/$/, '')}/.well-known/oauth-authorization-server`);
  if (!ar.ok) throw new Error(`auth server metadata failed: ${ar.status}`);
  return (await ar.json()) as OAuthMetadata;
}

async function dynamicRegister(registrationEndpoint: string): Promise<string> {
  const res = await fetch(registrationEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [REDIRECT_URI],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`dynamic client registration failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as { client_id: string };
  if (!data.client_id) throw new Error('registration response missing client_id');
  return data.client_id;
}

async function refresh(creds: StoredCredentials): Promise<StoredCredentials | null> {
  if (!creds.refresh_token) return null;
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: creds.refresh_token,
    client_id: creds.client_id,
  });
  const res = await fetch(creds.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: body.toString(),
  });
  if (!res.ok) {
    save({
      client_id: creds.client_id,
      authorization_endpoint: creds.authorization_endpoint,
      token_endpoint: creds.token_endpoint,
      registration_endpoint: creds.registration_endpoint,
    });
    return null;
  }
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  const next: StoredCredentials = {
    ...creds,
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? creds.refresh_token,
    expires_at: data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : undefined,
  };
  save(next);
  return next;
}

function load(): StoredCredentials | null {
  if (!existsSync(CRED_FILE)) return null;
  try {
    return JSON.parse(readFileSync(CRED_FILE, 'utf8')) as StoredCredentials;
  } catch {
    return null;
  }
}

function save(creds: StoredCredentials): void {
  mkdirSync(CRED_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(CRED_FILE, JSON.stringify(creds, null, 2));
  try { chmodSync(CRED_FILE, 0o600); } catch { /* best effort */ }
  try {
    const s = statSync(CRED_FILE);
    if ((s.mode & 0o077) !== 0) chmodSync(CRED_FILE, 0o600);
  } catch { /* ignore */ }
}
