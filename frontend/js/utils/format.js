// Locale-aware formatting with the browser's built-in Intl API.

const MONTHS_KA = [
  'იანვარი',
  'თებერვალი',
  'მარტი',
  'აპრილი',
  'მაისი',
  'ივნისი',
  'ივლისი',
  'აგვისტო',
  'სექტემბერი',
  'ოქტომბერი',
  'ნოემბერი',
  'დეკემბერი',
];

/**
 * Like Intl.DateTimeFormat, but Georgian works everywhere: Chrome has no Georgian month names and
 * writes "2026 M12 24" instead of "24 დეკ 2026".
 * @param {string} language
 * @param {Intl.DateTimeFormatOptions} options
 * @returns {{format: (date: Date) => string}}
 */
export function dateFormat(language, options) {
  if (!language.startsWith('ka')) return new Intl.DateTimeFormat(language, options);
  const parts = new Intl.DateTimeFormat('en-GB', options);
  const month = new Intl.DateTimeFormat('en-GB', { month: 'numeric', timeZone: options.timeZone });
  return {
    format: (date) =>
      parts
        .formatToParts(date)
        .map(({ type, value }) => {
          if (type !== 'month' || /^\d+$/.test(value)) return value;
          const name = MONTHS_KA[Number(month.format(date)) - 1];
          return options.month === 'long' || options.dateStyle === 'long' ? name : name.slice(0, 3);
        })
        .join(''),
  };
}

/**
 * @param {Date} date
 * @param {string} language - Interface language code, e.g. 'en' or 'ka'.
 * @returns {string} e.g. "17:42:05" (24-hour clock, as used in Georgia)
 */
export function formatTime(date, language) {
  return dateFormat(language, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

/**
 * @param {Date} date
 * @param {string} language
 * @returns {string} e.g. "9 Dec 2026, 17:42"
 */
export function formatDateTime(date, language) {
  return dateFormat(language, {
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(date);
}

/**
 * @param {Date} date
 * @param {string} language
 * @returns {string} e.g. "Dec 9, 2026"
 */
export function formatDate(date, language) {
  return dateFormat(language, { dateStyle: 'medium' }).format(date);
}

/**
 * @param {number} bytes
 * @param {string} language
 * @returns {string} e.g. "1.4 MB" or "820 kB"
 */
export function formatFileSize(bytes, language) {
  const megabytes = bytes / (1024 * 1024);
  const [value, unit] = megabytes >= 1 ? [megabytes, 'megabyte'] : [bytes / 1024, 'kilobyte'];
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit,
    maximumFractionDigits: 1,
  }).format(value);
}
