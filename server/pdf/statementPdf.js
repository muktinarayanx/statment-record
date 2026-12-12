import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { amountToIndianWords, formatINR, roundMoney } from '../utils/indianCurrency.js';
import { formatDisplayDate } from '../utils/fyUtils.js';

const require = createRequire(import.meta.url);

export const PDF_THEMES = {
  navy: {
    name: 'Navy Blue',
    primary: '#1B365D',
    accent: '#2B5B84',
    lightBg: '#F1F5F9',
    softBg: '#F8FAFC',
    border: '#CBD5E1',
    text: '#0F172A',
    muted: '#475569',
    badgeText: '#FFFFFF',
    debitText: '#991B1B',
    creditText: '#166534'
  },
  green: {
    name: 'Dark Green',
    primary: '#14452F',
    accent: '#1E6B47',
    lightBg: '#ECFDF5',
    softBg: '#F6FEF9',
    border: '#A7F3D0',
    text: '#062E1B',
    muted: '#3F6251',
    badgeText: '#FFFFFF',
    debitText: '#991B1B',
    creditText: '#14532D'
  },
  black_gold: {
    name: 'Black & Gold',
    primary: '#18181B',
    accent: '#B48327',
    lightBg: '#FEFCE8',
    softBg: '#FAFAF9',
    border: '#E5D3A3',
    text: '#18181B',
    muted: '#52525B',
    badgeText: '#FDE68A',
    debitText: '#991B1B',
    creditText: '#166534'
  }
};

function resolveFonts() {
  const candidates = [
    {
      regular: 'C:/Windows/Fonts/segoeui.ttf',
      bold: 'C:/Windows/Fonts/segoeuib.ttf',
      italic: 'C:/Windows/Fonts/segoeuii.ttf',
      supportsRupee: true
    },
    {
      regular: 'C:/Windows/Fonts/arial.ttf',
      bold: 'C:/Windows/Fonts/arialbd.ttf',
      italic: 'C:/Windows/Fonts/ariali.ttf',
      supportsRupee: true
    }
  ];

  try {
    const dejavuDir = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
    candidates.push({
      regular: path.join(dejavuDir, 'DejaVuSans.ttf'),
      bold: path.join(dejavuDir, 'DejaVuSans-Bold.ttf'),
      italic: path.join(dejavuDir, 'DejaVuSans-Oblique.ttf'),
      supportsRupee: true
    });
  } catch {
    // ignore if package not installed
  }

  for (const c of candidates) {
    if (fs.existsSync(c.regular) && fs.existsSync(c.bold)) {
      return {
        regular: c.regular,
        bold: c.bold,
        italic: fs.existsSync(c.italic) ? c.italic : c.regular,
        supportsRupee: true
      };
    }
  }
  return {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    supportsRupee: false
  };
}

/**
 * Compute ledger rows & summary for a party given optional date range [dateFrom, dateTo].
 */
