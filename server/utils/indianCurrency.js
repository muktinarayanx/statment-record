/**
 * Indian Rupee formatting and number-to-words conversion utilities.
 */

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen'
];

const TENS = [
  '', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'
];

function twoDigitsToWords(n) {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  const ten = Math.floor(n / 10);
  const one = n % 10;
  return one ? `${TENS[ten]} ${ONES[one]}` : TENS[ten];
}

function threeDigitsToWords(n) {
  if (n === 0) return '';
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  const parts = [];
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsToWords(rest));
  return parts.join(' ');
}

/**
 * Convert a non-negative integer to Indian numbering words (Crore, Lakh, Thousand, Hundred).
 * Supports amounts above 100 Crore by recursively formatting higher Crore groups.
 */
function integerToIndianWords(num) {
  if (num === 0) return 'Zero';
  const parts = [];

  const crore = Math.floor(num / 10000000);
  let rem = num % 10000000;

  if (crore > 0) {
    if (crore >= 100) {
      parts.push(`${integerToIndianWords(crore)} Crore`);
    } else {
      parts.push(`${twoDigitsToWords(crore)} Crore`);
    }
  }

  const lakh = Math.floor(rem / 100000);
  rem = rem % 100000;
  if (lakh > 0) {
    parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  }

  const thousand = Math.floor(rem / 1000);
  rem = rem % 1000;
  if (thousand > 0) {
    parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  }

  if (rem > 0) {
    parts.push(threeDigitsToWords(rem));
  }

  return parts.join(' ').trim();
}

/**
 * Convert a numeric amount into Indian Rupees in words.
 * Example: 125450.50 -> "Rupees One Lakh Twenty Five Thousand Four Hundred Fifty and Fifty Paise Only"
 */
export function amountToIndianWords(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 'Rupees Zero Only';

  const isNegative = num < 0;
  const abs = Math.abs(num);
  // Round to nearest paisa using integer paise arithmetic to avoid floating point drift
  const totalPaise = Math.round(abs * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;

  const rupeeWords = integerToIndianWords(rupees);
  let result = isNegative
    ? `Minus Rupees ${rupeeWords}`
    : `Rupees ${rupeeWords}`;

  if (paise > 0) {
    result += ` and ${twoDigitsToWords(paise)} Paise`;
  }

  return `${result} Only`;
}

/**
 * Format number as Indian Rupee string (e.g., "₹1,25,450.00").
 */
export function formatINR(amount, includeSymbol = true) {
  const num = Number(amount) || 0;
  const abs = Math.abs(num);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(abs);
  const sign = num < 0 ? '-' : '';
  return includeSymbol ? `${sign}₹${formatted}` : `${sign}${formatted}`;
}

/**
 * Round monetary amount to 2 decimal places safely.
 */
export function roundMoney(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
