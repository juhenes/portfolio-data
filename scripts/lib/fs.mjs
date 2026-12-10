import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

const isHidden = (name) => name.startsWith('.');

export async function listFiles(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true, recursive: true });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return entries
    .filter((e) => e.isFile() && !isHidden(e.name))
    .map((e) => path.join(e.parentPath, e.name))
    .filter((p) => !path.relative(dir, p).split(path.sep).some(isHidden))
    .sort();
}

export const toPosix = (p) => p.split(path.sep).join('/');