export function buildStatementLedgerData(partyData, { dateFrom = '', dateTo = '', statementDate = '' } = {}) {
  const rawOpening = roundMoney(partyData.opening_balance || 0);
  const manualDue = roundMoney(partyData.manual_amount_due || 0);

  // Build normalized debit entries
  const debitEntries = (partyData.charges || []).map((c) => ({
    type: 'debit',
    id: `chg-${c.id}`,
    date: c.charge_date,
    particulars: c.reference_number
      ? `${c.description} (Ref: ${c.reference_number})`
      : c.description,
    debit: roundMoney(c.amount),
    credit: 0,
    sortOrder: 1
  }));

  if (manualDue !== 0) {
    const baseDate = dateTo || statementDate || partyData.statement_date || new Date().toISOString().slice(0, 10);
    debitEntries.push({
      type: 'debit',
      id: 'manual-due',
      date: baseDate,
      particulars: debitEntries.length > 0
        ? 'Additional Charges / Balance Due Till Date'
        : 'Amount Due / Charges Till Date',
      debit: manualDue,
      credit: 0,
      sortOrder: 1
    });
  }

  // Build normalized credit entries (payments)
  const creditEntries = (partyData.payments || []).map((p) => {
    const details = [];
    if (p.description) details.push(p.description);
    else details.push('Payment Received');
    const modeParts = [`Mode: ${p.payment_mode}`];
    if (p.reference_number) modeParts.push(`Ref: ${p.reference_number}`);
    return {
      type: 'credit',
      id: `pay-${p.id}`,
      date: p.payment_date,
      particulars: `${details.join(' ')} (${modeParts.join(', ')})`,
      debit: 0,
      credit: roundMoney(p.amount_paid),
      sortOrder: 2
    };
  });

  const allEntries = [...debitEntries, ...creditEntries].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id.localeCompare(b.id);
  });

  // Apply optional date range: entries before dateFrom roll into Opening Balance; entries after dateTo are excluded
  let openingBalance = rawOpening;
  const periodEntries = [];

  for (const entry of allEntries) {
    if (dateFrom && entry.date < dateFrom) {
      openingBalance = roundMoney(openingBalance + entry.debit - entry.credit);
    } else if (dateTo && entry.date > dateTo) {
      // outside upper bound
      continue;
    } else {
      periodEntries.push(entry);
    }
  }

  let runningBalance = openingBalance;
  let totalDue = 0;
  let totalPaid = 0;

  const rows = periodEntries.map((entry) => {
    totalDue = roundMoney(totalDue + entry.debit);
    totalPaid = roundMoney(totalPaid + entry.credit);
    runningBalance = roundMoney(runningBalance + entry.debit - entry.credit);
    return {
      ...entry,
      balance: runningBalance
    };
  });

  const closingBalance = roundMoney(openingBalance + totalDue - totalPaid);

  return {
    openingBalance,
    totalDue,
    totalPaid,
    closingBalance,
    rows
  };
}

/**
 * Generate an A4 multi-page corporate Party Account Statement PDF and write it to outputPath.
 */
