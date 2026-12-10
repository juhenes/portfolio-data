import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { ASSETS_DIR } from './config.mjs';
import { discover, loadSchemas, rel } from './discover.mjs';
import { listFiles, toPosix } from './fs.mjs';

const isHttps = (value) => value.startsWith('https://');

function createAjv(schemas) {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    allowUnionTypes: true,
  });
  addFormats(ajv);

  const sink = { refs: null };
  // Marks string values that may be relative asset paths; collects them so
  // the build can verify and rewrite them without knowing field names.
  ajv.addKeyword({
    keyword: 'assetRef',
    schemaType: 'boolean',
    validate(enabled, data, _parentSchema, cxt) {
      if (enabled && sink.refs && typeof data === 'string' && !isHttps(data)) {
        sink.refs.set(cxt.instancePath, data);
      }
      return true;
    },
  });

  for (const { schema } of schemas) ajv.addSchema(schema);
  return { ajv, sink };
}

function formatAjvError(err) {
  const at = err.instancePath || '/';
  if (err.keyword === 'additionalProperties') {
    return `${at}: unknown property "${err.params.additionalProperty}" (put extensions under "meta")`;
  }
  return `${at}: ${err.message}`;
}

// Drop anyOf noise when a more specific branch error exists for the same path.
function dedupeErrors(errors) {
  const seen = new Set();
  return errors
    .filter((e) => e.keyword !== 'anyOf' || errors.length === 1)
    .map(formatAjvError)
    .filter((msg) => (seen.has(msg) ? false : seen.add(msg)));
}

function checkDates(doc) {
  const issues = [];
  const { startDate, endDate } = doc;
  if (
    typeof startDate === 'string' &&
    typeof endDate === 'string' &&
    endDate < startDate
  ) {
    issues.push(`/endDate: ${endDate} is before startDate ${startDate}`);
  }
  return issues;
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Discovers, parses, and validates all content.
 * Returns { units, documents, errors, warnings }, where each document is
 * { unit, file, slug, data, assetRefs: Map<jsonPointer, assetPath> }.
 */
export async function validateContent() {
  const errors = [];
  const warnings = [];
  const { units, errors: discoveryErrors } = await discover();
  errors.push(...discoveryErrors);

  const schemas = await loadSchemas();
  let ajv;
  let sink;
  try {
    ({ ajv, sink } = createAjv(schemas));
  } catch (err) {
    errors.push(`schemas: ${err.message}`);
    return { units, documents: [], errors, warnings };
  }

  const documents = [];
  const referenced = new Set();

  for (const unit of units) {
    const validateFn = ajv.getSchema(
      schemas.find((s) => s.name === unit.name).schema.$id,
    );
    for (const file of unit.files) {
      const label = rel(file);
      const slug = path.basename(file, '.json');
      let data;
      try {
        data = JSON.parse(await readFile(file, 'utf8'));
      } catch (err) {
        errors.push(`${label}: invalid JSON (${err.message})`);
        continue;
      }

      const fileErrors = [];
      sink.refs = new Map();
      if (!validateFn(data))
        fileErrors.push(...dedupeErrors(validateFn.errors));
      const assetRefs = sink.refs;
      sink.refs = null;

      if (unit.kind === 'collection' && data.id !== slug) {
        fileErrors.push(`/id: "${data.id}" must match the file name "${slug}"`);
      }
      fileErrors.push(...checkDates(data));

      for (const [pointer, assetPath] of assetRefs) {
        referenced.add(assetPath);
        if (!(await exists(path.join(ASSETS_DIR, assetPath)))) {
          fileErrors.push(
            `${pointer}: asset "assets/${assetPath}" does not exist`,
          );
        }
      }

      if (fileErrors.length) {
        errors.push(...fileErrors.map((msg) => `${label} ${msg}`));
      } else {
        documents.push({ unit, file, slug, data, assetRefs });
      }
    }
  }

  for (const file of await listFiles(ASSETS_DIR)) {
    const assetPath = toPosix(path.relative(ASSETS_DIR, file));
    if (!referenced.has(assetPath)) {
      warnings.push(`assets/${assetPath}: not referenced by any content`);
    }
  }

  return { units, documents, errors, warnings };
}

export function report({ errors, warnings, documents }) {
  for (const w of warnings) console.warn(`warn  ${w}`);
  for (const e of errors) console.error(`error ${e}`);
  if (errors.length) {
    console.error(`\n${errors.length} error(s); content is invalid.`);
  } else {
    console.log(`ok    ${documents.length} document(s) valid.`);
  }
}
