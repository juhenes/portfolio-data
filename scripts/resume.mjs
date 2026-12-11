#!/usr/bin/env node
// Builds generated/documents/resume.pdf from content/resume.json via Typst.
import path from 'node:path';
import { ROOT } from './lib/fs.mjs';
import { buildResume } from './lib/resume.mjs';
import { report, validateContent } from './lib/validate-content.mjs';

const result = await validateContent();
report(result);
if (result.errors.length) process.exit(1);

try {
  const { pdf, epoch } = await buildResume(result.documents);
  console.log(`built ${path.relative(ROOT, pdf)} (SOURCE_DATE_EPOCH=${epoch})`);
} catch (err) {
  console.error(`error ${err.message}`);
  process.exit(1);
}
