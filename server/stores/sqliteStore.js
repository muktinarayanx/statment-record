import fs from 'node:fs';
import path from 'node:path';
import {
  allocatePdfNumberTransaction,
  createDatabase,
  getPartyWithSummary,
  getPdfNumberingStatus as getSqliteNumberingStatus,
  recordAudit
} from '../db.js';
import {
  detectFinancialYear,
  getMonthAbbr,
  normalizeFinancialYear,
  todayISO
} from '../utils/fyUtils.js';
import { roundMoney } from '../utils/indianCurrency.js';

const PAYMENT_MODES = ['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other'];
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

function validateGstin(gstin) {
  const clean = String(gstin || '').trim().toUpperCase();
  if (!clean) return { valid: true, value: '' };
  if (!GSTIN_REGEX.test(clean)) {
    return {
      valid: false,
      error: 'GSTIN must be a valid 15-character alphanumeric Indian GSTIN (e.g., 27AABCU9603R1ZM).'
    };
  }
  return { valid: true, value: clean };
}

export function createSqliteStore(dataDir) {
  const { db, pdfDir, uploadDir } = createDatabase(dataDir);

  return {
    kind: 'sqlite',
    db,
    pdfDir,
    uploadDir,
    close() {
      db.close();
    },

    async getDashboard() {
      const partyRows = db.prepare('SELECT id FROM parties ORDER BY updated_at DESC').all();
      const parties = partyRows.map((r) => getPartyWithSummary(db, r.id)).filter(Boolean);

      const totalParties = parties.length;
      const totalOutstandingDues = roundMoney(
        parties.reduce((sum, p) => sum + Math.max(0, p.remaining_outstanding), 0)
      );
      const netOutstandingBalance = roundMoney(
        parties.reduce((sum, p) => sum + p.remaining_outstanding, 0)
      );
      const totalPaymentsReceived = roundMoney(
        parties.reduce((sum, p) => sum + p.total_amount_paid, 0)
      );
      const totalAmountDue = roundMoney(
        parties.reduce((sum, p) => sum + p.total_amount_due + p.opening_balance, 0)
      );

      const topOutstandingParties = [...parties]
        .sort((a, b) => b.remaining_outstanding - a.remaining_outstanding)
        .slice(0, 6)
        .map((p) => ({
          id: p.id,
          name: p.name,
          contact_number: p.contact_number,
          opening_balance: p.opening_balance,
          total_amount_due: p.total_amount_due,
          total_amount_paid: p.total_amount_paid,
          remaining_outstanding: p.remaining_outstanding,
          statement_count: p.statement_count
        }));

      const recentStatements = db.prepare(`
        SELECT s.id, s.party_id, s.pdf_number, s.financial_year, s.month_abbr,
               s.statement_date, s.closing_balance, s.theme, s.created_at,
               p.name AS party_name
        FROM statements s
        JOIN parties p ON p.id = s.party_id
        ORDER BY s.created_at DESC, s.id DESC
        LIMIT 8
      `).all();

      const recentPayments = db.prepare(`
        SELECT pay.id, pay.party_id, pay.payment_date, pay.description,
               pay.amount_paid, pay.payment_mode, pay.reference_number, pay.created_at,
               p.name AS party_name
        FROM payments pay
        JOIN parties p ON p.id = pay.party_id
        ORDER BY pay.payment_date DESC, pay.id DESC
        LIMIT 8
      `).all();

      const totalStatementsRow = db.prepare('SELECT COUNT(*) AS cnt FROM statements').get();

      return {
        summary: {
          totalParties,
          totalOutstandingDues,
          netOutstandingBalance,
          totalPaymentsReceived,
          totalAmountDue,
          totalStatements: totalStatementsRow?.cnt || 0
        },
        topOutstandingParties,
        recentStatements,
        recentPayments,
        parties: parties.map((p) => ({
          id: p.id,
          name: p.name,
          address: p.address,
          contact_number: p.contact_number,
          gstin: p.gstin,
          opening_balance: p.opening_balance,
          total_amount_due: p.total_amount_due,
          total_amount_paid: p.total_amount_paid,
          remaining_outstanding: p.remaining_outstanding,
          statement_date: p.statement_date,
          financial_year: p.financial_year,
          statement_count: p.statement_count,
          payment_count: p.payments.length,
          updated_at: p.updated_at
        }))
      };
    },

    async listParties({ search = '', status = 'all', sort = 'updated_desc' } = {}) {
      const rows = db.prepare('SELECT id FROM parties').all();
      let list = rows.map((r) => getPartyWithSummary(db, r.id)).filter(Boolean);

      const q = String(search).trim().toLowerCase();
      if (q) {
        list = list.filter((p) =>
          p.name.toLowerCase().includes(q) ||
          (p.contact_number || '').toLowerCase().includes(q) ||
          (p.gstin || '').toLowerCase().includes(q) ||
          (p.address || '').toLowerCase().includes(q)
        );
      }

      if (status === 'due') {
        list = list.filter((p) => p.remaining_outstanding > 0.005);
      } else if (status === 'settled') {
        list = list.filter((p) => p.remaining_outstanding <= 0.005);
      }

      list.sort((a, b) => {
        switch (sort) {
          case 'name_asc': return a.name.localeCompare(b.name);
          case 'name_desc': return b.name.localeCompare(a.name);
          case 'outstanding_desc': return b.remaining_outstanding - a.remaining_outstanding;
          case 'outstanding_asc': return a.remaining_outstanding - b.remaining_outstanding;
          case 'paid_desc': return b.total_amount_paid - a.total_amount_paid;
          case 'updated_desc':
          default: return b.updated_at.localeCompare(a.updated_at);
        }
      });

      return list;
    },

    async createParty(body) {
      const name = String(body.name || '').trim();
      if (!name) throw Object.assign(new Error('Party Name is required.'), { status: 400 });

      const gstCheck = validateGstin(body.gstin);
      if (!gstCheck.valid) throw Object.assign(new Error(gstCheck.error), { status: 400 });

      const statementDate = String(body.statement_date || '').trim() || todayISO();
      const financialYear = body.financial_year
        ? normalizeFinancialYear(body.financial_year)
        : detectFinancialYear(statementDate);
      const openingBalance = roundMoney(body.opening_balance ?? 0);
      const manualAmountDue = roundMoney(body.manual_amount_due ?? 0);
      const now = new Date().toISOString();

      const info = db.prepare(`
        INSERT INTO parties (
          name, address, contact_number, gstin, opening_balance, manual_amount_due,
          statement_date, financial_year, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        name,
        String(body.address || '').trim(),
        String(body.contact_number || '').trim(),
        gstCheck.value,
        openingBalance,
        manualAmountDue,
        statementDate,
        financialYear,
        String(body.notes || '').trim(),
        now,
        now
      );

      const partyId = Number(info.lastInsertRowid);
      const created = getPartyWithSummary(db, partyId);

      recordAudit(db, {
        partyId,
        entityType: 'party',
        entityId: partyId,
        action: 'create',
        summary: `Created party "${name}" (Opening: ₹${openingBalance.toFixed(2)}, Base Due: ₹${manualAmountDue.toFixed(2)})`,
        after: created
      });

      return created;
    },

    async getPartySummary(partyId) {
      return getPartyWithSummary(db, Number(partyId));
    },

    async getPartyDetails(partyId) {
      const id = Number(partyId);
      const party = getPartyWithSummary(db, id);
      if (!party) return null;

      const statements = db.prepare(`
        SELECT id, party_id, pdf_number, financial_year, month_abbr, seq_num,
               statement_date, date_from, date_to, opening_balance, total_due,
               total_paid, closing_balance, theme, include_payment_history,
               include_bank_details, include_signature_stamp, custom_remarks,
               file_name, numbering_mode, is_duplicate_override, created_at
        FROM statements
        WHERE party_id = ?
        ORDER BY created_at DESC, id DESC
      `).all(id);

      const auditLogs = db.prepare(`
        SELECT id, entity_type, entity_id, action, summary, created_at
        FROM audit_logs
        WHERE party_id = ?
        ORDER BY id DESC
        LIMIT 100
      `).all(id);

      return { party, statements, auditLogs };
    },

    async updateParty(partyId, body) {
      const id = Number(partyId);
      const existing = getPartyWithSummary(db, id);
      if (!existing) return null;

      const name = body.name !== undefined ? String(body.name).trim() : existing.name;
      if (!name) throw Object.assign(new Error('Party Name is required.'), { status: 400 });

      const gstCheck = validateGstin(body.gstin !== undefined ? body.gstin : existing.gstin);
      if (!gstCheck.valid) throw Object.assign(new Error(gstCheck.error), { status: 400 });

      const statementDate = body.statement_date !== undefined
        ? (String(body.statement_date).trim() || todayISO())
        : existing.statement_date;
      const financialYear = body.financial_year !== undefined
        ? normalizeFinancialYear(body.financial_year)
        : existing.financial_year;
      const openingBalance = body.opening_balance !== undefined
        ? roundMoney(body.opening_balance)
        : existing.opening_balance;
      const manualAmountDue = body.manual_amount_due !== undefined
        ? roundMoney(body.manual_amount_due)
        : existing.manual_amount_due;
      const now = new Date().toISOString();

      db.prepare(`
        UPDATE parties
        SET name = ?, address = ?, contact_number = ?, gstin = ?,
            opening_balance = ?, manual_amount_due = ?, statement_date = ?,
            financial_year = ?, notes = ?, updated_at = ?
        WHERE id = ?
      `).run(
        name,
        body.address !== undefined ? String(body.address).trim() : existing.address,
        body.contact_number !== undefined ? String(body.contact_number).trim() : existing.contact_number,
        gstCheck.value,
        openingBalance,
        manualAmountDue,
        statementDate,
        financialYear,
        body.notes !== undefined ? String(body.notes).trim() : existing.notes,
        now,
        id
      );

      const updated = getPartyWithSummary(db, id);
      const changes = [];
      if (existing.name !== updated.name) changes.push(`Name: "${existing.name}" → "${updated.name}"`);
      if (existing.opening_balance !== updated.opening_balance) {
        changes.push(`Opening Balance: ₹${existing.opening_balance.toFixed(2)} → ₹${updated.opening_balance.toFixed(2)}`);
      }
      if (existing.manual_amount_due !== updated.manual_amount_due) {
        changes.push(`Base Amount Due: ₹${existing.manual_amount_due.toFixed(2)} → ₹${updated.manual_amount_due.toFixed(2)}`);
      }
      if (existing.gstin !== updated.gstin) changes.push('GSTIN updated');

      recordAudit(db, {
        partyId: id,
        entityType: 'party',
        entityId: id,
        action: 'update',
        summary: changes.length ? `Updated party: ${changes.join('; ')}` : `Updated party details for "${updated.name}"`,
        before: {
          name: existing.name,
          opening_balance: existing.opening_balance,
          manual_amount_due: existing.manual_amount_due,
          gstin: existing.gstin
        },
        after: {
          name: updated.name,
          opening_balance: updated.opening_balance,
          manual_amount_due: updated.manual_amount_due,
          gstin: updated.gstin
        }
      });

      return updated;
    },

    async deleteParty(partyId) {
      const id = Number(partyId);
      const existing = getPartyWithSummary(db, id);
      if (!existing) return false;

      db.prepare('DELETE FROM parties WHERE id = ?').run(id);
      recordAudit(db, {
        partyId: null,
        entityType: 'party',
        entityId: id,
        action: 'delete',
        summary: `Deleted party "${existing.name}" (Outstanding was ₹${existing.remaining_outstanding.toFixed(2)})`,
        before: existing
      });
      return true;
    },

    async addCharge(partyId, body) {
      const id = Number(partyId);
      const party = db.prepare('SELECT id FROM parties WHERE id = ?').get(id);
      if (!party) return null;

      const chargeDate = String(body.charge_date || '').trim() || todayISO();
      const description = String(body.description || '').trim();
      const amount = roundMoney(body.amount);
      const referenceNumber = String(body.reference_number || '').trim();
      const clientRequestId = body.client_request_id ? String(body.client_request_id) : null;

      if (!description) throw Object.assign(new Error('Charge description / invoice particulars is required.'), { status: 400 });
      if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('Charge amount must be greater than zero.'), { status: 400 });

      if (clientRequestId) {
        const dup = db.prepare('SELECT id FROM charges WHERE client_request_id = ?').get(clientRequestId);
        if (dup) return { party: getPartyWithSummary(db, id), deduplicated: true };
      }

      const now = new Date().toISOString();
      const info = db.prepare(`
        INSERT INTO charges (party_id, charge_date, description, amount, reference_number, client_request_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, chargeDate, description, amount, referenceNumber, clientRequestId, now, now);

      db.prepare('UPDATE parties SET updated_at = ? WHERE id = ?').run(now, id);
      const chargeId = Number(info.lastInsertRowid);

      recordAudit(db, {
        partyId: id,
        entityType: 'charge',
        entityId: chargeId,
        action: 'create',
        summary: `Added charge "${description}" of ₹${amount.toFixed(2)} dated ${chargeDate}`,
        after: { id: chargeId, charge_date: chargeDate, description, amount, reference_number: referenceNumber }
      });

      return { party: getPartyWithSummary(db, id), chargeId };
    },

    async updateCharge(partyId, chargeId, body) {
      const pId = Number(partyId);
      const cId = Number(chargeId);
      const existing = db.prepare('SELECT * FROM charges WHERE id = ? AND party_id = ?').get(cId, pId);
      if (!existing) return null;

      const chargeDate = body.charge_date !== undefined ? String(body.charge_date).trim() : existing.charge_date;
      const description = body.description !== undefined ? String(body.description).trim() : existing.description;
      const amount = body.amount !== undefined ? roundMoney(body.amount) : existing.amount;
      const referenceNumber = body.reference_number !== undefined ? String(body.reference_number).trim() : existing.reference_number;

      if (!description) throw Object.assign(new Error('Charge description is required.'), { status: 400 });
      if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('Charge amount must be greater than zero.'), { status: 400 });

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE charges SET charge_date = ?, description = ?, amount = ?, reference_number = ?, updated_at = ?
        WHERE id = ? AND party_id = ?
      `).run(chargeDate, description, amount, referenceNumber, now, cId, pId);

      db.prepare('UPDATE parties SET updated_at = ? WHERE id = ?').run(now, pId);

      recordAudit(db, {
        partyId: pId,
        entityType: 'charge',
        entityId: cId,
        action: 'update',
        summary: `Edited charge "${description}" (₹${existing.amount.toFixed(2)} → ₹${amount.toFixed(2)}, Date: ${chargeDate})`,
        before: existing,
        after: { charge_date: chargeDate, description, amount, reference_number: referenceNumber }
      });

      return getPartyWithSummary(db, pId);
    },

    async deleteCharge(partyId, chargeId) {
      const pId = Number(partyId);
      const cId = Number(chargeId);
      const existing = db.prepare('SELECT * FROM charges WHERE id = ? AND party_id = ?').get(cId, pId);
      if (!existing) return null;

      const now = new Date().toISOString();
      db.prepare('DELETE FROM charges WHERE id = ? AND party_id = ?').run(cId, pId);
      db.prepare('UPDATE parties SET updated_at = ? WHERE id = ?').run(now, pId);

      recordAudit(db, {
        partyId: pId,
        entityType: 'charge',
        entityId: cId,
        action: 'delete',
        summary: `Deleted charge "${existing.description}" of ₹${Number(existing.amount).toFixed(2)} dated ${existing.charge_date}`,
        before: existing
      });

      return getPartyWithSummary(db, pId);
    },

    async addPayment(partyId, body) {
      const pId = Number(partyId);
      const party = db.prepare('SELECT id FROM parties WHERE id = ?').get(pId);
      if (!party) return null;

      const paymentDate = String(body.payment_date || '').trim() || todayISO();
      const description = String(body.description || '').trim();
      const amountPaid = roundMoney(body.amount_paid);
      const paymentMode = String(body.payment_mode || 'Bank Transfer').trim();
      const referenceNumber = String(body.reference_number || '').trim();
      const clientRequestId = body.client_request_id ? String(body.client_request_id) : null;

      if (!Number.isFinite(amountPaid) || amountPaid <= 0) throw Object.assign(new Error('Amount Paid must be greater than zero.'), { status: 400 });
      if (!PAYMENT_MODES.includes(paymentMode)) throw Object.assign(new Error(`Payment Mode must be one of: ${PAYMENT_MODES.join(', ')}.`), { status: 400 });

      if (clientRequestId) {
        const dup = db.prepare('SELECT id FROM payments WHERE client_request_id = ?').get(clientRequestId);
        if (dup) return { party: getPartyWithSummary(db, pId), deduplicated: true };
      }

      const now = new Date().toISOString();
      const info = db.prepare(`
        INSERT INTO payments (
          party_id, payment_date, description, amount_paid, payment_mode,
          reference_number, client_request_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(pId, paymentDate, description, amountPaid, paymentMode, referenceNumber, clientRequestId, now, now);

      db.prepare('UPDATE parties SET updated_at = ? WHERE id = ?').run(now, pId);
      const paymentId = Number(info.lastInsertRowid);

      recordAudit(db, {
        partyId: pId,
        entityType: 'payment',
        entityId: paymentId,
        action: 'create',
        summary: `Recorded ${paymentMode} payment of ₹${amountPaid.toFixed(2)} on ${paymentDate}${referenceNumber ? ` (Ref: ${referenceNumber})` : ''}`,
        after: { id: paymentId, payment_date: paymentDate, description, amount_paid: amountPaid, payment_mode: paymentMode, reference_number: referenceNumber }
      });

      return { party: getPartyWithSummary(db, pId), paymentId };
    },

    async updatePayment(partyId, paymentId, body) {
      const pId = Number(partyId);
      const payId = Number(paymentId);
      const existing = db.prepare('SELECT * FROM payments WHERE id = ? AND party_id = ?').get(payId, pId);
      if (!existing) return null;

      const paymentDate = body.payment_date !== undefined ? String(body.payment_date).trim() : existing.payment_date;
      const description = body.description !== undefined ? String(body.description).trim() : existing.description;
      const amountPaid = body.amount_paid !== undefined ? roundMoney(body.amount_paid) : existing.amount_paid;
      const paymentMode = body.payment_mode !== undefined ? String(body.payment_mode).trim() : existing.payment_mode;
      const referenceNumber = body.reference_number !== undefined ? String(body.reference_number).trim() : existing.reference_number;

      if (!Number.isFinite(amountPaid) || amountPaid <= 0) throw Object.assign(new Error('Amount Paid must be greater than zero.'), { status: 400 });
      if (!PAYMENT_MODES.includes(paymentMode)) throw Object.assign(new Error(`Payment Mode must be one of: ${PAYMENT_MODES.join(', ')}.`), { status: 400 });

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE payments
        SET payment_date = ?, description = ?, amount_paid = ?, payment_mode = ?, reference_number = ?, updated_at = ?
        WHERE id = ? AND party_id = ?
      `).run(paymentDate, description, amountPaid, paymentMode, referenceNumber, now, payId, pId);

      db.prepare('UPDATE parties SET updated_at = ? WHERE id = ?').run(now, pId);

      recordAudit(db, {
        partyId: pId,
        entityType: 'payment',
        entityId: payId,
        action: 'update',
        summary: `Edited payment on ${paymentDate}: ₹${Number(existing.amount_paid).toFixed(2)} → ₹${amountPaid.toFixed(2)} (${paymentMode})`,
        before: existing,
        after: { payment_date: paymentDate, description, amount_paid: amountPaid, payment_mode: paymentMode, reference_number: referenceNumber }
      });

      return getPartyWithSummary(db, pId);
    },

    async deletePayment(partyId, paymentId) {
      const pId = Number(partyId);
      const payId = Number(paymentId);
      const existing = db.prepare('SELECT * FROM payments WHERE id = ? AND party_id = ?').get(payId, pId);
      if (!existing) return null;

      const now = new Date().toISOString();
      db.prepare('DELETE FROM payments WHERE id = ? AND party_id = ?').run(payId, pId);
      db.prepare('UPDATE parties SET updated_at = ? WHERE id = ?').run(now, pId);

      recordAudit(db, {
        partyId: pId,
        entityType: 'payment',
        entityId: payId,
        action: 'delete',
        summary: `Deleted ${existing.payment_mode} payment of ₹${Number(existing.amount_paid).toFixed(2)} dated ${existing.payment_date}`,
        before: existing
      });

      return getPartyWithSummary(db, pId);
    },

    async getPdfNumberingStatus(financialYear, monthAbbr) {
      return getSqliteNumberingStatus(db, financialYear, monthAbbr);
    },

    async listStatements({ partyId = null, financialYear = '', month = '', search = '' } = {}) {
      const fy = financialYear ? normalizeFinancialYear(String(financialYear)) : '';
      let query = `
        SELECT s.id, s.party_id, s.pdf_number, s.financial_year, s.month_abbr, s.seq_num,
               s.statement_date, s.date_from, s.date_to, s.opening_balance, s.total_due,
               s.total_paid, s.closing_balance, s.theme, s.include_payment_history,
               s.include_bank_details, s.include_signature_stamp, s.custom_remarks,
               s.file_name, s.numbering_mode, s.is_duplicate_override, s.created_at,
               p.name AS party_name, p.contact_number AS party_contact
        FROM statements s
        JOIN parties p ON p.id = s.party_id
        WHERE 1=1
      `;
      const params = [];
      if (partyId) { query += ' AND s.party_id = ?'; params.push(Number(partyId)); }
      if (fy) { query += ' AND s.financial_year = ?'; params.push(fy); }
      if (month) { query += ' AND s.month_abbr = ?'; params.push(month); }
      query += ' ORDER BY s.created_at DESC, s.id DESC';

      let rows = db.prepare(query).all(...params);
      const q = String(search || '').trim().toLowerCase();
      if (q) {
        rows = rows.filter((r) =>
          r.pdf_number.toLowerCase().includes(q) ||
          r.party_name.toLowerCase().includes(q)
        );
      }

      const sequences = db.prepare(`
        SELECT financial_year, month_abbr, last_seq, last_pdf_number, updated_at
        FROM pdf_sequences
        ORDER BY financial_year DESC, month_abbr ASC
      `).all();

      return { statements: rows, sequences };
    },

    async createStatementWithNumber({
      party,
      company,
      ledger,
      statementDate,
      financialYear,
      monthAbbr,
      numberingMode,
      manualSeq,
      prefixStyleOverride,
      confirmDuplicate,
      dateFrom,
      dateTo,
      theme,
      includePaymentHistory,
      includeBankDetails,
      includeSignatureStamp,
      customRemarks
    }) {
      let stmtId;
      let fileName;
      let outputPath;

      const allocOutcome = allocatePdfNumberTransaction(db, {
        financialYear,
        monthAbbr,
        mode: numberingMode,
        manualSeq,
        prefixStyleOverride,
        confirmDuplicate,
        commitCallback: (allocation) => {
          const safeParty = party.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'Party';
          const safePdfNum = allocation.pdfNumber.replace(/[^a-zA-Z0-9_-]+/g, '-');
          fileName = `${safePdfNum}_${safeParty}_${Date.now()}.pdf`;
          outputPath = path.join(pdfDir, fileName);

          const snapshot = {
            company,
            party: {
              id: party.id,
              name: party.name,
              address: party.address,
              contact_number: party.contact_number,
              gstin: party.gstin
            },
            ledger,
            options: {
              pdfNumber: allocation.pdfNumber,
              statementDate,
              financialYear: allocation.financialYear,
              monthAbbr: allocation.monthAbbr,
              dateFrom,
              dateTo,
              theme,
              includePaymentHistory,
              includeBankDetails,
              includeSignatureStamp,
              customRemarks
            }
          };

          const now = new Date().toISOString();
          const info = db.prepare(`
            INSERT INTO statements (
              party_id, pdf_number, financial_year, month_abbr, seq_num,
              statement_date, date_from, date_to, opening_balance, total_due,
              total_paid, closing_balance, theme, include_payment_history,
              include_bank_details, include_signature_stamp, custom_remarks,
              file_name, file_path, numbering_mode, is_duplicate_override,
              snapshot_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            party.id, allocation.pdfNumber, allocation.financialYear, allocation.monthAbbr,
            allocation.seqNum, statementDate, dateFrom, dateTo,
            ledger.openingBalance, ledger.totalDue, ledger.totalPaid, ledger.closingBalance,
            theme, includePaymentHistory ? 1 : 0, includeBankDetails ? 1 : 0, includeSignatureStamp ? 1 : 0,
            customRemarks, fileName, outputPath, numberingMode, allocation.isDuplicateOverride,
            JSON.stringify(snapshot), now
          );
          stmtId = Number(info.lastInsertRowid);
          return { stmtId, fileName, outputPath };
        }
      });

      if (!allocOutcome.ok && allocOutcome.needsConfirmation) {
        return allocOutcome;
      }

      recordAudit(db, {
        partyId: party.id,
        entityType: 'statement',
        entityId: stmtId,
        action: 'generate_pdf',
        summary: `Generated Statement PDF ${allocOutcome.allocation.pdfNumber} (${numberingMode}) — Closing Outstanding: ₹${ledger.closingBalance.toFixed(2)}`,
        after: {
          statement_id: stmtId,
          pdf_number: allocOutcome.allocation.pdfNumber,
          closing_balance: ledger.closingBalance
        }
      });

      const createdStatement = db.prepare(`
        SELECT s.id, s.party_id, s.pdf_number, s.financial_year, s.month_abbr, s.seq_num,
               s.statement_date, s.date_from, s.date_to, s.opening_balance, s.total_due,
               s.total_paid, s.closing_balance, s.theme, s.include_payment_history,
               s.include_bank_details, s.include_signature_stamp, s.custom_remarks,
               s.file_name, s.numbering_mode, s.is_duplicate_override, s.created_at,
               p.name AS party_name
        FROM statements s
        JOIN parties p ON p.id = s.party_id
        WHERE s.id = ?
      `).get(stmtId);

      const numberingStatus = getSqliteNumberingStatus(
        db,
        allocOutcome.allocation.financialYear,
        allocOutcome.allocation.monthAbbr
      );

      return {
        ok: true,
        statement: createdStatement,
        filePath: outputPath,
        numberingStatus
      };
    },

    async getStatementById(id) {
      return db.prepare('SELECT * FROM statements WHERE id = ?').get(Number(id));
    },

    async deleteStatement(id) {
      const stmtId = Number(id);
      const stmt = db.prepare('SELECT * FROM statements WHERE id = ?').get(stmtId);
      if (!stmt) return null;

      db.prepare('DELETE FROM statements WHERE id = ?').run(stmtId);
      try {
        if (stmt.file_path && fs.existsSync(stmt.file_path)) {
          fs.unlinkSync(stmt.file_path);
        }
      } catch { /* ignore */ }

      recordAudit(db, {
        partyId: stmt.party_id,
        entityType: 'statement',
        entityId: stmtId,
        action: 'delete',
        summary: `Deleted statement record ${stmt.pdf_number}`,
        before: { pdf_number: stmt.pdf_number, statement_date: stmt.statement_date }
      });

      return stmt;
    },

    async getSettings() {
      const settings = db.prepare('SELECT * FROM company_settings WHERE id = 1').get();
      return {
        ...settings,
        has_logo: Boolean(settings.logo_path && fs.existsSync(settings.logo_path)),
        has_signature: Boolean(settings.signature_path && fs.existsSync(settings.signature_path)),
        has_stamp: Boolean(settings.stamp_path && fs.existsSync(settings.stamp_path))
      };
    },

    async updateSettings(b) {
      const existing = db.prepare('SELECT * FROM company_settings WHERE id = 1').get();
      const now = new Date().toISOString();
      const fields = [
        'company_name', 'address', 'phone', 'email', 'gstin',
        'bank_name', 'account_name', 'account_number', 'ifsc_code', 'branch', 'upi_id',
        'payment_instructions', 'terms_conditions',
        'signature_label', 'stamp_label', 'default_theme', 'pdf_prefix_style'
      ];
      const next = { ...existing };
      for (const f of fields) {
        if (b[f] !== undefined) next[f] = String(b[f]).trim();
      }

      db.prepare(`
        UPDATE company_settings
        SET company_name = ?, address = ?, phone = ?, email = ?, gstin = ?,
            bank_name = ?, account_name = ?, account_number = ?, ifsc_code = ?, branch = ?, upi_id = ?,
            payment_instructions = ?, terms_conditions = ?,
            signature_label = ?, stamp_label = ?, default_theme = ?, pdf_prefix_style = ?, updated_at = ?
        WHERE id = 1
      `).run(
        next.company_name || 'Your Company Name Pvt. Ltd.',
        next.address, next.phone, next.email, next.gstin.toUpperCase(),
        next.bank_name, next.account_name, next.account_number, next.ifsc_code.toUpperCase(), next.branch, next.upi_id,
        next.payment_instructions, next.terms_conditions,
        next.signature_label || 'Authorized Signatory',
        next.stamp_label || 'Company Stamp / Seal',
        ['navy', 'green', 'black_gold'].includes(next.default_theme) ? next.default_theme : 'navy',
        ['fy_start', 'fy_full', 'fy_dash'].includes(next.pdf_prefix_style) ? next.pdf_prefix_style : 'fy_start',
        now
      );

      recordAudit(db, {
        entityType: 'settings',
        entityId: 1,
        action: 'update',
        summary: 'Updated company profile & PDF configuration'
      });

      return this.getSettings();
    },

    async saveAsset(kind, filePath) {
      const col = `${kind}_path`;
      const existing = db.prepare(`SELECT ${col} AS old_path FROM company_settings WHERE id = 1`).get();
      if (existing?.old_path && existing.old_path !== filePath && fs.existsSync(existing.old_path)) {
        try { fs.unlinkSync(existing.old_path); } catch { /* ignore */ }
      }
      db.prepare(`UPDATE company_settings SET ${col} = ?, updated_at = ? WHERE id = 1`)
        .run(filePath, new Date().toISOString());
    },

    async removeAsset(kind) {
      const col = `${kind}_path`;
      const existing = db.prepare(`SELECT ${col} AS old_path FROM company_settings WHERE id = 1`).get();
      if (existing?.old_path && fs.existsSync(existing.old_path)) {
        try { fs.unlinkSync(existing.old_path); } catch { /* ignore */ }
      }
      db.prepare(`UPDATE company_settings SET ${col} = '', updated_at = ? WHERE id = 1`)
        .run(new Date().toISOString());
    },

    async getAssetPath(kind) {
      const col = `${kind}_path`;
      const row = db.prepare(`SELECT ${col} AS file_path FROM company_settings WHERE id = 1`).get();
      if (row?.file_path && fs.existsSync(row.file_path)) {
        return path.resolve(row.file_path);
      }
      return null;
    },

    async exportBackup() {
      return {
        version: 1,
        exported_at: new Date().toISOString(),
        company_settings: db.prepare('SELECT * FROM company_settings WHERE id = 1').get(),
        parties: db.prepare('SELECT * FROM parties ORDER BY id ASC').all(),
        charges: db.prepare('SELECT * FROM charges ORDER BY id ASC').all(),
        payments: db.prepare('SELECT * FROM payments ORDER BY id ASC').all(),
        pdf_sequences: db.prepare('SELECT * FROM pdf_sequences ORDER BY financial_year ASC, month_abbr ASC').all(),
        statements: db.prepare('SELECT * FROM statements ORDER BY id ASC').all(),
        audit_logs: db.prepare('SELECT * FROM audit_logs ORDER BY id ASC').all()
      };
    },

    async restoreBackup(data) {
      if (!data || typeof data !== 'object' || !Array.isArray(data.parties)) {
        throw Object.assign(new Error('Invalid backup file format.'), { status: 400 });
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec('DELETE FROM statements; DELETE FROM payments; DELETE FROM charges; DELETE FROM parties; DELETE FROM pdf_sequences; DELETE FROM audit_logs;');

        if (data.company_settings) {
          const s = data.company_settings;
          db.prepare(`
            UPDATE company_settings
            SET company_name = ?, address = ?, phone = ?, email = ?, gstin = ?,
                bank_name = ?, account_name = ?, account_number = ?, ifsc_code = ?, branch = ?, upi_id = ?,
                payment_instructions = ?, terms_conditions = ?, signature_label = ?, stamp_label = ?,
                default_theme = ?, pdf_prefix_style = ?, updated_at = ?
            WHERE id = 1
          `).run(
            s.company_name || 'Your Company Name Pvt. Ltd.',
            s.address || '', s.phone || '', s.email || '', s.gstin || '',
            s.bank_name || '', s.account_name || '', s.account_number || '',
            s.ifsc_code || '', s.branch || '', s.upi_id || '',
            s.payment_instructions || '', s.terms_conditions || '',
            s.signature_label || 'Authorized Signatory',
            s.stamp_label || 'Company Stamp / Seal',
            s.default_theme || 'navy',
            s.pdf_prefix_style || 'fy_start',
            new Date().toISOString()
          );
        }

        const insertParty = db.prepare(`
          INSERT INTO parties (id, name, address, contact_number, gstin, opening_balance, manual_amount_due, statement_date, financial_year, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const p of data.parties) {
          insertParty.run(
            p.id, p.name, p.address || '', p.contact_number || '', p.gstin || '',
            Number(p.opening_balance || 0), Number(p.manual_amount_due || 0),
            p.statement_date || '', p.financial_year || '', p.notes || '',
            p.created_at || new Date().toISOString(), p.updated_at || new Date().toISOString()
          );
        }

        const insertCharge = db.prepare(`
          INSERT INTO charges (id, party_id, charge_date, description, amount, reference_number, client_request_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const c of (data.charges || [])) {
          insertCharge.run(
            c.id, c.party_id, c.charge_date, c.description, Number(c.amount || 0),
            c.reference_number || '', c.client_request_id || null,
            c.created_at || new Date().toISOString(), c.updated_at || new Date().toISOString()
          );
        }

        const insertPayment = db.prepare(`
          INSERT INTO payments (id, party_id, payment_date, description, amount_paid, payment_mode, reference_number, client_request_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const pay of (data.payments || [])) {
          insertPayment.run(
            pay.id, pay.party_id, pay.payment_date, pay.description || '',
            Number(pay.amount_paid || 0), pay.payment_mode || 'Other',
            pay.reference_number || '', pay.client_request_id || null,
            pay.created_at || new Date().toISOString(), pay.updated_at || new Date().toISOString()
          );
        }

        const insertSeq = db.prepare(`
          INSERT INTO pdf_sequences (financial_year, month_abbr, last_seq, last_pdf_number, updated_at)
          VALUES (?, ?, ?, ?, ?)
        `);
        for (const seq of (data.pdf_sequences || [])) {
          insertSeq.run(seq.financial_year, seq.month_abbr, seq.last_seq, seq.last_pdf_number || '', seq.updated_at || new Date().toISOString());
        }

        const insertStmt = db.prepare(`
          INSERT INTO statements (
            id, party_id, pdf_number, financial_year, month_abbr, seq_num,
            statement_date, date_from, date_to, opening_balance, total_due,
            total_paid, closing_balance, theme, include_payment_history,
            include_bank_details, include_signature_stamp, custom_remarks,
            file_name, file_path, numbering_mode, is_duplicate_override,
            snapshot_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const st of (data.statements || [])) {
          insertStmt.run(
            st.id, st.party_id, st.pdf_number, st.financial_year, st.month_abbr, st.seq_num,
            st.statement_date, st.date_from || '', st.date_to || '',
            Number(st.opening_balance || 0), Number(st.total_due || 0),
            Number(st.total_paid || 0), Number(st.closing_balance || 0),
            st.theme || 'navy', st.include_payment_history ?? 1,
            st.include_bank_details ?? 1, st.include_signature_stamp ?? 1,
            st.custom_remarks || '', st.file_name, st.file_path,
            st.numbering_mode || 'next', st.is_duplicate_override || 0,
            st.snapshot_json || '{}', st.created_at || new Date().toISOString()
          );
        }

        recordAudit(db, {
          entityType: 'backup',
          action: 'restore',
          summary: `Restored backup (${data.parties.length} parties, ${(data.payments || []).length} payments, ${(data.statements || []).length} statements)`
        });

        db.exec('COMMIT;');
        return { restored: true, partiesCount: data.parties.length };
      } catch (err) {
        try { db.exec('ROLLBACK;'); } catch { /* ignore */ }
        throw Object.assign(new Error(`Restore failed: ${err.message}`), { status: 400 });
      }
    }
  };
}