export async function generateStatementPdf({
  outputPath,
  company,
  party,
  ledger,
  pdfNumber,
  statementDate,
  financialYear,
  dateFrom = '',
  dateTo = '',
  themeKey = 'navy',
  includePaymentHistory = true,
  includeBankDetails = true,
  includeSignatureStamp = true,
  customRemarks = ''
}) {
  const theme = PDF_THEMES[themeKey] || PDF_THEMES.navy;
  const fonts = resolveFonts();
  const money = (v) => {
    const s = formatINR(v, fonts.supportsRupee);
    return fonts.supportsRupee ? s : `Rs. ${s}`;
  };

  const dir = path.dirname(outputPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      // Keep bottom margin at 0 so PDFKit never triggers implicit overflow pages during footer/text drawing;
      // pagination is strictly controlled by bottomLimit below.
      margins: { top: 26, bottom: 0, left: 32, right: 32 },
      bufferPages: true,
      info: {
        Title: `Party Account Statement - ${pdfNumber}`,
        Author: company.company_name || 'Party Ledger System',
        Subject: `Account Statement for ${party.name}`,
        Creator: 'Party Ledger & Dues Statement Generator'
      }
    });

    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    if (fonts.supportsRupee) {
      doc.registerFont('Regular', fonts.regular);
      doc.registerFont('Bold', fonts.bold);
      doc.registerFont('Italic', fonts.italic);
    } else {
      doc.registerFont('Regular', 'Helvetica');
      doc.registerFont('Bold', 'Helvetica-Bold');
      doc.registerFont('Italic', 'Helvetica-Oblique');
    }

    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const leftX = 32;
    const rightX = pageWidth - 32;
    const contentWidth = rightX - leftX;
    const bottomLimit = pageHeight - 36;

    // Top accent bar
    doc.rect(0, 0, pageWidth, 6).fill(theme.primary);

    let y = 18;

    // --- HEADER: Company Logo & Info (left) + Document Badge & Metadata (right) ---
    const logoWidth = 54;
    let companyTextX = leftX;
    let headerTextMaxW = 315;

    if (company.logo_path && fs.existsSync(company.logo_path)) {
      try {
        doc.image(company.logo_path, leftX, y, { fit: [48, 48], align: 'left', valign: 'top' });
        companyTextX = leftX + logoWidth + 2;
        headerTextMaxW = 260;
      } catch {
        // Ignore invalid/corrupt logo silently so PDF still generates cleanly
      }
    }

    const companyName = company.company_name || 'Business Accounting';
    doc.font('Bold').fontSize(14).fillColor(theme.primary)
      .text(companyName, companyTextX, y, { width: headerTextMaxW });
    let leftHeaderBottom = doc.y + 1;

    doc.font('Regular').fontSize(8).fillColor(theme.muted);
    if (company.address) {
      doc.text(company.address, companyTextX, leftHeaderBottom, { width: headerTextMaxW });
      leftHeaderBottom = doc.y + 1;
    }
    const contactBits = [];
    if (company.phone) contactBits.push(`Ph: ${company.phone}`);
    if (company.email) contactBits.push(`Email: ${company.email}`);
    if (contactBits.length > 0) {
      doc.text(contactBits.join('  |  '), companyTextX, leftHeaderBottom, { width: headerTextMaxW });
      leftHeaderBottom = doc.y + 1;
    }
    if (company.gstin) {
      doc.font('Bold').fontSize(8).fillColor(theme.text)
        .text(`GSTIN: ${company.gstin}`, companyTextX, leftHeaderBottom, { width: headerTextMaxW });
      leftHeaderBottom = doc.y + 1;
    }

    // Right side: Document Title + PDF Number + Date
    const metaBoxW = 192;
    const metaBoxX = rightX - metaBoxW;
    doc.roundedRect(metaBoxX, y, metaBoxW, 21, 4).fill(theme.primary);
    doc.font('Bold').fontSize(10).fillColor(theme.badgeText)
      .text('PARTY ACCOUNT STATEMENT', metaBoxX + 6, y + 5, { width: metaBoxW - 12, align: 'center', lineBreak: false });

    const metaBodyY = y + 24;
    const metaRows = [
      ['Statement No:', pdfNumber],
      ['Statement Date:', formatDisplayDate(statementDate)],
      ['Financial Year:', financialYear]
    ];
    if (dateFrom || dateTo) {
      const rangeStr = `${dateFrom ? formatDisplayDate(dateFrom) : 'Start'} to ${dateTo ? formatDisplayDate(dateTo) : 'Date'}`;
      metaRows.push(['Period:', rangeStr]);
    }
    const metaBoxH = metaRows.length * 12 + 8;
    doc.roundedRect(metaBoxX, metaBodyY, metaBoxW, metaBoxH, 4)
      .fillAndStroke(theme.softBg, theme.border);

    let my = metaBodyY + 4;
    for (const [label, val] of metaRows) {
      doc.font('Regular').fontSize(7.6).fillColor(theme.muted)
        .text(label, metaBoxX + 7, my, { width: 70, lineBreak: false });
      doc.font('Bold').fontSize(7.8).fillColor(theme.text)
        .text(String(val || ''), metaBoxX + 78, my, { width: metaBoxW - 85, align: 'right', lineBreak: false });
      my += 12;
    }

    y = Math.max(leftHeaderBottom, metaBodyY + metaBoxH) + 8;
    doc.moveTo(leftX, y).lineTo(rightX, y).lineWidth(0.75).strokeColor(theme.border).stroke();
    y += 7;

    // --- PARTY DETAILS CARD ---
    const partyCardStartY = y;
    let partyInnerY = partyCardStartY + 18;
    doc.font('Bold').fontSize(10).fillColor(theme.text);
    const partyNameH = doc.heightOfString(party.name || '', { width: contentWidth - 20 });
    partyInnerY += partyNameH + 1;

    doc.font('Regular').fontSize(8);
    if (party.address) {
      partyInnerY += doc.heightOfString(party.address, { width: contentWidth - 20 }) + 1;
    }
    const partyContactLine = [];
    if (party.contact_number) partyContactLine.push(`Contact: ${party.contact_number}`);
    if (party.gstin) partyContactLine.push(`GSTIN: ${party.gstin}`);
    if (partyContactLine.length > 0) {
      partyInnerY += 11;
    }
    const partyCardH = Math.max(44, partyInnerY - partyCardStartY + 6);

    doc.roundedRect(leftX, partyCardStartY, contentWidth, partyCardH, 4)
      .fillAndStroke(theme.softBg, theme.border);
    doc.rect(leftX, partyCardStartY, 4, partyCardH).fill(theme.accent);

    let py = partyCardStartY + 6;
    doc.font('Bold').fontSize(7).fillColor(theme.accent)
      .text('BILL TO / PARTY DETAILS', leftX + 12, py, { lineBreak: false });
    py += 10;
    doc.font('Bold').fontSize(10).fillColor(theme.text)
      .text(party.name || '', leftX + 12, py, { width: contentWidth - 24 });
    py = doc.y + 1;
    if (party.address) {
      doc.font('Regular').fontSize(8).fillColor(theme.muted)
        .text(party.address, leftX + 12, py, { width: contentWidth - 24 });
      py = doc.y + 1;
    }
    if (partyContactLine.length > 0) {
      doc.font('Regular').fontSize(8).fillColor(theme.text)
        .text(partyContactLine.join('    |    '), leftX + 12, py, { width: contentWidth - 24 });
    }

    y = partyCardStartY + partyCardH + 8;

    // --- 4 FINANCIAL SUMMARY BOXES ---
    const gap = 8;
    const boxW = (contentWidth - gap * 3) / 4;
    const boxH = 42;
    const summaryBoxes = [
      { label: 'OPENING BALANCE', value: money(ledger.openingBalance), prominent: false },
      { label: 'TOTAL AMOUNT DUE', value: money(ledger.totalDue), prominent: false },
      { label: 'TOTAL AMOUNT PAID', value: money(ledger.totalPaid), prominent: false },
      { label: 'CLOSING OUTSTANDING', value: money(ledger.closingBalance), prominent: true }
    ];

    summaryBoxes.forEach((box, idx) => {
      const bx = leftX + idx * (boxW + gap);
      if (box.prominent) {
        doc.roundedRect(bx, y, boxW, boxH, 4).fill(theme.primary);
        doc.font('Bold').fontSize(6.8).fillColor(theme.badgeText)
          .text(box.label, bx + 8, y + 7, { width: boxW - 16, lineBreak: false });
        doc.font('Bold').fontSize(11).fillColor('#FFFFFF')
          .text(box.value, bx + 8, y + 20, { width: boxW - 16, lineBreak: false });
      } else {
        doc.roundedRect(bx, y, boxW, boxH, 4).fillAndStroke('#FFFFFF', theme.border);
        doc.font('Bold').fontSize(6.8).fillColor(theme.muted)
          .text(box.label, bx + 8, y + 7, { width: boxW - 16, lineBreak: false });
        doc.font('Bold').fontSize(10).fillColor(theme.text)
          .text(box.value, bx + 8, y + 21, { width: boxW - 16, lineBreak: false });
      }
    });

    y += boxH + 10;

    // --- TRANSACTION DETAILS TABLE ---
    doc.font('Bold').fontSize(9).fillColor(theme.primary)
      .text('TRANSACTION DETAILS', leftX, y, { lineBreak: false });
    y += 12;

    const colWidths = {
      date: 62,
      particulars: contentWidth - (62 + 74 + 74 + 82),
      debit: 74,
      credit: 74,
      balance: 82
    };

    const colX = {
      date: leftX,
      particulars: leftX + colWidths.date,
      debit: leftX + colWidths.date + colWidths.particulars,
      credit: leftX + colWidths.date + colWidths.particulars + colWidths.debit,
      balance: leftX + colWidths.date + colWidths.particulars + colWidths.debit + colWidths.credit
    };

    const drawTableHeader = (startY) => {
      const h = 19;
      doc.rect(leftX, startY, contentWidth, h).fill(theme.primary);
      doc.font('Bold').fontSize(7.6).fillColor('#FFFFFF');
      doc.text('Date', colX.date + 5, startY + 5.5, { width: colWidths.date - 8, lineBreak: false });
      doc.text('Particulars', colX.particulars + 5, startY + 5.5, { width: colWidths.particulars - 8, lineBreak: false });
      doc.text('Debit', colX.debit + 4, startY + 5.5, { width: colWidths.debit - 9, align: 'right', lineBreak: false });
      doc.text('Credit', colX.credit + 4, startY + 5.5, { width: colWidths.credit - 9, align: 'right', lineBreak: false });
      doc.text('Balance', colX.balance + 4, startY + 5.5, { width: colWidths.balance - 9, align: 'right', lineBreak: false });
      return startY + h;
    };

    const ensurePageSpace = (neededHeight, withTableHeader = false) => {
      if (y + neededHeight > bottomLimit) {
        doc.addPage();
        doc.rect(0, 0, pageWidth, 5).fill(theme.primary);
        doc.font('Bold').fontSize(8).fillColor(theme.primary)
          .text(`${companyName} — Statement ${pdfNumber} (${party.name})`, leftX, 14, { width: contentWidth - 100, lineBreak: false });
        doc.font('Regular').fontSize(7.5).fillColor(theme.muted)
          .text(formatDisplayDate(statementDate), rightX - 90, 14, { width: 90, align: 'right', lineBreak: false });
        doc.moveTo(leftX, 27).lineTo(rightX, 27).lineWidth(0.5).strokeColor(theme.border).stroke();
        y = 33;
        if (withTableHeader) {
          y = drawTableHeader(y);
        }
      }
    };

    const drawTableRow = ({ dateText, particularsText, debitText, creditText, balanceText, isZebra = false, isOpening = false, isTotal = false }) => {
      doc.font(isTotal || isOpening ? 'Bold' : 'Regular').fontSize(7.6);
      const partHeight = doc.heightOfString(particularsText || '', { width: colWidths.particulars - 10 });
      const rowH = Math.max(16, partHeight + 6);

      ensurePageSpace(rowH, true);

      if (isTotal) {
        doc.rect(leftX, y, contentWidth, rowH).fill(theme.lightBg);
      } else if (isOpening) {
        doc.rect(leftX, y, contentWidth, rowH).fill(theme.softBg);
      } else if (isZebra) {
        doc.rect(leftX, y, contentWidth, rowH).fill('#F8FAFC');
      }

      doc.moveTo(leftX, y + rowH).lineTo(rightX, y + rowH).lineWidth(0.5).strokeColor(theme.border).stroke();

      const textY = y + 3.5;
      doc.font(isTotal || isOpening ? 'Bold' : 'Regular').fontSize(7.6).fillColor(theme.text);
      doc.text(dateText || '', colX.date + 5, textY, { width: colWidths.date - 8, lineBreak: false });
      doc.text(particularsText || '', colX.particulars + 5, textY, { width: colWidths.particulars - 10 });

      if (debitText && debitText !== '—') {
        doc.fillColor(isTotal ? theme.text : theme.debitText);
      } else {
        doc.fillColor(theme.muted);
      }
      doc.text(debitText || '—', colX.debit + 4, textY, { width: colWidths.debit - 9, align: 'right', lineBreak: false });

      if (creditText && creditText !== '—') {
        doc.fillColor(isTotal ? theme.text : theme.creditText);
      } else {
        doc.fillColor(theme.muted);
      }
      doc.text(creditText || '—', colX.credit + 4, textY, { width: colWidths.credit - 9, align: 'right', lineBreak: false });

      doc.font('Bold').fillColor(theme.text)
        .text(balanceText || '', colX.balance + 4, textY, { width: colWidths.balance - 9, align: 'right', lineBreak: false });

      y += rowH;
    };

    y = drawTableHeader(y);

    // 1. Opening Balance row (always shown separately)
    drawTableRow({
      dateText: dateFrom ? formatDisplayDate(dateFrom) : 'Opening',
      particularsText: 'Opening Outstanding Balance',
      debitText: '—',
      creditText: '—',
      balanceText: money(ledger.openingBalance),
      isOpening: true
    });

    // 2. Chronological rows (filter out itemized payments if includePaymentHistory === false)
    const displayRows = includePaymentHistory
      ? ledger.rows
      : ledger.rows.filter((r) => r.type !== 'credit');

    displayRows.forEach((row, index) => {
      drawTableRow({
        dateText: formatDisplayDate(row.date),
        particularsText: row.particulars,
        debitText: row.debit > 0 ? money(row.debit) : '—',
        creditText: row.credit > 0 ? money(row.credit) : '—',
        balanceText: money(row.balance),
        isZebra: index % 2 === 1
      });
    });

    if (!includePaymentHistory && ledger.totalPaid > 0) {
      drawTableRow({
        dateText: 'Summary',
        particularsText: 'Total Payments Received (Itemized payment history excluded per statement options)',
        debitText: '—',
        creditText: money(ledger.totalPaid),
        balanceText: money(ledger.closingBalance),
        isZebra: displayRows.length % 2 === 1
      });
    }

    // 3. Totals & Final Outstanding Balance row
    drawTableRow({
      dateText: 'Total',
      particularsText: 'Total Debit / Total Credit / Final Outstanding Balance',
      debitText: money(ledger.totalDue),
      creditText: money(ledger.totalPaid),
      balanceText: money(ledger.closingBalance),
      isTotal: true
    });

    y += 8;

    // --- AMOUNT IN WORDS ---
    const wordsText = amountToIndianWords(ledger.closingBalance);
    doc.font('Bold').fontSize(8);
    const wordsH = Math.max(25, doc.heightOfString(wordsText, { width: contentWidth - 16 }) + 16);
    ensurePageSpace(wordsH + 6);

    doc.roundedRect(leftX, y, contentWidth, wordsH, 4)
      .fillAndStroke(theme.lightBg, theme.border);
    doc.font('Bold').fontSize(7).fillColor(theme.accent)
      .text('CLOSING OUTSTANDING AMOUNT IN WORDS (INDIAN RUPEES)', leftX + 8, y + 4.5, { lineBreak: false });
    doc.font('Bold').fontSize(8.2).fillColor(theme.text)
      .text(wordsText, leftX + 8, y + 14, { width: contentWidth - 16 });
    y += wordsH + 7;

    // --- CUSTOM REMARKS ---
    if (customRemarks && customRemarks.trim()) {
      doc.font('Regular').fontSize(7.8);
      const remH = Math.max(24, doc.heightOfString(customRemarks.trim(), { width: contentWidth - 16 }) + 16);
      ensurePageSpace(remH + 6);
      doc.roundedRect(leftX, y, contentWidth, remH, 4).fillAndStroke('#FFFFFF', theme.border);
      doc.font('Bold').fontSize(7).fillColor(theme.accent).text('REMARKS / NOTE', leftX + 8, y + 4.5, { lineBreak: false });
      doc.font('Regular').fontSize(7.8).fillColor(theme.text)
        .text(customRemarks.trim(), leftX + 8, y + 14, { width: contentWidth - 16 });
      y += remH + 7;
    }

    // --- ANCHORED BOTTOM FOOTER SECTION (Bank Details, Terms, Signature/Stamp, Notes) ---
    const hasBankInfo = includeBankDetails && (
      company.bank_name || company.account_number || company.ifsc_code || company.upi_id
    );
    const hasPayInstr = Boolean(company.payment_instructions && company.payment_instructions.trim());

    const twoCol = hasBankInfo && hasPayInstr;
    const colW = twoCol ? (contentWidth - 8) / 2 : contentWidth;

    let bankLines = [];
    if (hasBankInfo) {
      if (company.account_name) bankLines.push(`A/C Name: ${company.account_name}`);
      if (company.bank_name) bankLines.push(`Bank: ${company.bank_name}${company.branch ? ` (${company.branch})` : ''}`);
      if (company.account_number) bankLines.push(`A/C No.: ${company.account_number}`);
      if (company.ifsc_code) bankLines.push(`IFSC: ${company.ifsc_code}`);
      if (company.upi_id) bankLines.push(`UPI ID: ${company.upi_id}`);
    }

    let secH = 0;
    let bankSectionH = 0;
    if (hasBankInfo || hasPayInstr) {
      doc.font('Regular').fontSize(7.5);
      const bankH = hasBankInfo ? (bankLines.length * 10 + 20) : 0;
      const instrH = hasPayInstr
        ? (doc.heightOfString(company.payment_instructions.trim(), { width: colW - 16 }) + 20)
        : 0;
      secH = Math.max(bankH, instrH, 38);
      bankSectionH = secH + 7;
    }

    const tcText = company.terms_conditions ? company.terms_conditions.trim() : '';
    let tcH = 0;
    let termsSectionH = 0;
    if (tcText) {
      doc.font('Regular').fontSize(7.2);
      const tcTextH = doc.heightOfString(tcText, { width: contentWidth });
      tcH = tcTextH + 14;
      termsSectionH = tcH + 4;
    }

    const sigSectionH = includeSignatureStamp ? 61 : 0;
    const noteText = 'This statement is issued for your records and reconciliation. Kindly verify the transactions and inform us of any discrepancies.';
    doc.font('Italic').fontSize(7.5);
    const noteH = doc.heightOfString(noteText, { width: contentWidth - 16 }) + 12;
    const legalNoteText = 'Note: NOT VALID FOR LEGAL PURPOSE';
    const legalNoteH = 14;

    const totalFooterBlockH = bankSectionH + termsSectionH + sigSectionH + noteH + 6 + legalNoteH;
    const footerAnchorBottom = pageHeight - 33;

    // Ensure the entire footer section fits together cleanly; move to next page if needed
    ensurePageSpace(totalFooterBlockH + 8);
    // Anchor the footer section to the bottom of the final page even when extra space is available
    if (footerAnchorBottom - totalFooterBlockH > y) {
      y = footerAnchorBottom - totalFooterBlockH;
    }

    if (hasBankInfo || hasPayInstr) {
      if (hasBankInfo) {
        doc.roundedRect(leftX, y, colW, secH, 4).fillAndStroke(theme.softBg, theme.border);
        doc.font('Bold').fontSize(7).fillColor(theme.accent).text('COMPANY BANK DETAILS', leftX + 8, y + 5, { lineBreak: false });
        let by = y + 15.5;
        doc.font('Regular').fontSize(7.5).fillColor(theme.text);
        for (const line of bankLines) {
          doc.text(line, leftX + 8, by, { width: colW - 16, lineBreak: false });
          by += 10;
        }
      }

      if (hasPayInstr) {
        const ix = twoCol ? leftX + colW + 8 : leftX;
        doc.roundedRect(ix, y, colW, secH, 4).fillAndStroke(theme.softBg, theme.border);
        doc.font('Bold').fontSize(7).fillColor(theme.accent).text('PAYMENT INSTRUCTIONS', ix + 8, y + 5, { lineBreak: false });
        doc.font('Regular').fontSize(7.5).fillColor(theme.text)
          .text(company.payment_instructions.trim(), ix + 8, y + 15.5, { width: colW - 16 });
      }

      y += bankSectionH;
    }

    if (tcText) {
      doc.font('Bold').fontSize(7).fillColor(theme.muted).text('TERMS & CONDITIONS', leftX, y, { lineBreak: false });
      doc.font('Regular').fontSize(7.2).fillColor(theme.muted)
        .text(tcText, leftX, y + 9.5, { width: contentWidth });
      y += termsSectionH;
    }

    if (includeSignatureStamp) {
      const sigBoxW = 168;
      const stampX = leftX;
      const sigX = rightX - sigBoxW;

      // Company Stamp Box (left)
      doc.roundedRect(stampX, y, sigBoxW, 54, 4).lineWidth(0.75).dash(3, { space: 2 }).strokeColor(theme.border).stroke();
      doc.undash();
      if (company.stamp_path && fs.existsSync(company.stamp_path)) {
        try {
          doc.image(company.stamp_path, stampX + 44, y + 4, { fit: [80, 34], align: 'center', valign: 'center' });
        } catch { /* ignore */ }
      }
      doc.font('Bold').fontSize(7.2).fillColor(theme.muted)
        .text(company.stamp_label || 'Company Stamp / Seal', stampX + 8, y + 41, { width: sigBoxW - 16, align: 'center', lineBreak: false });

      // Authorized Signature Box (right)
      doc.roundedRect(sigX, y, sigBoxW, 54, 4).lineWidth(0.75).strokeColor(theme.border).stroke();
      doc.font('Bold').fontSize(7.2).fillColor(theme.primary)
        .text(`For ${companyName}`, sigX + 8, y + 5, { width: sigBoxW - 16, align: 'center', lineBreak: false });
      if (company.signature_path && fs.existsSync(company.signature_path)) {
        try {
          doc.image(company.signature_path, sigX + 34, y + 14, { fit: [100, 24], align: 'center', valign: 'center' });
        } catch { /* ignore */ }
      }
      doc.moveTo(sigX + 18, y + 39).lineTo(sigX + sigBoxW - 18, y + 39).lineWidth(0.5).strokeColor(theme.muted).stroke();
      doc.font('Bold').fontSize(7.2).fillColor(theme.text)
        .text(company.signature_label || 'Authorized Signatory', sigX + 8, y + 42, { width: sigBoxW - 16, align: 'center', lineBreak: false });

      y += sigSectionH;
    }

    // Closing note
    doc.roundedRect(leftX, y, contentWidth, noteH, 4).fillAndStroke(theme.lightBg, theme.border);
    doc.font('Italic').fontSize(7.5).fillColor(theme.primary)
      .text(noteText, leftX + 8, y + 5, { width: contentWidth - 16, align: 'center' });
    y += noteH + 6;

    // Legal disclaimer note in red
    doc.font('Bold').fontSize(8.5).fillColor('#DC2626')
      .text(legalNoteText, leftX, y, { width: contentWidth, align: 'center', lineBreak: false });

    // --- PAGE FOOTERS ON ALL PAGES ---
    const range = doc.bufferedPageRange();
    const totalPages = range.count;
    const generatedAtStr = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    for (let i = range.start; i < range.start + totalPages; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      const footerY = pageHeight - 24;
      doc.moveTo(leftX, footerY - 5).lineTo(rightX, footerY - 5).lineWidth(0.5).strokeColor(theme.border).stroke();
      doc.font('Regular').fontSize(7.2).fillColor(theme.muted)
        .text(`Generated on ${generatedAtStr}  |  Statement No: ${pdfNumber}`, leftX, footerY, {
          width: contentWidth - 90,
          lineBreak: false
        });
      doc.font('Bold').fontSize(7.2).fillColor(theme.primary)
        .text(`Page ${i + 1} of ${totalPages}`, rightX - 80, footerY, {
          width: 80,
          align: 'right',
          lineBreak: false
        });
    }

    doc.end();
    stream.on('finish', () => resolve({ outputPath, totalPages }));
    stream.on('error', reject);
  });
}
