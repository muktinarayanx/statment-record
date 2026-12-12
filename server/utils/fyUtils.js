/**
 * Financial Year, Month abbreviation, and PDF Numbering formatting utilities.
 */

export const MONTH_ABBRS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

/**
 * Detect Indian Financial Year (April 1 - March 31) from an ISO date string (YYYY-MM-DD).
 * Example: "2026-12-12" -> "2026/2027"; "2027-02-15" -> "2026/2027".
 */
export function detectFinancialYear(dateStr) {
  const parsed = parseISODateParts(dateStr);
  if (!parsed) {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    return m >= 4 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
  }
  const { year, month } = parsed;
  return month >= 4 ? `${year}/${year + 1}` : `${year - 1}/${year}`;
}

/**
 * Get 3-letter month abbreviation from an ISO date string (YYYY-MM-DD).
 */
export function getMonthAbbr(dateStr) {
  const parsed = parseISODateParts(dateStr);
  if (!parsed) {
    return MONTH_ABBRS[new Date().getMonth()];
  }
  return MONTH_ABBRS[parsed.month - 1];
}

/**
 * Parse YYYY-MM-DD safely without timezone shift.
 */
export function parseISODateParts(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * Normalize Financial Year string to a consistent form when possible.
 * Accepts "2026/2027", "2026-2027", "2026-27", or custom strings.
 */
export function normalizeFinancialYear(fy) {
  if (!fy || typeof fy !== 'string') return detectFinancialYear();
  const trimmed = fy.trim();
  const fullMatch = /^(\d{4})\s*[-/]\s*(\d{4})$/.exec(trimmed);
  if (fullMatch) {
    return `${fullMatch[1]}/${fullMatch[2]}`;
  }
  const shortMatch = /^(\d{4})\s*[-/]\s*(\d{2})$/.exec(trimmed);
  if (shortMatch) {
    const startYear = Number(shortMatch[1]);
    const endSuffix = Number(shortMatch[2]);
    const century = Math.floor(startYear / 100) * 100;
    return `${startYear}/${century + endSuffix}`;
  }
  return trimmed;
}

/**
 * Format sequence integer into zero-padded 2+ digit string: 4 -> "04", 12 -> "12", 105 -> "105".
 */
export function formatSequence(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return String(n).padStart(2, '0');
}

/**
 * Derive the YYYY segment for PDF Number from Financial Year and prefix style.
 * Styles:
 *  - 'fy_start': "2026/2027" -> "2026" (produces "2026/Feb/08" matching prompt example)
 *  - 'fy_full':  "2026/2027" -> "2026/2027" (produces "2026/2027/Feb/08")
 *  - 'fy_dash':  "2026/2027" -> "2026-27" (produces "2026-27/Feb/08")
 */
export function formatFyPrefix(financialYear, style = 'fy_start') {
  const fy = String(financialYear || '').trim();
  const match = /^(\d{4})\s*[-/]\s*(\d{4})$/.exec(fy);
  if (!match) return fy || String(new Date().getFullYear());
  const [, startYear, endYear] = match;
  if (style === 'fy_full') return `${startYear}/${endYear}`;
  if (style === 'fy_dash') return `${startYear}-${endYear.slice(-2)}`;
  return startYear;
}

/**
 * Build full PDF number string in YYYY/MM/XX format.
 */
export function formatPdfNumber(financialYear, monthAbbr, seqNum, prefixStyle = 'fy_start') {
  const fyPart = formatFyPrefix(financialYear, prefixStyle);
  const monthPart = MONTH_ABBRS.includes(monthAbbr) ? monthAbbr : getMonthAbbr();
  const seqPart = formatSequence(seqNum);
  return `${fyPart}/${monthPart}/${seqPart}`;
}

/**
 * Format ISO date (YYYY-MM-DD) to DD MMM YYYY (e.g., 12 Dec 2026).
 */
export function formatDisplayDate(dateStr) {
  const parsed = parseISODateParts(dateStr);
  if (!parsed) return dateStr || '';
  const dd = String(parsed.day).padStart(2, '0');
  const mmm = MONTH_ABBRS[parsed.month - 1];
  return `${dd} ${mmm} ${parsed.year}`;
}

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
