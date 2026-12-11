import path from 'node:path';
import { ROOT } from './fs.mjs';

export const SCHEMA_VERSION = 1;
export const SCHEMA_VERSION_DIR = `v${SCHEMA_VERSION}`;

export const CONTENT_DIR = path.join(ROOT, 'content');
export const SCHEMA_DIR = path.join(ROOT, 'schemas', SCHEMA_VERSION_DIR);
export const ASSETS_DIR = path.join(ROOT, 'assets');
export const DIST_DIR = path.join(ROOT, 'dist');

export const GENERATED_DIR = path.join(ROOT, 'generated');

export const DEFAULT_CDN_BASE_URL = 'https://data.deogenesmaranan.dev';

// Assets under these prefixes are also published unhashed at /static/<path>
// so external links (shared resume URL, og:image) stay stable.
export const STABLE_ASSET_PREFIXES = ['documents/', 'og/'];

// Top-level keys of portfolio.json that content names may not shadow.
export const RESERVED_NAMES = new Set([
  'schemaVersion',
  'manifest',
  'portfolio',
]);

export function cdnBaseUrl() {
  const raw = process.env.CDN_BASE_URL?.trim() || DEFAULT_CDN_BASE_URL;
  if (!/^https:\/\/[^/]+/.test(raw)) {
    throw new Error(`CDN_BASE_URL must be an https:// origin, got "${raw}"`);
  }
  return raw.replace(/\/+$/, '');
}

// generated (default): build the Typst resume and publish generated/<path> over assets/<path>.
// reference: publish assets/documents/resume.pdf as committed.
export function resumeSource() {
  const raw = process.env.RESUME_SOURCE?.trim() || 'generated';
  if (raw !== 'reference' && raw !== 'generated') {
    throw new Error(
      `RESUME_SOURCE must be "reference" or "generated", got "${raw}"`,
    );
  }
  return raw;
}
