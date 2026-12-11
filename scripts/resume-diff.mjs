#!/usr/bin/env node
// Compares generated/documents/resume.pdf with tests/fixtures/resume.reference.pdf.
// Usage: node scripts/resume-diff.mjs [--no-build] [--out <dir>]
// Requires poppler-utils (pdfinfo, pdftotext, pdftoppm). Fails only when a
// PDF does not have the page count set in content/resume.json; text and
// position deltas are reported for review.
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GENERATED_DIR } from './lib/config.mjs';
import { ROOT, toPosix } from './lib/fs.mjs';
import { RESUME_PDF, buildResume } from './lib/resume.mjs';
import { report, validateContent } from './lib/validate-content.mjs';

const run = promisify(execFile);
const REFERENCE_PDF = path.join(
  ROOT,
  'tests',
  'fixtures',
  'resume.reference.pdf',
);
const MOVE_TOLERANCE = 1; // pt
const SECTIONS = [
  'EDUCATION',
  'TECHNICAL SKILLS',
  'EXPERIENCE',
  'KEY DEVELOPMENT PROJECTS',
  'ACHIEVEMENTS',
  'LEADERSHIP',
  'LICENSE AND CERTIFICATIONS',
];

const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
const OUT_DIR = path.resolve(
  outArg !== -1 ? args[outArg + 1] : path.join(GENERATED_DIR, 'resume-diff'),
);
const rel = (p) => toPosix(path.relative(ROOT, p)) || '.';

async function pageCount(pdf) {
  const { stdout } = await run('pdfinfo', [pdf]);
  return Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1]);
}

const unescape = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

const attrs = (tag) =>
  Object.fromEntries(
    [...tag.matchAll(/(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, Number(v)]),
  );

// Visual rows: pdftotext lines merged when they overlap vertically, so raised
// superscripts and right-aligned dates join their row.
async function rows(pdf) {
  const { stdout } = await run('pdftotext', ['-bbox-layout', pdf, '-'], {
    maxBuffer: 32 * 1024 * 1024,
  });
  const result = [];
  const pages = stdout.split(/<page /).slice(1);
  pages.forEach((pageXml, index) => {
    const lines = [];
    for (const [, lineTag, inner] of pageXml.matchAll(
      /<line ([^>]*)>([\s\S]*?)<\/line>/g,
    )) {
      const words = [...inner.matchAll(/<word ([^>]*)>([^<]*)<\/word>/g)].map(
        ([, tag, text]) => ({ ...attrs(tag), text: unescape(text) }),
      );
      lines.push({ ...attrs(lineTag), words });
    }
    const merged = [];
    for (const line of lines.sort((a, b) => a.yMax - b.yMax)) {
      const target = merged.find((r) => {
        const overlap =
          Math.min(r.yMax, line.yMax) - Math.max(r.yMin, line.yMin);
        const smaller = Math.min(r.yMax - r.yMin, line.yMax - line.yMin);
        return overlap > smaller * 0.5;
      });
      if (target) {
        target.words.push(...line.words);
        target.yMin = Math.min(target.yMin, line.yMin);
        target.yMax = Math.max(target.yMax, line.yMax);
        target.xMin = Math.min(target.xMin, line.xMin);
        target.xMax = Math.max(target.xMax, line.xMax);
        target.baseline = Math.max(target.baseline, line.yMax);
      } else {
        merged.push({ ...line, baseline: line.yMax });
      }
    }
    for (const row of merged.sort((a, b) => a.baseline - b.baseline)) {
      const words = row.words.sort((a, b) => a.xMin - b.xMin);
      let text = '';
      words.forEach((w, i) => {
        const gap = i ? w.xMin - words[i - 1].xMax : Infinity;
        text += (i && gap > 1 ? ' ' : '') + w.text;
      });
      result.push({
        page: index + 1,
        y: +row.baseline.toFixed(2),
        x: +row.xMin.toFixed(2),
        xMax: +row.xMax.toFixed(2),
        text: text.replace(/\s+/g, ' ').trim(),
      });
    }
  });
  return result;
}

// Longest common subsequence on row text; unmatched runs become changes.
function align(a, b) {
  const dp = Array.from(
    { length: a.length + 1 },
    () => new Uint16Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] =
        a[i].text === b[j].text
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i].text === b[j].text) {
      ops.push({ type: 'same', ref: a[i++], gen: b[j++] });
    } else if (
      j < b.length &&
      (i === a.length || dp[i][j + 1] >= dp[i + 1][j])
    ) {
      ops.push({ type: 'added', gen: b[j++] });
    } else {
      ops.push({ type: 'removed', ref: a[i++] });
    }
  }
  return ops;
}

