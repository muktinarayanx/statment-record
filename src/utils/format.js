export const MONTH_ABBRS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

export const PAYMENT_MODES = ['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other'];

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function detectFinancialYear(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr || '');
  if (!m) {
    const now = new Date();
    const y = now.getFullYear();
    const mo = now.getMonth() + 1;
    return mo >= 4 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  return month >= 4 ? `${year}/${year + 1}` : `${year - 1}/${year}`;
}

export function getMonthAbbr(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr || '');
  if (!m) return MONTH_ABBRS[new Date().getMonth()];
  return MONTH_ABBRS[Number(m[2]) - 1] || MONTH_ABBRS[0];
}

export function formatINR(amount) {
  const num = Number(amount) || 0;
  const abs = Math.abs(num);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(abs);
  return num < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

export function formatDisplayDate(dateStr) {
  if (!dateStr) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!m) return dateStr;
  return `${m[3]} ${MONTH_ABBRS[Number(m[2]) - 1]} ${m[1]}`;
}

export function formatDateTime(isoStr) {
  if (!isoStr) return '—';
  try {
    return new Date(isoStr).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return isoStr;
  }
}

export function roundMoney(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function formatPreviewPdfNumber(financialYear, monthAbbr, seqNum, prefixStyle = 'fy_start') {
  const fy = String(financialYear || '').trim();
  const match = /^(\d{4})\s*[-/]\s*(\d{4})$/.exec(fy);
  let fyPart = fy || String(new Date().getFullYear());
  if (match) {
    if (prefixStyle === 'fy_full') fyPart = `${match[1]}/${match[2]}`;
    else if (prefixStyle === 'fy_dash') fyPart = `${match[1]}-${match[2].slice(-2)}`;
    else fyPart = match[1];
  }
  const seq = String(Math.max(1, Math.floor(Number(seqNum) || 1))).padStart(2, '0');
  return `${fyPart}/${monthAbbr}/${seq}`;
}
