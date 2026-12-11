import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GENERATED_DIR } from './config.mjs';
import { displayDate } from './dates.mjs';
import { ROOT } from './fs.mjs';

const run = promisify(execFile);

export const TYPST_VERSION = '0.15.1';
export const RESUME_DATA = path.join(GENERATED_DIR, 'resume-data.json');
export const RESUME_PDF = path.join(GENERATED_DIR, 'documents', 'resume.pdf');
export const RESUME_TEMPLATE = path.join(ROOT, 'templates', 'resume.typ');
export const FONTS_DIR = path.join(ROOT, 'fonts');

// Used when neither SOURCE_DATE_EPOCH nor a git commit time is available.
const FALLBACK_EPOCH = '1764547200';

const CATEGORY_LABELS = { cybersecurity: 'Cyber Security' };

const words = (slug) =>
  slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

const sentence = (slug) => slug.charAt(0).toUpperCase() + slug.slice(1);

function ordinal(n) {
  const tens = n % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? 'th'
      : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
  return `${n}${suffix}`;
}

const displayUrl = (url) =>
  url
    .replace(/^https:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');

const dateOf = (item, override) => override.displayDate ?? displayDate(item);

function headerRows(profile, header) {
  const contacts = {
    location: { text: profile.location },
    phone: {
      text: header.phone ?? profile.phone,
      url: profile.phone && `tel:${profile.phone}`,
    },
    email: { text: profile.email, url: `mailto:${profile.email}` },
    website: profile.website && {
      text: displayUrl(profile.website),
      url: profile.website,
    },
  };
  for (const link of profile.links) {
    contacts[link.type] = { text: displayUrl(link.url), url: link.url };
  }
  return header.contactRows.map((row) => row.map((key) => contacts[key]));
}

const sections = {
  education: (e, o) => ({
    institution: e.institution,
    date: dateOf(e, o),
    degree: e.degree,
    bullets: o.honors ?? e.honors ?? [],
  }),

  experience: (e, o) => ({
    role: o.role ?? e.role,
    date: dateOf(e, o),
    subtitle: o.hideCompany
      ? null
      : [e.company, ...(e.location ? [sentence(e.type), e.location] : [])].join(
          ' · ',
        ),
    bullets: e.description ?? [],
  }),

  projects: (p, o) => ({
    title: p.title,
    technologies: (o.technologies ?? p.technologies).join(', '),
    bullets: o.bullets ?? p.details ?? [],
  }),

  awards: (a, o) => {
    const rank = a.participants
      ? `Placed ${ordinal(a.placement)}/${a.participants}`
      : a.title;
    const category = CATEGORY_LABELS[a.category] ?? words(a.category);
    return {
      headline: o.headline ?? `${rank}, ${a.event}`,
      detail: `${o.detail ?? a.organizer} (${category})`,
      date: dateOf(a, o),
    };
  },

  leadership: (l, o) => ({
    role: o.role ?? l.role,
    organization: o.organization ?? l.organization,
    date: dateOf(l, o),
    bullets: [o.description ?? l.description].filter(Boolean),
  }),

  certifications: (c, o) => ({
    name: [o.prefix, o.name ?? c.name].filter(Boolean).join(' '),
    date: dateOf(c, o),
  }),
};

/**
 * Resolves content/resume.json against the validated canonical documents into
 * the flat, pre-formatted data that templates/resume.typ renders.
 */
export function resolveResume(documents) {
  const byUnit = new Map();
  for (const doc of documents) {
    if (!byUnit.has(doc.unit.name)) byUnit.set(doc.unit.name, new Map());
    byUnit.get(doc.unit.name).set(doc.data.id ?? doc.unit.name, doc.data);
  }
  const resume = byUnit.get('resume')?.get('resume');
  const profile = byUnit.get('profile')?.get('profile');
  if (!resume || !profile) throw new Error('content/resume.json is missing');

  const data = {
    pages: resume.pages,
    title: `${profile.name} - Resume`,
    header: { name: profile.name, rows: headerRows(profile, resume.header) },
    skills: resume.skills.map((row) => ({
      label: row.label,
      text: row.skills.join(', '),
    })),
  };
  for (const [name, render] of Object.entries(sections)) {
    data[name] = resume[name].map(({ ref, override = {} }) =>
      render(byUnit.get(name).get(ref), override),
    );
  }
  return data;
}

async function sourceDateEpoch() {
  if (process.env.SOURCE_DATE_EPOCH) return process.env.SOURCE_DATE_EPOCH;
  try {
    const { stdout } = await run('git', ['log', '-1', '--format=%ct'], {
      cwd: ROOT,
    });
    if (/^\d+$/.test(stdout.trim())) return stdout.trim();
  } catch {
    // Not a git checkout; fall through.
  }
  return FALLBACK_EPOCH;
}

/** Writes generated/resume-data.json and compiles generated/documents/resume.pdf. */
export async function buildResume(documents) {
  const typst = process.env.TYPST_BIN || 'typst';
  const { stdout } = await run(typst, ['--version']).catch(() => {
    throw new Error(
      `typst not found; install Typst ${TYPST_VERSION} or set TYPST_BIN`,
    );
  });
  if (stdout.split(/\s+/)[1] !== TYPST_VERSION) {
    console.warn(`warn  expected typst ${TYPST_VERSION}, got ${stdout.trim()}`);
  }

  const data = resolveResume(documents);
  await mkdir(path.dirname(RESUME_PDF), { recursive: true });
  await writeFile(RESUME_DATA, `${JSON.stringify(data, null, 2)}\n`);

  const epoch = await sourceDateEpoch();
  await run(
    typst,
    [
      'compile',
      '--root',
      ROOT,
      '--font-path',
      FONTS_DIR,
      '--ignore-system-fonts',
      '--input',
      `data=/${path.relative(ROOT, RESUME_DATA).split(path.sep).join('/')}`,
      RESUME_TEMPLATE,
      RESUME_PDF,
    ],
    { env: { ...process.env, SOURCE_DATE_EPOCH: epoch } },
  ).catch((err) => {
    throw new Error(
      `typst compile failed\n${err.stderr?.trim() || err.message}`,
    );
  });
  return { data, pdf: RESUME_PDF, epoch };
}
