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

const RESUME_SECTIONS = [
  'education',
  'experience',
  'projects',
  'awards',
  'leadership',
  'certifications',
];
const CONTACT_KEYS = ['location', 'phone', 'email', 'website'];
const digits = (value) => value.replace(/\D/g, '');

// Cross-document checks for content/resume.json: every ref must name an entry
// in the same-named collection, refs are unique per section, and skills and
// contact keys must exist in canonical content.
function checkResume(documents) {
  const resumeDoc = documents.find((d) => d.unit.name === 'resume');
  if (!resumeDoc) return [];
  const label = rel(resumeDoc.file);
  const resume = resumeDoc.data;
  const issues = [];
  const ids = (unit) =>
    new Set(
      documents.filter((d) => d.unit.name === unit).map((d) => d.data.id),
    );

  for (const section of RESUME_SECTIONS) {
    const known = ids(section);
    const seen = new Set();
    resume[section].forEach(({ ref }, i) => {
      const at = `/${section}/${i}/ref`;
      if (!known.has(ref)) {
        issues.push(`${at}: "${ref}" not found in content/${section}/`);
      }
      if (seen.has(ref)) issues.push(`${at}: duplicate ref "${ref}"`);
      seen.add(ref);
    });
  }

  const skills = new Set(
    documents
      .filter((d) => d.unit.name === 'skills')
      .flatMap((d) => d.data.skills),
  );
  resume.skills.forEach((row, i) =>
    row.skills.forEach((skill, j) => {
      if (!skills.has(skill)) {
        issues.push(
          `/skills/${i}/skills/${j}: "${skill}" not found in content/skills/`,
        );
      }
    }),
  );

  const profile = documents.find((d) => d.unit.name === 'profile')?.data;
  if (profile) {
    const contacts = new Set([
      ...CONTACT_KEYS.filter((k) => profile[k]),
      ...profile.links.map((l) => l.type),
    ]);
    resume.header.contactRows.forEach((row, i) =>
      row.forEach((key, j) => {
        if (!contacts.has(key)) {
          issues.push(
            `/header/contactRows/${i}/${j}: "${key}" is not a profile contact or link type`,
          );
        }
      }),
    );
    const { phone } = resume.header;
    if (phone && digits(phone) !== digits(profile.phone ?? '')) {
      issues.push(`/header/phone: "${phone}" does not match profile.phone`);
    }
  }

  const walk = (value, at) => {
    if (typeof value === 'string') {
      if (value.split('**').length % 2 === 0) {
        issues.push(`${at}: unbalanced ** bold markers`);
      }
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, `${at}/${k}`);
    }
  };
  walk(resume, '');

  return issues.map((msg) => `${label} ${msg}`);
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

  errors.push(...checkResume(documents));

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
