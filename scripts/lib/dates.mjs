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

/** Sort key used for "most recent first" ordering. */
export const sortDate = (item) =>
  item.endDate === null ? '9999-12' : (item.startDate ?? item.date ?? '');
