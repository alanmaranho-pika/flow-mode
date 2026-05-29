import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';

// Generated media lives under server/assets/<kind>/ and is served at /assets/*.
const here = path.dirname(fileURLToPath(import.meta.url)); // server/src
export const ASSETS_DIR = path.resolve(here, '../assets'); // server/assets

export function ensureAssetDir(sub: string): string {
  const dir = path.join(ASSETS_DIR, sub);
  mkdirSync(dir, { recursive: true });
  return dir;
}
