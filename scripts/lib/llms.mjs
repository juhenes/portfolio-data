import { displayDate } from './dates.mjs';

const titleCase = (name) =>
  name
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

const list = (items) => items.map((i) => `- ${i}`);
const withDate = (text, item) => {
  const date = displayDate(item);
  return date ? `${text} (${date})` : text;
};

// Section renderers keyed by content name. Anything without a renderer falls
// back to `renderGeneric`, so new collections appear in llms.txt automatically.
const renderers = {
  education: (items) =>
    items.flatMap((e) => [
      `### ${e.institution}`,
      withDate(e.degree, e),
      ...list(e.honors ?? []),
      '',
    ]),

  experience: (items) =>
    items.flatMap((e) => [
      `### ${e.role} — ${e.company}`,
      `${displayDate(e)} · ${e.type}`,
      ...list(e.description ?? []),
      e.technologies?.length
        ? `Technologies: ${e.technologies.join(', ')}`
        : null,
      '',
    ]),

  projects: (items) =>
    items.flatMap((p) => [
      `### ${p.title}`,
      `${p.role} · ${displayDate(p)}`,
      p.summary,
      ...list(p.details ?? []),
      `Technologies: ${p.technologies.join(', ')}`,
      ...(p.links ?? []).map((l) => `[${l.label ?? l.type}](${l.url})`),
      '',
    ]),

  skills: (items) =>
    items.flatMap((s) => [`### ${s.category}`, s.skills.join(', '), '']),

  awards: (items) =>
    list(
      items.map((a) =>
        withDate(
          `${a.event} — ${a.displayRank ?? a.title} (${a.organizer})`,
          a,
        ),
      ),
    ),

  certifications: (items) =>
    list(
      items.map((c) => {
        const rating = c.rating ? ` — Rating: ${c.rating.value}` : '';
        return withDate(`${c.name} — ${c.issuer}${rating}`, c);
      }),
    ),

  leadership: (items) =>
    items.flatMap((l) => [
      `### ${l.role} — ${l.organization}`,
      displayDate(l),
      l.description ?? null,
      '',
    ]),
};

function renderGeneric(items) {
  return list(
    items.map((item) =>
      withDate(
        item.title ?? item.name ?? item.role ?? item.category ?? item.id,
        item,
      ),
    ),
  );
}

// Units that are not portfolio content (resume is a selector over other units).
const SKIP = new Set(['resume']);

// Preferred reading order; unknown collections are appended alphabetically.
const SECTION_ORDER = [
  'education',
  'experience',
  'projects',
  'skills',
  'awards',
  'certifications',
  'leadership',
];

function renderProfile(profile) {
  const lines = [
    `# ${profile.name}`,
    '',
    `> ${profile.title}`,
    '',
    profile.summary,
    '',
  ];
  const location = [profile.location, profile.country]
    .filter(Boolean)
    .join(', ');
  lines.push('## About', '', `Location: ${location}`);
  if (profile.email) lines.push(`Email: ${profile.email}`);
  if (profile.resume) lines.push(`Resume: ${profile.resume}`);
  lines.push('');
  if (profile.honors?.length)
    lines.push('## Honors', '', ...list(profile.honors), '');
  if (profile.interests?.length) {
    lines.push('## Areas of Interest', '', ...list(profile.interests), '');
  }
  if (profile.preferredRoles?.length) {
    lines.push(
      '## Preferred Professional Roles',
      '',
      ...list(profile.preferredRoles),
      '',
    );
  }
  const links = [
    ...(profile.website ? [{ label: 'Portfolio', url: profile.website }] : []),
    ...profile.links,
  ];
  lines.push(
    '## Online Profiles',
    '',
    ...list(links.map((l) => `[${l.label ?? l.type}](${l.url})`)),
    '',
  );
  return lines;
}

/**
 * @param {Record<string, object | object[]>} data  built portfolio data
 * @param {{ baseUrl: string }} options
 */
export function renderLlms(data, { baseUrl }) {
  const { profile, ...rest } = data;
  const lines = profile ? renderProfile(profile) : ['# Portfolio', ''];

  const names = Object.keys(rest)
    .filter((name) => !SKIP.has(name))
    .sort((a, b) => {
      const ia = SECTION_ORDER.indexOf(a);
      const ib = SECTION_ORDER.indexOf(b);
      if (ia !== -1 || ib !== -1)
        return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
      return a.localeCompare(b);
    });

  for (const name of names) {
    const value = rest[name];
    const items = Array.isArray(value) ? value : [value];
    if (items.length === 0) continue;
    const render = renderers[name] ?? renderGeneric;
    lines.push(
      `## ${titleCase(name)}`,
      '',
      ...render(items).filter((l) => l !== null),
    );
    if (lines.at(-1) !== '') lines.push('');
  }

  lines.push(
    '## Machine-readable data',
    '',
    `- [Full portfolio JSON](${baseUrl}/v1/portfolio.json)`,
    `- [Manifest](${baseUrl}/v1/manifest.json)`,
    '',
  );
  return lines.join('\n');
}
