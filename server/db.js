import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectFinancialYear,
  formatPdfNumber,
  getMonthAbbr,
  normalizeFinancialYear,
  todayISO
} from './utils/fyUtils.js';
import { roundMoney } from './utils/indianCurrency.js';

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data');

export function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

/**
 * Initialize SQLite database with WAL mode, foreign keys, and all required tables.
 * Accepts optional custom dataDir for isolated automated tests.
 */
export function createDatabase(dataDir = DEFAULT_DATA_DIR) {
  ensureDir(dataDir);
  const pdfDir = path.join(dataDir, 'pdfs');
  const uploadDir = path.join(dataDir, 'uploads');
  ensureDir(pdfDir);
  ensureDir(uploadDir);

  const dbPath = path.join(dataDir, 'ledger.db');
  const db = new DatabaseSync(dbPath);

  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS company_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_name TEXT NOT NULL DEFAULT 'Your Company Name Pvt. Ltd.',
      address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      gstin TEXT NOT NULL DEFAULT '',
      logo_path TEXT NOT NULL DEFAULT '',
      bank_name TEXT NOT NULL DEFAULT '',
      account_name TEXT NOT NULL DEFAULT '',
      account_number TEXT NOT NULL DEFAULT '',
      ifsc_code TEXT NOT NULL DEFAULT '',
      branch TEXT NOT NULL DEFAULT '',
      upi_id TEXT NOT NULL DEFAULT '',
      payment_instructions TEXT NOT NULL DEFAULT 'Please remit payment via NEFT/RTGS/UPI quoting the Statement PDF Number.',
      terms_conditions TEXT NOT NULL DEFAULT '1. Please report any discrepancy within 7 days of receipt.',
      signature_label TEXT NOT NULL DEFAULT 'Authorized Signatory',
      stamp_label TEXT NOT NULL DEFAULT 'Company Stamp / Seal',
      signature_path TEXT NOT NULL DEFAULT '',
      stamp_path TEXT NOT NULL DEFAULT '',
      default_theme TEXT NOT NULL DEFAULT 'navy',
      pdf_prefix_style TEXT NOT NULL DEFAULT 'fy_start',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      contact_number TEXT NOT NULL DEFAULT '',
      gstin TEXT NOT NULL DEFAULT '',
      opening_balance REAL NOT NULL DEFAULT 0,
      manual_amount_due REAL NOT NULL DEFAULT 0,
      statement_date TEXT NOT NULL DEFAULT '',
      financial_year TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS charges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
      charge_date TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      reference_number TEXT NOT NULL DEFAULT '',
      client_request_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_charges_req_id
      ON charges(client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_charges_party_date
      ON charges(party_id, charge_date);

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
      payment_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      amount_paid REAL NOT NULL,
      payment_mode TEXT NOT NULL CHECK (payment_mode IN ('Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other')),
      reference_number TEXT NOT NULL DEFAULT '',
      client_request_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_req_id
      ON payments(client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_payments_party_date
      ON payments(party_id, payment_date);

    CREATE TABLE IF NOT EXISTS pdf_sequences (
      financial_year TEXT NOT NULL,
      month_abbr TEXT NOT NULL,
      last_seq INTEGER NOT NULL DEFAULT 0,
      last_pdf_number TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (financial_year, month_abbr)
    );

    CREATE TABLE IF NOT EXISTS statements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
      pdf_number TEXT NOT NULL,
      financial_year TEXT NOT NULL,
      month_abbr TEXT NOT NULL,
      seq_num INTEGER NOT NULL,
      statement_date TEXT NOT NULL,
      date_from TEXT NOT NULL DEFAULT '',
      date_to TEXT NOT NULL DEFAULT '',
      opening_balance REAL NOT NULL DEFAULT 0,
      total_due REAL NOT NULL DEFAULT 0,
      total_paid REAL NOT NULL DEFAULT 0,
      closing_balance REAL NOT NULL DEFAULT 0,
      theme TEXT NOT NULL DEFAULT 'navy',
      include_payment_history INTEGER NOT NULL DEFAULT 1,
      include_bank_details INTEGER NOT NULL DEFAULT 1,
      include_signature_stamp INTEGER NOT NULL DEFAULT 1,
      custom_remarks TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      numbering_mode TEXT NOT NULL DEFAULT 'next',
      is_duplicate_override INTEGER NOT NULL DEFAULT 0,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_statements_party ON statements(party_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_statements_fy_month ON statements(financial_year, month_abbr, seq_num);
    CREATE INDEX IF NOT EXISTS idx_statements_pdf_number ON statements(pdf_number);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      before_json TEXT NOT NULL DEFAULT '',
      after_json TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_party ON audit_logs(party_id, created_at DESC);
  `);

  // Ensure singleton company_settings row exists
  const now = new Date().toISOString();
  const existingSettings = db.prepare('SELECT id FROM company_settings WHERE id = 1').get();
  if (!existingSettings) {
    db.prepare(`
      INSERT INTO company_settings (id, updated_at) VALUES (1, ?)
    `).run(now);
  }

  return { db, dataDir, pdfDir, uploadDir };
}

/**
 * Append an immutable audit log entry.
 */
export function recordAudit(db, { partyId = null, entityType, entityId = null, action, summary, before = null, after = null }) {
  db.prepare(`
    INSERT INTO audit_logs (party_id, entity_type, entity_id, action, summary, before_json, after_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    partyId,
    entityType,
    entityId,
    action,
    summary,
    before ? JSON.stringify(before) : '',
    after ? JSON.stringify(after) : '',
    new Date().toISOString()
  );
}

/**
 * Compute complete financial totals for a party from persisted DB records.
 */
export function getPartyWithSummary(db, partyId) {
  const party = db.prepare('SELECT * FROM parties WHERE id = ?').get(partyId);
  if (!party) return null;

  const charges = db.prepare(`
    SELECT * FROM charges WHERE party_id = ? ORDER BY charge_date ASC, id ASC
  `).all(partyId);

  const payments = db.prepare(`
    SELECT * FROM payments WHERE party_id = ? ORDER BY payment_date ASC, id ASC
  `).all(partyId);

  const itemizedChargesTotal = roundMoney(
    charges.reduce((sum, c) => sum + Number(c.amount || 0), 0)
  );
  const manualDue = roundMoney(party.manual_amount_due || 0);
  const openingBalance = roundMoney(party.opening_balance || 0);
  const totalAmountDue = roundMoney(manualDue + itemizedChargesTotal);
  const totalAmountPaid = roundMoney(
    payments.reduce((sum, p) => sum + Number(p.amount_paid || 0), 0)
  );
  const remainingOutstanding = roundMoney(openingBalance + totalAmountDue - totalAmountPaid);

  const statementCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM statements WHERE party_id = ?').get(partyId);

  return {
    ...party,
    statement_date: party.statement_date || todayISO(),
    financial_year: party.financial_year || detectFinancialYear(party.statement_date || todayISO()),
    opening_balance: openingBalance,
    manual_amount_due: manualDue,
    itemized_charges_total: itemizedChargesTotal,
    total_amount_due: totalAmountDue,
    total_amount_paid: totalAmountPaid,
    remaining_outstanding: remainingOutstanding,
    statement_count: statementCountRow?.cnt || 0,
    charges,
    payments
  };
}

/**
 * Inspect PDF numbering status for a given (financialYear, monthAbbr).
 */
export function getPdfNumberingStatus(db, financialYear, monthAbbr) {
  const settings = db.prepare('SELECT pdf_prefix_style FROM company_settings WHERE id = 1').get();
  const prefixStyle = settings?.pdf_prefix_style || 'fy_start';
  const fy = normalizeFinancialYear(financialYear);
  const month = getMonthAbbrFromInput(monthAbbr);

  const seqRow = db.prepare(`
    SELECT last_seq, last_pdf_number, updated_at
    FROM pdf_sequences
    WHERE financial_year = ? AND month_abbr = ?
  `).get(fy, month);

  const maxStmtRow = db.prepare(`
    SELECT COALESCE(MAX(seq_num), 0) AS max_seq
    FROM statements
    WHERE financial_year = ? AND month_abbr = ?
  `).get(fy, month);

  const lastSeq = seqRow?.last_seq || 0;
  const maxUsedSeq = Math.max(lastSeq, maxStmtRow?.max_seq || 0);
  const nextSeq = maxUsedSeq + 1;

  const lastNumber = lastSeq > 0
    ? (seqRow.last_pdf_number || formatPdfNumber(fy, month, lastSeq, prefixStyle))
    : null;
  const nextNumber = formatPdfNumber(fy, month, nextSeq, prefixStyle);

  const usedNumbers = db.prepare(`
    SELECT s.seq_num, s.pdf_number, s.statement_date, p.name AS party_name
    FROM statements s
    JOIN parties p ON p.id = s.party_id
    WHERE s.financial_year = ? AND s.month_abbr = ?
    ORDER BY s.seq_num ASC, s.id DESC
  `).all(fy, month);

  return {
    financial_year: fy,
    month_abbr: month,
    prefix_style: prefixStyle,
    last_seq: lastSeq,
    last_number: lastNumber,
    next_seq: nextSeq,
    next_number: nextNumber,
    used_numbers: usedNumbers
  };
}

function getMonthAbbrFromInput(monthOrDate) {
  const valid = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (valid.includes(monthOrDate)) return monthOrDate;
  return getMonthAbbr(monthOrDate);
}

/**
 * Concurrency-safe PDF number reservation inside a SQLite BEGIN IMMEDIATE transaction.
 * Guarantees two simultaneous "next" (+1) requests never receive the same sequence number.
 * For "last" or "manual" modes, detects duplicates and requires confirmDuplicate=true unless unused.
 *
 * Returns { ok: true, allocation } or { ok: false, duplicateWarning: {...} } or throws Error.
 */
export function allocatePdfNumberTransaction(db, {
  financialYear,
  monthAbbr,
  mode = 'next', // 'next' | 'last' | 'manual'
  manualSeq = null,
  prefixStyleOverride = null,
  confirmDuplicate = false,
  commitCallback // (allocation) => metadata to insert into statements
}) {
  const fy = normalizeFinancialYear(financialYear);
  const month = getMonthAbbrFromInput(monthAbbr);

  db.exec('BEGIN IMMEDIATE;');
  try {
    const settings = db.prepare('SELECT pdf_prefix_style FROM company_settings WHERE id = 1').get();
    const prefixStyle = prefixStyleOverride || settings?.pdf_prefix_style || 'fy_start';

    const seqRow = db.prepare(`
      SELECT last_seq, last_pdf_number
      FROM pdf_sequences
      WHERE financial_year = ? AND month_abbr = ?
    `).get(fy, month);

    const maxStmtRow = db.prepare(`
      SELECT COALESCE(MAX(seq_num), 0) AS max_seq
      FROM statements
      WHERE financial_year = ? AND month_abbr = ?
    `).get(fy, month);

    const currentLastSeq = seqRow?.last_seq || 0;
    const highestSeq = Math.max(currentLastSeq, maxStmtRow?.max_seq || 0);

    let chosenSeq;
    let pdfNumber;
    let shouldUpdateSequence = false;

    if (mode === 'next') {
      chosenSeq = highestSeq + 1;
      pdfNumber = formatPdfNumber(fy, month, chosenSeq, prefixStyle);
      shouldUpdateSequence = true;
    } else if (mode === 'last') {
      if (currentLastSeq <= 0) {
        throw new Error(`No previous PDF number exists for ${fy} (${month}). Please use "Generate Next Number (+1)".`);
      }
      chosenSeq = currentLastSeq;
      pdfNumber = seqRow.last_pdf_number || formatPdfNumber(fy, month, chosenSeq, prefixStyle);
      // Option A explicitly must NOT create/increment a new sequential number
      shouldUpdateSequence = false;
    } else if (mode === 'manual') {
      const parsedSeq = Math.floor(Number(manualSeq));
      if (!Number.isFinite(parsedSeq) || parsedSeq < 1) {
        throw new Error('Manual sequence number must be a positive integer (e.g., 1, 4, 8).');
      }
      chosenSeq = parsedSeq;
      pdfNumber = formatPdfNumber(fy, month, chosenSeq, prefixStyle);
      // Only advance last_seq if the manually chosen number is higher than currentLastSeq
      shouldUpdateSequence = chosenSeq > currentLastSeq;
    } else {
      throw new Error(`Invalid numbering mode: ${mode}`);
    }

    // Check if this pdf_number or (fy, month, chosenSeq) already exists in statements
    const duplicates = db.prepare(`
      SELECT s.id, s.pdf_number, s.statement_date, s.created_at, p.name AS party_name
      FROM statements s
      JOIN parties p ON p.id = s.party_id
      WHERE (s.financial_year = ? AND s.month_abbr = ? AND s.seq_num = ?)
         OR s.pdf_number = ?
      ORDER BY s.id DESC
    `).all(fy, month, chosenSeq, pdfNumber);

    const isDuplicate = duplicates.length > 0;
    if (isDuplicate && !confirmDuplicate) {
      db.exec('ROLLBACK;');
      return {
        ok: false,
        needsConfirmation: true,
        pdfNumber,
        seqNum: chosenSeq,
        duplicates
      };
    }

    const now = new Date().toISOString();
    if (shouldUpdateSequence) {
      if (seqRow) {
        db.prepare(`
          UPDATE pdf_sequences
          SET last_seq = ?, last_pdf_number = ?, updated_at = ?
          WHERE financial_year = ? AND month_abbr = ?
        `).run(chosenSeq, pdfNumber, now, fy, month);
      } else {
        db.prepare(`
          INSERT INTO pdf_sequences (financial_year, month_abbr, last_seq, last_pdf_number, updated_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(fy, month, chosenSeq, pdfNumber, now);
      }
    }

    const allocation = {
      financialYear: fy,
      monthAbbr: month,
      seqNum: chosenSeq,
      pdfNumber,
      prefixStyle,
      numberingMode: mode,
      isDuplicateOverride: isDuplicate ? 1 : 0
    };

    const result = commitCallback ? commitCallback(allocation) : allocation;
    db.exec('COMMIT;');
    return { ok: true, allocation, result };
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback failure if already closed
    }
    throw err;
  }
}