const at = (r) => `p${r.page} y=${r.y.toFixed(1)}`;

async function render(pdf, prefix) {
  await run('pdftoppm', ['-png', '-r', '150', pdf, path.join(OUT_DIR, prefix)]);
}

async function main() {
  const result = await validateContent();
  if (result.errors.length) {
    report(result);
    process.exit(1);
  }
  const resume = result.documents.find((d) => d.unit.name === 'resume').data;
  if (!args.includes('--no-build')) await buildResume(result.documents);

  const failures = [];
  const counts = {};
  for (const [name, pdf] of [
    ['reference', REFERENCE_PDF],
    ['generated', RESUME_PDF],
  ]) {
    counts[name] = await pageCount(pdf);
    const ok = counts[name] === resume.pages;
    console.log(
      `${ok ? 'ok   ' : 'error'} ${name}: ${counts[name]} page(s) (${rel(pdf)})`,
    );
    if (!ok)
      failures.push(
        `${name} has ${counts[name]} pages, expected ${resume.pages}`,
      );
  }

  const [refRows, genRows] = await Promise.all([
    rows(REFERENCE_PDF),
    rows(RESUME_PDF),
  ]);
  const ops = align(refRows, genRows);
  const same = ops.filter((o) => o.type === 'same');
  const moved = same
    .map((o) => ({
      text: o.ref.text,
      ref: at(o.ref),
      gen: at(o.gen),
      dy: +(o.gen.page === o.ref.page ? o.gen.y - o.ref.y : NaN).toFixed(2),
      dx: +(o.gen.x - o.ref.x).toFixed(2),
      pageChanged: o.gen.page !== o.ref.page,
    }))
    .filter(
      (m) =>
        m.pageChanged ||
        Math.abs(m.dy) > MOVE_TOLERANCE ||
        Math.abs(m.dx) > MOVE_TOLERANCE,
    );
  const changes = ops.filter((o) => o.type !== 'same');

  const sections = SECTIONS.map((title) => {
    const ref = refRows.find((r) => r.text === title);
    const gen = genRows.find((r) => r.text === title);
    return {
      title,
      ref: ref ? at(ref) : null,
      gen: gen ? at(gen) : null,
      dy:
        ref && gen && ref.page === gen.page
          ? +(gen.y - ref.y).toFixed(2)
          : null,
    };
  });

  const dys = same
    .filter((o) => o.ref.page === o.gen.page)
    .map((o) => Math.abs(o.gen.y - o.ref.y));
  const summary = {
    pages: counts,
    rows: { reference: refRows.length, generated: genRows.length },
    identicalText: same.length,
    removed: changes.filter((o) => o.type === 'removed').length,
    added: changes.filter((o) => o.type === 'added').length,
    moved: moved.length,
    maxAbsDy: +Math.max(0, ...dys).toFixed(2),
    meanAbsDy: +(dys.reduce((s, d) => s + d, 0) / (dys.length || 1)).toFixed(2),
  };

  console.log('\nsections (baseline y, reference -> generated)');
  for (const s of sections) {
    console.log(
      `  ${s.title.padEnd(28)} ${s.ref ?? '-'} -> ${s.gen ?? '-'}${s.dy === null ? '' : ` (dy ${s.dy})`}`,
    );
  }
  console.log('\ntext changes');
  if (!changes.length) console.log('  none');
  for (const o of changes) {
    if (o.type === 'removed') console.log(`  - ${at(o.ref)}  ${o.ref.text}`);
    else console.log(`  + ${at(o.gen)}  ${o.gen.text}`);
  }
  console.log(`\nrows moved more than ${MOVE_TOLERANCE}pt: ${moved.length}`);
  for (const m of moved) {
    console.log(
      `  ${m.ref} -> ${m.gen}${m.pageChanged ? ' (page)' : ` dy ${m.dy} dx ${m.dx}`}  ${m.text.slice(0, 60)}`,
    );
  }

  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });
  await Promise.all([
    render(REFERENCE_PDF, 'reference-page'),
    render(RESUME_PDF, 'generated-page'),
  ]);
  await writeFile(
    path.join(OUT_DIR, 'report.json'),
    `${JSON.stringify({ summary, sections, changes, moved }, null, 2)}\n`,
  );

  console.log(`\nsummary ${JSON.stringify(summary)}`);
  console.log(`wrote ${rel(OUT_DIR)}/ (report.json, 150 dpi PNGs)`);
  if (failures.length) {
    for (const f of failures) console.error(`error ${f}`);
    process.exit(1);
  }
}

await main();
