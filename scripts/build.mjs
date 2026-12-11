#!/usr/bin/env node
// Builds the static data bundle into dist/:
//   v1/portfolio.json, v1/<name>.json, v1/manifest.json, llms.txt,
//   assets/<path>.<hash>.<ext>, static/<stable path>, schemas/v1/*, _headers
import { createHash } from 'node:crypto';
import {
  access,
  copyFile,
  cp,
  mkdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {
  ASSETS_DIR,
  DIST_DIR,
  GENERATED_DIR,
  SCHEMA_DIR,
  SCHEMA_VERSION,
  SCHEMA_VERSION_DIR,
  STABLE_ASSET_PREFIXES,
  cdnBaseUrl,
  resumeSource,
} from './lib/config.mjs';
import { sortDate } from './lib/dates.mjs';
import { ROOT, listFiles, toPosix } from './lib/fs.mjs';
import { renderLlms } from './lib/llms.mjs';
import { buildResume } from './lib/resume.mjs';
import { report, validateContent } from './lib/validate-content.mjs';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function setPointer(target, pointer, value) {
  const keys = pointer
    .split('/')
    .slice(1)
    .map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
  const last = keys.pop();
  const parent = keys.reduce((node, key) => node[key], target);
  parent[last] = value;
}

function compareItems(a, b) {
  const oa = a.order ?? Infinity;
  const ob = b.order ?? Infinity;
  if (oa !== ob) return oa - ob;
  const da = sortDate(a);
  const db = sortDate(b);
  if (da !== db) return da < db ? 1 : -1;
  return a.id.localeCompare(b.id);
}

const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );

// With overlay, generated/<path> replaces assets/<path> when both exist.
async function publishAssets(baseUrl, { overlay = false } = {}) {
  const map = {};
  for (const source of await listFiles(ASSETS_DIR)) {
    const rel = toPosix(path.relative(ASSETS_DIR, source));
    const generated = path.join(GENERATED_DIR, rel);
    const file = overlay && (await exists(generated)) ? generated : source;
    const hash = sha256(await readFile(file)).slice(0, 8);
    const ext = path.extname(rel);
    const hashedRel = `${rel.slice(0, -ext.length)}.${hash}${ext}`;

    const hashedOut = path.join(DIST_DIR, 'assets', hashedRel);
    await mkdir(path.dirname(hashedOut), { recursive: true });
    await copyFile(file, hashedOut);
    map[rel] = `${baseUrl}/assets/${hashedRel}`;

    if (STABLE_ASSET_PREFIXES.some((p) => rel.startsWith(p))) {
      const stableOut = path.join(DIST_DIR, 'static', rel);
      await mkdir(path.dirname(stableOut), { recursive: true });
      await copyFile(file, stableOut);
    }
  }
  return map;
}

function assembleData(units, documents, assetUrls) {
  const byUnit = new Map(units.map((u) => [u.name, []]));
  for (const doc of documents) {
    const { $schema: _schema, ...data } = structuredClone(doc.data);
    for (const [pointer, assetPath] of doc.assetRefs) {
      setPointer(data, pointer, assetUrls[assetPath]);
    }
    byUnit.get(doc.unit.name).push(data);
  }

  const data = {};
  for (const unit of units) {
    const items = byUnit.get(unit.name);
    data[unit.name] =
      unit.kind === 'singleton' ? items[0] : items.sort(compareItems);
  }
  return data;
}

const HEADERS = `/*
  Access-Control-Allow-Origin: *
  X-Content-Type-Options: nosniff

/${SCHEMA_VERSION_DIR}/*
  Cache-Control: public, max-age=300, must-revalidate

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/static/*
  Cache-Control: public, max-age=3600

/schemas/*
  Cache-Control: public, max-age=3600

/llms.txt
  Cache-Control: public, max-age=3600
  Content-Type: text/plain; charset=utf-8
`;

const REDIRECTS = `/ /${SCHEMA_VERSION_DIR}/manifest.json 302
`;

async function writeJson(rel, value) {
  const file = path.join(DIST_DIR, rel);
  await mkdir(path.dirname(file), { recursive: true });
  const body = JSON.stringify(value);
  await writeFile(file, body);
  return body;
}

async function main() {
  const result = await validateContent();
  report(result);
  if (result.errors.length) process.exit(1);

  const baseUrl = cdnBaseUrl();
  const resume = resumeSource();
  if (resume === 'generated') await buildResume(result.documents);
  const { version } = JSON.parse(
    await readFile(path.join(ROOT, 'package.json'), 'utf8'),
  );

  await rm(DIST_DIR, { recursive: true, force: true });
  await mkdir(DIST_DIR, { recursive: true });

  const assetUrls = await publishAssets(baseUrl, {
    overlay: resume === 'generated',
  });
  const data = assembleData(result.units, result.documents, assetUrls);

  const vdir = SCHEMA_VERSION_DIR;
  const portfolioBody = await writeJson(`${vdir}/portfolio.json`, {
    schemaVersion: SCHEMA_VERSION,
    ...data,
  });

  const collections = {};
  for (const unit of result.units) {
    const body = await writeJson(`${vdir}/${unit.name}.json`, {
      schemaVersion: SCHEMA_VERSION,
      data: data[unit.name],
    });
    collections[unit.name] = {
      kind: unit.kind,
      count: unit.kind === 'singleton' ? 1 : data[unit.name].length,
      hash: sha256(body),
      url: `${baseUrl}/${vdir}/${unit.name}.json`,
    };
  }

  await writeJson(`${vdir}/manifest.json`, {
    schemaVersion: SCHEMA_VERSION,
    version,
    hash: sha256(portfolioBody),
    generatedAt: new Date().toISOString(),
    baseUrl,
    portfolio: `${baseUrl}/${vdir}/portfolio.json`,
    llms: `${baseUrl}/llms.txt`,
    collections,
    assets: assetUrls,
  });

  await writeFile(
    path.join(DIST_DIR, 'llms.txt'),
    renderLlms(data, { baseUrl }),
  );
  await cp(SCHEMA_DIR, path.join(DIST_DIR, 'schemas', vdir), {
    recursive: true,
  });
  await writeFile(path.join(DIST_DIR, '_headers'), HEADERS);
  await writeFile(path.join(DIST_DIR, '_redirects'), REDIRECTS);

  console.log(
    `built dist/ (${Object.keys(collections).length} units, ${Object.keys(assetUrls).length} assets, resume ${resume}, hash ${sha256(portfolioBody).slice(0, 12)})`,
  );
}

await main();
