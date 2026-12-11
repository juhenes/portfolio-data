const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatYearMonth(value) {
  if (!value) return '';
  const [year, month] = value.split('-');
  return `${MONTHS[Number(month) - 1]} ${year}`;
}

/** Human-readable date for any item, preferring its displayDate override. */
export function displayDate(item) {
  if (item.displayDate) return item.displayDate;
  if ('startDate' in item) {
    const start = formatYearMonth(item.startDate);
    if (item.endDate === null) return `${start} – Present`;
    const end = formatYearMonth(item.endDate);
    return start === end ? start : `${start} – ${end}`;
  }
  return formatYearMonth(item.date);
}

const ONGOING = '9999-99';
const UNKNOWN = '0000-00';

// Latest 4-digit year in a displayDate, as YYYY-12 ("AY 2023–2024" -> "2024-12").
function displayYearKey(item) {
  const years = String(item.displayDate ?? '').match(/\b(?:19|20)\d{2}\b/g);
  return years ? `${Math.max(...years.map(Number))}-12` : UNKNOWN;
}

const desc = (a, b) => (a === b ? 0 : a < b ? 1 : -1);
const orderOf = (item) =>
  Number.isFinite(item.order) ? item.order : Number.POSITIVE_INFINITY;
const tieBreak = (a, b) => orderOf(a) - orderOf(b) || a.id.localeCompare(b.id);

const byRange = (a, b) =>
  desc(a.endDate ?? ONGOING, b.endDate ?? ONGOING) ||
  desc(a.startDate ?? UNKNOWN, b.startDate ?? UNKNOWN) ||
  tieBreak(a, b);

const byDate = (a, b) =>
  desc(a.date ?? displayYearKey(a), b.date ?? displayYearKey(b)) ||
  tieBreak(a, b);

/**
 * Comparator for a collection: newest-first for dated items (ranges by
 * endDate then startDate, ongoing first; single dates by date or the latest
 * year in displayDate), explicit order for undated items; ties fall back to
 * order, then id.
 */
export function collectionComparator(items) {
  if (items.some((item) => 'startDate' in item)) return byRange;
  if (items.some((item) => 'date' in item)) return byDate;
  return tieBreak;
}
