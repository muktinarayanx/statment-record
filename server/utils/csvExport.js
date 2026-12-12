import ExcelJS from 'exceljs';
import { buildStatementLedgerData } from '../pdf/statementPdf.js';
import { formatDisplayDate } from './fyUtils.js';

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Generate a CSV string of a party's complete ledger & payment history.
 */
export function generatePartyLedgerCsv(partyData) {
  const ledger = buildStatementLedgerData(partyData);
  const lines = [];

  lines.push(['Party Account Ledger', partyData.name].map(csvEscape).join(','));
  lines.push(['GSTIN', partyData.gstin || '-', 'Contact', partyData.contact_number || '-', 'Financial Year', partyData.financial_year].map(csvEscape).join(','));
  lines.push(['Opening Balance', ledger.openingBalance.toFixed(2), 'Total Due', ledger.totalDue.toFixed(2), 'Total Paid', ledger.totalPaid.toFixed(2), 'Remaining Outstanding', ledger.closingBalance.toFixed(2)].map(csvEscape).join(','));
  lines.push('');
  lines.push(['Date', 'Type', 'Particulars', 'Debit (INR)', 'Credit (INR)', 'Running Balance (INR)'].map(csvEscape).join(','));
  lines.push(['Opening', 'Opening', 'Opening Outstanding Balance', '0.00', '0.00', ledger.openingBalance.toFixed(2)].map(csvEscape).join(','));

  for (const r of ledger.rows) {
    lines.push([
      r.date,
      r.type === 'debit' ? 'Charge / Due' : 'Payment',
      r.particulars,
      r.debit.toFixed(2),
      r.credit.toFixed(2),
      r.balance.toFixed(2)
    ].map(csvEscape).join(','));
  }

  lines.push(['Total', 'Summary', 'Closing Outstanding Balance', ledger.totalDue.toFixed(2), ledger.totalPaid.toFixed(2), ledger.closingBalance.toFixed(2)].map(csvEscape).join(','));
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Generate a multi-sheet formatted Excel (.xlsx) Buffer for a party ledger.
 */
export async function generatePartyLedgerExcel(partyData, company = {}) {
  const ledger = buildStatementLedgerData(partyData);
  const wb = new ExcelJS.Workbook();
  wb.creator = company.company_name || 'Party Ledger System';
  wb.created = new Date();

  // Sheet 1: Complete Chronological Ledger
  const ws = wb.addWorksheet('Party Ledger');
  ws.columns = [
    { key: 'date', width: 15 },
    { key: 'type', width: 16 },
    { key: 'particulars', width: 46 },
    { key: 'debit', width: 16 },
    { key: 'credit', width: 16 },
    { key: 'balance', width: 18 }
  ];

  ws.mergeCells('A1:F1');
  const titleCell = ws.getCell('A1');
  titleCell.value = `${company.company_name || 'Party Ledger'} — Account Statement: ${partyData.name}`;
  titleCell.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B365D' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;

  ws.addRow([
    'Address:', partyData.address || '-',
    'Contact:', partyData.contact_number || '-',
    'GSTIN:', partyData.gstin || '-'
  ]);
  ws.addRow([
    'Opening Balance:', ledger.openingBalance,
    'Total Due:', ledger.totalDue,
    'Total Paid:', ledger.totalPaid
  ]);
  ws.addRow(['Remaining Outstanding:', ledger.closingBalance, 'Financial Year:', partyData.financial_year]);
  ws.addRow([]);

  const headerRow = ws.addRow(['Date', 'Entry Type', 'Particulars', 'Debit (₹)', 'Credit (₹)', 'Balance (₹)']);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2B5B84' } };
  });

  const inrFmt = '₹#,##0.00';
  const openRow = ws.addRow(['Opening', 'Opening', 'Opening Outstanding Balance', 0, 0, ledger.openingBalance]);
  openRow.font = { bold: true };
  [4, 5, 6].forEach((c) => { openRow.getCell(c).numFmt = inrFmt; });

  for (const r of ledger.rows) {
    const row = ws.addRow([
      formatDisplayDate(r.date),
      r.type === 'debit' ? 'Charge / Due' : 'Payment',
      r.particulars,
      r.debit,
      r.credit,
      r.balance
    ]);
    [4, 5, 6].forEach((c) => { row.getCell(c).numFmt = inrFmt; });
  }

  const totalRow = ws.addRow([
    'Total', 'Summary', 'Closing Outstanding Balance',
    ledger.totalDue, ledger.totalPaid, ledger.closingBalance
  ]);
  totalRow.font = { bold: true };
  [4, 5, 6].forEach((c) => {
    totalRow.getCell(c).numFmt = inrFmt;
    totalRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  });

  // Sheet 2: Date-Wise Payment History
  const payWs = wb.addWorksheet('Payment History');
  payWs.columns = [
    { key: 'sno', width: 8 },
    { key: 'date', width: 16 },
    { key: 'desc', width: 38 },
    { key: 'amount', width: 16 },
    { key: 'mode', width: 16 },
    { key: 'ref', width: 22 }
  ];
  const pHead = payWs.addRow(['S.No.', 'Payment Date', 'Description', 'Amount Paid (₹)', 'Payment Mode', 'Reference Number']);
  pHead.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  pHead.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B365D' } };
  });

  (partyData.payments || []).forEach((p, i) => {
    const pr = payWs.addRow([
      i + 1,
      formatDisplayDate(p.payment_date),
      p.description || '-',
      Number(p.amount_paid || 0),
      p.payment_mode,
      p.reference_number || '-'
    ]);
    pr.getCell(4).numFmt = inrFmt;
  });

  return wb.xlsx.writeBuffer();
}
