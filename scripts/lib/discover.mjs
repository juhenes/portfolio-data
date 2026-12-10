import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_DIR, RESERVED_NAMES, SCHEMA_DIR } from './config.mjs';
import { ROOT, toPosix } from './fs.mjs';

const SCHEMA_SUFFIX = '.schema.json';
const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const visible = (entry) =>
  !entry.name.startsWith('.') && !entry.name.startsWith('_');

const rel = (p) => toPosix(path.relative(ROOT, p));

/**
 * Discovers content units by convention:
 *   content/<name>.json        -> singleton, schema schemas/v1/<name>.schema.json
 *   content/<name>/<slug>.json -> collection item, same schema lookup
 */
export async function discover() {
  const errors = [];
  const contentEntries = (
    await readdir(CONTENT_DIR, { withFileTypes: true })
  ).filter(visible);
  const schemaNames = new Set(
    (await readdir(SCHEMA_DIR, { withFileTypes: true }))
      .filter((e) => e.isFile() && visible(e) && e.name.endsWith(SCHEMA_SUFFIX))
      .map((e) => e.name.slice(0, -SCHEMA_SUFFIX.length)),
  );

  const units = new Map();
  const seen = new Set();
  for (const entry of contentEntries) {
    const full = path.join(CONTENT_DIR, entry.name);
    let unit;
    if (entry.isFile() && entry.name.endsWith('.json')) {
      unit = {
        name: entry.name.slice(0, -5),
        kind: 'singleton',
        files: [full],
      };
    } else if (entry.isDirectory()) {
      const files = (await readdir(full, { withFileTypes: true }))
        .filter((e) => e.isFile() && visible(e) && e.name.endsWith('.json'))
        .map((e) => path.join(full, e.name))
        .sort();
      unit = { name: entry.name, kind: 'collection', files };
    } else {
      continue;
    }

    const duplicate = seen.has(unit.name);
    seen.add(unit.name);
    if (!NAME_PATTERN.test(unit.name) || RESERVED_NAMES.has(unit.name)) {
      errors.push(
        `${rel(full)}: invalid or reserved content name "${unit.name}"`,
      );
      continue;
    }
    if (duplicate) {
      units.delete(unit.name);
      errors.push(
        `${rel(full)}: "${unit.name}" exists as both a singleton file and a collection folder`,
      );
      continue;
    }
    if (!schemaNames.has(unit.name)) {
      errors.push(
        `${rel(full)}: no schema found at ${rel(path.join(SCHEMA_DIR, unit.name + SCHEMA_SUFFIX))}`,
      );
      continue;
    }
    if (unit.kind === 'collection' && unit.files.length === 0) {
      errors.push(`${rel(full)}: collection folder has no .json entries`);
      continue;
    }
    units.set(unit.name, unit);
  }

  for (const name of schemaNames) {
    if (!seen.has(name)) {
      errors.push(
        `${rel(path.join(SCHEMA_DIR, name + SCHEMA_SUFFIX))}: schema has no matching content/${name}.json or content/${name}/`,
      );
    }
  }

  return {
    units: [...units.values()].sort((a, b) => a.name.localeCompare(b.name)),
    errors,
  };
}

export async function loadSchemas() {
  const entries = await readdir(SCHEMA_DIR, { withFileTypes: true });
  const schemas = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith(SCHEMA_SUFFIX)) continue;
    const file = path.join(SCHEMA_DIR, e.name);
    schemas.push({
      name: e.name.slice(0, -SCHEMA_SUFFIX.length),
      file,
      schema: JSON.parse(await readFile(file, 'utf8')),
    });
  }
  return schemas;
}

export { rel };
