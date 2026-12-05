import { CalendarMode, Language } from '../types/hotel';

const ETHIOPIAN_MONTHS_AM = [
  'መስከረም',
  'ጥቅምት',
  'ኅዳር',
  'ታኅሣሥ',
  'ጥር',
  'የካቲት',
  'መጋቢት',
  'ሚያዝያ',
  'ግንቦት',
  'ሰኔ',
  'ሐምሌ',
  'ነሐሴ',
  'ጳጉሜ',
];

const ETHIOPIAN_MONTHS_EN = [
  'Meskerem',
  'Tikimt',
  'Hidar',
  'Tahsas',
  'Tir',
  'Yekatit',
  'Megabit',
  'Miyazya',
  'Ginbot',
  'Sene',
  'Hamle',
  'Nehase',
  'Pagume',
];

const GREGORIAN_MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export interface EthiopianDate {
  year: number;
  month: number; // 1..13
  day: number;   // 1..30 (1..6 for Pagume)
}

/**
 * Converts a Gregorian YYYY-MM-DD date string to Julian Day Number (JDN),
 * then to the Ethiopian Calendar (Ge'ez / E.C.).
 */
export function toEthiopianDate(isoDate: string): EthiopianDate {
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) {
    return { year: 2019, month: 1, day: 1 };
  }
  const [gYear, gMonth, gDay] = parts;

  // Gregorian to JDN
  const a = Math.floor((14 - gMonth) / 12);
  const y = gYear + 4800 - a;
  const m = gMonth + 12 * a - 3;
  const jdn =
    gDay +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045;

  // JDN to Ethiopian Calendar (Epoch JDN = 1724220 -> 8-29-8 AD, Offset = 1723856)
  const jdOffset = 1723856;
  const r = (jdn - jdOffset) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);

  const eYear =
    4 * Math.floor((jdn - jdOffset) / 1461) +
    Math.floor(r / 365) -
    Math.floor(r / 1460);
  const eMonth = Math.floor(n / 30) + 1;
  const eDay = (n % 30) + 1;

  return {
    year: eYear,
    month: eMonth,
    day: eDay,
  };
}

export function formatGregorianDate(isoDate: string): string {
  const clean = isoDate.slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return `${GREGORIAN_MONTHS_SHORT[m - 1]} ${String(d).padStart(2, '0')}, ${y}`;
}

export function formatEthiopianDate(isoDate: string, lang: Language = 'en'): string {
  const et = toEthiopianDate(isoDate);
  const monthNames = lang === 'am' ? ETHIOPIAN_MONTHS_AM : ETHIOPIAN_MONTHS_EN;
  const monthName = monthNames[et.month - 1] ?? ETHIOPIAN_MONTHS_EN[0];
  const suffix = lang === 'am' ? 'ዓ.ም' : 'E.C.';
  return `${monthName} ${et.day}, ${et.year} ${suffix}`;
}

export function formatDisplayDate(
  isoDate: string,
  mode: CalendarMode = 'dual',
  lang: Language = 'en'
): string {
  if (!isoDate) return '—';
  if (mode === 'gregorian') return formatGregorianDate(isoDate);
  if (mode === 'ethiopian') return formatEthiopianDate(isoDate, lang);
  return `${formatGregorianDate(isoDate)} · ${formatEthiopianDate(isoDate, lang)}`;
}

export function formatETB(amount: number, showDecimals = true): string {
  const value = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat('en-ET', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(value);
  return `${formatted} ETB`;
}

export function getTodayISO(): string {
  // Using local system date formatted YYYY-MM-DD
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatMonthLabel(monthKey: string, mode: CalendarMode, lang: Language): string {
  // monthKey: YYYY-MM
  const sampleDate = `${monthKey}-15`;
  const [y, m] = monthKey.split('-').map(Number);
  const gLabel = `${GREGORIAN_MONTHS_SHORT[(m || 1) - 1]} ${y}`;
  if (mode === 'gregorian') return gLabel;
  const et = toEthiopianDate(sampleDate);
  const monthNames = lang === 'am' ? ETHIOPIAN_MONTHS_AM : ETHIOPIAN_MONTHS_EN;
  const etLabel = `${monthNames[et.month - 1]} ${et.year}`;
  if (mode === 'ethiopian') return etLabel;
  return `${gLabel} / ${etLabel}`;
}
