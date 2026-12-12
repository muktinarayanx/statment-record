import { MongoClient } from 'mongodb';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir } from '../db.js';
import {
  detectFinancialYear,
  formatPdfNumber,
  getMonthAbbr,
  MONTH_ABBRS,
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

function getMonthAbbrFromInput(monthOrDate) {
  if (MONTH_ABBRS.includes(monthOrDate)) return monthOrDate;
  return getMonthAbbr(monthOrDate);
}

function defaultSettingsDoc() {
  return {
    id: 1,
    company_name: 'Your Company Name Pvt. Ltd.',
    address: '',
    phone: '',
    email: '',
    gstin: '',
    logo_path: '',
    bank_name: '',
    account_name: '',
    account_number: '',
    ifsc_code: '',
    branch: '',
    upi_id: '',
    payment_instructions: 'Please remit payment via NEFT/RTGS/UPI quoting the Statement PDF Number.',
    terms_conditions: '1. Please report any discrepancy within 7 days of receipt.',
    signature_label: 'Authorized Signatory',
    stamp_label: 'Company Stamp / Seal',
    signature_path: '',
    stamp_path: '',
    default_theme: 'navy',
    pdf_prefix_style: 'fy_start',
    updated_at: new Date().toISOString()
  };
}

/**
 * Create a MongoDB Atlas-backed store implementing the full Party Ledger API.
 */
export async function createMongoStore(mongoUri, { dbName = 'party_ledger', dataDir = path.resolve(process.cwd(), 'data') } = {}) {
  ensureDir(dataDir);
  const pdfDir = path.join(dataDir, 'pdfs');
  const uploadDir = path.join(dataDir, 'uploads');
  ensureDir(pdfDir);
  ensureDir(uploadDir);

  const client = new MongoClient(mongoUri, {
    serverSelectionTimeoutMS: 10000
  });
  await client.connect();

  const db = client.db(dbName);
  await db.command({ ping: 1 });

  const countersCol = db.collection('counters');
  const settingsCol = db.collection('company_settings');
  const partiesCol = db.collection('parties');
  const chargesCol = db.collection('charges');
  const paymentsCol = db.collection('payments');
  const seqCol = db.collection('pdf_sequences');
  const stmtsCol = db.collection('statements');
  const auditCol = db.collection('audit_logs');
  const assetsCol = db.collection('company_assets');

  // Create indexes for fast lookups and idempotency
  await Promise.all([
    settingsCol.createIndex({ id: 1 }, { unique: true }),
    partiesCol.createIndex({ id: 1 }, { unique: true }),
    chargesCol.createIndex({ id: 1 }, { unique: true }),
    chargesCol.createIndex({ party_id: 1, charge_date: 1 }),
    chargesCol.createIndex({ client_request_id: 1 }, { unique: true, partialFilterExpression: { client_request_id: { $type: 'string' } } }),
    paymentsCol.createIndex({ id: 1 }, { unique: true }),
    paymentsCol.createIndex({ party_id: 1, payment_date: 1 }),
    paymentsCol.createIndex({ client_request_id: 1 }, { unique: true, partialFilterExpression: { client_request_id: { $type: 'string' } } }),
    seqCol.createIndex({ financial_year: 1, month_abbr: 1 }, { unique: true }),
    stmtsCol.createIndex({ id: 1 }, { unique: true }),
    stmtsCol.createIndex({ party_id: 1, created_at: -1 }),
    stmtsCol.createIndex({ financial_year: 1, month_abbr: 1, seq_num: 1 }),
    stmtsCol.createIndex({ pdf_number: 1 }),
    auditCol.createIndex({ party_id: 1, id: -1 }),
    assetsCol.createIndex({ kind: 1 }, { unique: true })
  ]);

  const existingSettings = await settingsCol.findOne({ id: 1 });
  if (!existingSettings) {
    await settingsCol.insertOne(defaultSettingsDoc());
  }

  async function nextId(name) {
    const res = await countersCol.findOneAndUpdate(
      { _id: name },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    );
    return res.seq;
  }

  async function syncCounter(name, minVal) {
    await countersCol.updateOne(
      { _id: name },
      { $max: { seq: Number(minVal) || 0 } },
      { upsert: true }
    );
  }

  async function recordAudit({ partyId = null, entityType, entityId = null, action, summary, before = null, after = null }) {
    const id = await nextId('audit_logs');
    await auditCol.insertOne({
      id,
      party_id: partyId,
      entity_type: entityType,
      entity_id: entityId,
      action,
      summary,
      before_json: before ? JSON.stringify(before) : '',
      after_json: after ? JSON.stringify(after) : '',
      created_at: new Date().toISOString()
    });
  }

  async function computePartySummary(partyDoc, charges, payments, stmtCount) {
    const itemizedChargesTotal = roundMoney(charges.reduce((s, c) => s + Number(c.amount || 0), 0));
    const manualDue = roundMoney(partyDoc.manual_amount_due || 0);
    const openingBalance = roundMoney(partyDoc.opening_balance || 0);
    const totalAmountDue = roundMoney(manualDue + itemizedChargesTotal);
    const totalAmountPaid = roundMoney(payments.reduce((s, p) => s + Number(p.amount_paid || 0), 0));
    const remainingOutstanding = roundMoney(openingBalance + totalAmountDue - totalAmountPaid);

    const { _id, ...cleanParty } = partyDoc;
    return {
      ...cleanParty,
      statement_date: cleanParty.statement_date || todayISO(),
      financial_year: cleanParty.financial_year || detectFinancialYear(cleanParty.statement_date || todayISO()),
      opening_balance: openingBalance,
      manual_amount_due: manualDue,
      itemized_charges_total: itemizedChargesTotal,
      total_amount_due: totalAmountDue,
      total_amount_paid: totalAmountPaid,
      remaining_outstanding: remainingOutstanding,
      statement_count: stmtCount,
      charges: charges.map(({ _id: cid, ...c }) => c),
      payments: payments.map(({ _id: pid, ...p }) => p)
    };
  }

  async function getPartyWithSummary(partyId) {
    const id = Number(partyId);
    const partyDoc = await partiesCol.findOne({ id });
    if (!partyDoc) return null;

    const [charges, payments, stmtCount] = await Promise.all([
      chargesCol.find({ party_id: id }).sort({ charge_date: 1, id: 1 }).toArray(),
      paymentsCol.find({ party_id: id }).sort({ payment_date: 1, id: 1 }).toArray(),
      stmtsCol.countDocuments({ party_id: id })
    ]);

    return computePartySummary(partyDoc, charges, payments, stmtCount);
  }

  async function getAllPartiesWithSummaries() {
    const [partyDocs, allCharges, allPayments, stmtCounts] = await Promise.all([
      partiesCol.find({}).sort({ updated_at: -1 }).toArray(),
      chargesCol.find({}).sort({ charge_date: 1, id: 1 }).toArray(),
      paymentsCol.find({}).sort({ payment_date: 1, id: 1 }).toArray(),
      stmtsCol.aggregate([{ $group: { _id: '$party_id', cnt: { $sum: 1 } } }]).toArray()
    ]);

    const chgMap = new Map();
    for (const c of allCharges) {
      if (!chgMap.has(c.party_id)) chgMap.set(c.party_id, []);
      chgMap.get(c.party_id).push(c);
    }
    const payMap = new Map();
    for (const p of allPayments) {
      if (!payMap.has(p.party_id)) payMap.set(p.party_id, []);
      payMap.get(p.party_id).push(p);
    }
    const stmtMap = new Map(stmtCounts.map((s) => [s._id, s.cnt]));

    return Promise.all(
      partyDocs.map((doc) =>
        computePartySummary(
          doc,
          chgMap.get(doc.id) || [],
          payMap.get(doc.id) || [],
          stmtMap.get(doc.id) || 0
        )
      )
    );
  }

  async function ensureAssetRestoredToDisk(kind, targetPath) {
    if (targetPath && fs.existsSync(targetPath)) return targetPath;
    const assetDoc = await assetsCol.findOne({ kind });
    if (!assetDoc?.data) return null;
    const ext = assetDoc.ext || '.png';
    const filePath = path.join(uploadDir, `${kind}_atlas${ext}`);
    fs.writeFileSync(filePath, assetDoc.data.buffer ? Buffer.from(assetDoc.data.buffer) : Buffer.from(assetDoc.data));
    await settingsCol.updateOne({ id: 1 }, { $set: { [`${kind}_path`]: filePath } });
    return filePath;
  }

  const store = {
    kind: 'mongodb',
    dbName,
    pdfDir,
    uploadDir,
    async close() {
      await client.close();
    },

    /**
     * One-time migration from existing local SQLite backup payload if MongoDB Atlas is empty.
     */
    async seedFromBackupIfEmpty(backupPayload) {
      const partyCount = await partiesCol.countDocuments({});
      const stmtCount = await stmtsCol.countDocuments({});
      if (partyCount > 0 || stmtCount > 0) return false;
      if (!backupPayload || !Array.isArray(backupPayload.parties) || backupPayload.parties.length === 0) {
        return false;
      }

      await this.restoreBackup(backupPayload, { auditSummary: 'Auto-migrated existing local SQLite ledger data to MongoDB Atlas' });

      // Also sync any local uploaded logo/signature/stamp files into MongoDB assets
      const s = backupPayload.company_settings || {};
      for (const kind of ['logo', 'signature', 'stamp']) {
        const p = s[`${kind}_path`];
        if (p && fs.existsSync(p)) {
          const buf = fs.readFileSync(p);
          const ext = path.extname(p).toLowerCase() || '.png';
          await assetsCol.updateOne(
            { kind },
            { $set: { kind, ext, data: buf, updated_at: new Date().toISOString() } },
            { upsert: true }
          );
          await settingsCol.updateOne({ id: 1 }, { $set: { [`${kind}_path`]: p } });
        }
      }
      return true;
    },

    async getDashboard() {
      const parties = await getAllPartiesWithSummaries();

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

      const partyNameMap = new Map(parties.map((p) => [p.id, p.name]));

      const [recentStmtsRaw, recentPaysRaw, totalStatements] = await Promise.all([
        stmtsCol.find({}, { projection: { _id: 0, snapshot_json: 0 } }).sort({ created_at: -1, id: -1 }).limit(8).toArray(),
        paymentsCol.find({}, { projection: { _id: 0 } }).sort({ payment_date: -1, id: -1 }).limit(8).toArray(),
        stmtsCol.countDocuments({})
      ]);

      const recentStatements = recentStmtsRaw.map((s) => ({
        ...s,
        party_name: partyNameMap.get(s.party_id) || 'Unknown Party'
      }));

      const recentPayments = recentPaysRaw.map((pay) => ({
        ...pay,
        party_name: partyNameMap.get(pay.party_id) || 'Unknown Party'
      }));

      return {
        summary: {
          totalParties,
          totalOutstandingDues,
          netOutstandingBalance,
          totalPaymentsReceived,
          totalAmountDue,
          totalStatements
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
      let list = await getAllPartiesWithSummaries();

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
      const partyId = await nextId('parties');

      await partiesCol.insertOne({
        id: partyId,
        name,
        address: String(body.address || '').trim(),
        contact_number: String(body.contact_number || '').trim(),
        gstin: gstCheck.value,
        opening_balance: openingBalance,
        manual_amount_due: manualAmountDue,
        statement_date: statementDate,
        financial_year: financialYear,
        notes: String(body.notes || '').trim(),
        created_at: now,
        updated_at: now
      });

      const created = await getPartyWithSummary(partyId);
      await recordAudit({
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
      return getPartyWithSummary(partyId);
    },

    async getPartyDetails(partyId) {
      const id = Number(partyId);
      const party = await getPartyWithSummary(id);
      if (!party) return null;

      const [statements, auditLogs] = await Promise.all([
        stmtsCol.find({ party_id: id }, { projection: { _id: 0, snapshot_json: 0 } })
          .sort({ created_at: -1, id: -1 }).toArray(),
        auditCol.find({ party_id: id }, { projection: { _id: 0, before_json: 0, after_json: 0 } })
          .sort({ id: -1 }).limit(100).toArray()
      ]);

      return { party, statements, auditLogs };
    },

    async updateParty(partyId, body) {
      const id = Number(partyId);
      const existing = await getPartyWithSummary(id);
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

      await partiesCol.updateOne(
        { id },
        {
          $set: {
            name,
            address: body.address !== undefined ? String(body.address).trim() : existing.address,
            contact_number: body.contact_number !== undefined ? String(body.contact_number).trim() : existing.contact_number,
            gstin: gstCheck.value,
            opening_balance: openingBalance,
            manual_amount_due: manualAmountDue,
            statement_date: statementDate,
            financial_year: financialYear,
            notes: body.notes !== undefined ? String(body.notes).trim() : existing.notes,
            updated_at: now
          }
        }
      );

      const updated = await getPartyWithSummary(id);
      const changes = [];
      if (existing.name !== updated.name) changes.push(`Name: "${existing.name}" → "${updated.name}"`);
      if (existing.opening_balance !== updated.opening_balance) {
        changes.push(`Opening Balance: ₹${existing.opening_balance.toFixed(2)} → ₹${updated.opening_balance.toFixed(2)}`);
      }
      if (existing.manual_amount_due !== updated.manual_amount_due) {
        changes.push(`Base Amount Due: ₹${existing.manual_amount_due.toFixed(2)} → ₹${updated.manual_amount_due.toFixed(2)}`);
      }
      if (existing.gstin !== updated.gstin) changes.push('GSTIN updated');

      await recordAudit({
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
      const existing = await getPartyWithSummary(id);
      if (!existing) return false;

      await Promise.all([
        partiesCol.deleteOne({ id }),
        chargesCol.deleteMany({ party_id: id }),
        paymentsCol.deleteMany({ party_id: id }),
        stmtsCol.deleteMany({ party_id: id })
      ]);

      await recordAudit({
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
      const party = await partiesCol.findOne({ id });
      if (!party) return null;

      const chargeDate = String(body.charge_date || '').trim() || todayISO();
      const description = String(body.description || '').trim();
      const amount = roundMoney(body.amount);
      const referenceNumber = String(body.reference_number || '').trim();
      const clientRequestId = body.client_request_id ? String(body.client_request_id) : null;

      if (!description) throw Object.assign(new Error('Charge description / invoice particulars is required.'), { status: 400 });
      if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('Charge amount must be greater than zero.'), { status: 400 });

      if (clientRequestId) {
        const dup = await chargesCol.findOne({ client_request_id: clientRequestId });
        if (dup) return { party: await getPartyWithSummary(id), deduplicated: true };
      }

      const now = new Date().toISOString();
      const chargeId = await nextId('charges');
      const doc = {
        id: chargeId,
        party_id: id,
        charge_date: chargeDate,
        description,
        amount,
        reference_number: referenceNumber,
        ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
        created_at: now,
        updated_at: now
      };
      await chargesCol.insertOne(doc);
      await partiesCol.updateOne({ id }, { $set: { updated_at: now } });

      await recordAudit({
        partyId: id,
        entityType: 'charge',
        entityId: chargeId,
        action: 'create',
        summary: `Added charge "${description}" of ₹${amount.toFixed(2)} dated ${chargeDate}`,
        after: { id: chargeId, charge_date: chargeDate, description, amount, reference_number: referenceNumber }
      });

      return { party: await getPartyWithSummary(id), chargeId };
    },

    async updateCharge(partyId, chargeId, body) {
      const pId = Number(partyId);
      const cId = Number(chargeId);
      const existing = await chargesCol.findOne({ id: cId, party_id: pId });
      if (!existing) return null;

      const chargeDate = body.charge_date !== undefined ? String(body.charge_date).trim() : existing.charge_date;
      const description = body.description !== undefined ? String(body.description).trim() : existing.description;
      const amount = body.amount !== undefined ? roundMoney(body.amount) : existing.amount;
      const referenceNumber = body.reference_number !== undefined ? String(body.reference_number).trim() : existing.reference_number;

      if (!description) throw Object.assign(new Error('Charge description is required.'), { status: 400 });
      if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('Charge amount must be greater than zero.'), { status: 400 });

      const now = new Date().toISOString();
      await chargesCol.updateOne(
        { id: cId, party_id: pId },
        { $set: { charge_date: chargeDate, description, amount, reference_number: referenceNumber, updated_at: now } }
      );
      await partiesCol.updateOne({ id: pId }, { $set: { updated_at: now } });

      await recordAudit({
        partyId: pId,
        entityType: 'charge',
        entityId: cId,
        action: 'update',
        summary: `Edited charge "${description}" (₹${Number(existing.amount).toFixed(2)} → ₹${amount.toFixed(2)}, Date: ${chargeDate})`,
        before: existing,
        after: { charge_date: chargeDate, description, amount, reference_number: referenceNumber }
      });

      return getPartyWithSummary(pId);
    },

    async deleteCharge(partyId, chargeId) {
      const pId = Number(partyId);
      const cId = Number(chargeId);
      const existing = await chargesCol.findOne({ id: cId, party_id: pId });
      if (!existing) return null;

      const now = new Date().toISOString();
      await chargesCol.deleteOne({ id: cId, party_id: pId });
      await partiesCol.updateOne({ id: pId }, { $set: { updated_at: now } });

      await recordAudit({
        partyId: pId,
        entityType: 'charge',
        entityId: cId,
        action: 'delete',
        summary: `Deleted charge "${existing.description}" of ₹${Number(existing.amount).toFixed(2)} dated ${existing.charge_date}`,
        before: existing
      });

      return getPartyWithSummary(pId);
    },

    async addPayment(partyId, body) {
      const pId = Number(partyId);
      const party = await partiesCol.findOne({ id: pId });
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
        const dup = await paymentsCol.findOne({ client_request_id: clientRequestId });
        if (dup) return { party: await getPartyWithSummary(pId), deduplicated: true };
      }

      const now = new Date().toISOString();
      const paymentId = await nextId('payments');
      await paymentsCol.insertOne({
        id: paymentId,
        party_id: pId,
        payment_date: paymentDate,
        description,
        amount_paid: amountPaid,
        payment_mode: paymentMode,
        reference_number: referenceNumber,
        ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
        created_at: now,
        updated_at: now
      });
      await partiesCol.updateOne({ id: pId }, { $set: { updated_at: now } });

      await recordAudit({
        partyId: pId,
        entityType: 'payment',
        entityId: paymentId,
        action: 'create',
        summary: `Recorded ${paymentMode} payment of ₹${amountPaid.toFixed(2)} on ${paymentDate}${referenceNumber ? ` (Ref: ${referenceNumber})` : ''}`,
        after: { id: paymentId, payment_date: paymentDate, description, amount_paid: amountPaid, payment_mode: paymentMode, reference_number: referenceNumber }
      });

      return { party: await getPartyWithSummary(pId), paymentId };
    },

    async updatePayment(partyId, paymentId, body) {
      const pId = Number(partyId);
      const payId = Number(paymentId);
      const existing = await paymentsCol.findOne({ id: payId, party_id: pId });
      if (!existing) return null;

      const paymentDate = body.payment_date !== undefined ? String(body.payment_date).trim() : existing.payment_date;
      const description = body.description !== undefined ? String(body.description).trim() : existing.description;
      const amountPaid = body.amount_paid !== undefined ? roundMoney(body.amount_paid) : existing.amount_paid;
      const paymentMode = body.payment_mode !== undefined ? String(body.payment_mode).trim() : existing.payment_mode;
      const referenceNumber = body.reference_number !== undefined ? String(body.reference_number).trim() : existing.reference_number;

      if (!Number.isFinite(amountPaid) || amountPaid <= 0) throw Object.assign(new Error('Amount Paid must be greater than zero.'), { status: 400 });
      if (!PAYMENT_MODES.includes(paymentMode)) throw Object.assign(new Error(`Payment Mode must be one of: ${PAYMENT_MODES.join(', ')}.`), { status: 400 });

      const now = new Date().toISOString();
      await paymentsCol.updateOne(
        { id: payId, party_id: pId },
        {
          $set: {
            payment_date: paymentDate,
            description,
            amount_paid: amountPaid,
            payment_mode: paymentMode,
            reference_number: referenceNumber,
            updated_at: now
          }
        }
      );
      await partiesCol.updateOne({ id: pId }, { $set: { updated_at: now } });

      await recordAudit({
        partyId: pId,
        entityType: 'payment',
        entityId: payId,
        action: 'update',
        summary: `Edited payment on ${paymentDate}: ₹${Number(existing.amount_paid).toFixed(2)} → ₹${amountPaid.toFixed(2)} (${paymentMode})`,
        before: existing,
        after: { payment_date: paymentDate, description, amount_paid: amountPaid, payment_mode: paymentMode, reference_number: referenceNumber }
      });

      return getPartyWithSummary(pId);
    },

    async deletePayment(partyId, paymentId) {
      const pId = Number(partyId);
      const payId = Number(paymentId);
      const existing = await paymentsCol.findOne({ id: payId, party_id: pId });
      if (!existing) return null;

      const now = new Date().toISOString();
      await paymentsCol.deleteOne({ id: payId, party_id: pId });
      await partiesCol.updateOne({ id: pId }, { $set: { updated_at: now } });

      await recordAudit({
        partyId: pId,
        entityType: 'payment',
        entityId: payId,
        action: 'delete',
        summary: `Deleted ${existing.payment_mode} payment of ₹${Number(existing.amount_paid).toFixed(2)} dated ${existing.payment_date}`,
        before: existing
      });

      return getPartyWithSummary(pId);
    },

    async getPdfNumberingStatus(financialYear, monthAbbr) {
      const settings = await settingsCol.findOne({ id: 1 });
      const prefixStyle = settings?.pdf_prefix_style || 'fy_start';
      const fy = normalizeFinancialYear(financialYear);
      const month = getMonthAbbrFromInput(monthAbbr);

      const [seqRow, maxStmt, usedStmts] = await Promise.all([
        seqCol.findOne({ financial_year: fy, month_abbr: month }),
        stmtsCol.find({ financial_year: fy, month_abbr: month }).sort({ seq_num: -1 }).limit(1).toArray(),
        stmtsCol.find({ financial_year: fy, month_abbr: month }, { projection: { _id: 0, seq_num: 1, pdf_number: 1, statement_date: 1, party_id: 1 } })
          .sort({ seq_num: 1, id: -1 }).toArray()
      ]);

      const lastSeq = seqRow?.last_seq || 0;
      const maxUsedSeq = Math.max(lastSeq, maxStmt[0]?.seq_num || 0);
      const nextSeq = maxUsedSeq + 1;

      const lastNumber = lastSeq > 0
        ? (seqRow.last_pdf_number || formatPdfNumber(fy, month, lastSeq, prefixStyle))
        : null;
      const nextNumber = formatPdfNumber(fy, month, nextSeq, prefixStyle);

      const partyIds = [...new Set(usedStmts.map((u) => u.party_id))];
      const partyDocs = partyIds.length ? await partiesCol.find({ id: { $in: partyIds } }).toArray() : [];
      const partyMap = new Map(partyDocs.map((p) => [p.id, p.name]));

      return {
        financial_year: fy,
        month_abbr: month,
        prefix_style: prefixStyle,
        last_seq: lastSeq,
        last_number: lastNumber,
        next_seq: nextSeq,
        next_number: nextNumber,
        used_numbers: usedStmts.map((u) => ({
          seq_num: u.seq_num,
          pdf_number: u.pdf_number,
          statement_date: u.statement_date,
          party_name: partyMap.get(u.party_id) || 'Unknown Party'
        }))
      };
    },

    async listStatements({ partyId = null, financialYear = '', month = '', search = '' } = {}) {
      const filter = {};
      if (partyId) filter.party_id = Number(partyId);
      if (financialYear) filter.financial_year = normalizeFinancialYear(String(financialYear));
      if (month) filter.month_abbr = String(month);

      const [stmtDocs, parties, sequences] = await Promise.all([
        stmtsCol.find(filter, { projection: { _id: 0, snapshot_json: 0 } }).sort({ created_at: -1, id: -1 }).toArray(),
        partiesCol.find({}, { projection: { _id: 0, id: 1, name: 1, contact_number: 1 } }).toArray(),
        seqCol.find({}, { projection: { _id: 0 } }).sort({ financial_year: -1, month_abbr: 1 }).toArray()
      ]);

      const partyMap = new Map(parties.map((p) => [p.id, p]));
      let rows = stmtDocs.map((s) => ({
        ...s,
        party_name: partyMap.get(s.party_id)?.name || 'Unknown Party',
        party_contact: partyMap.get(s.party_id)?.contact_number || ''
      }));

      const q = String(search || '').trim().toLowerCase();
      if (q) {
        rows = rows.filter((r) =>
          r.pdf_number.toLowerCase().includes(q) ||
          r.party_name.toLowerCase().includes(q)
        );
      }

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
      const fy = normalizeFinancialYear(financialYear);
      const month = getMonthAbbrFromInput(monthAbbr);
      const settings = await settingsCol.findOne({ id: 1 });
      const prefixStyle = prefixStyleOverride || settings?.pdf_prefix_style || 'fy_start';
      const now = new Date().toISOString();

      let chosenSeq;
      let pdfNumber;
      let isDuplicateOverride = 0;

      if (numberingMode === 'next') {
        // Ensure counter is at least the highest existing seq in statements before atomic $inc
        const highestStmt = await stmtsCol.find({ financial_year: fy, month_abbr: month })
          .sort({ seq_num: -1 }).limit(1).toArray();
        const maxExisting = highestStmt[0]?.seq_num || 0;
        if (maxExisting > 0) {
          await seqCol.updateOne(
            { financial_year: fy, month_abbr: month },
            { $max: { last_seq: maxExisting }, $setOnInsert: { last_pdf_number: '', updated_at: now } },
            { upsert: true }
          );
        }

        // Atomic $inc guarantees concurrent calls receive strictly unique sequence numbers
        let attempts = 0;
        while (attempts < 20) {
          attempts += 1;
          const updatedSeq = await seqCol.findOneAndUpdate(
            { financial_year: fy, month_abbr: month },
            { $inc: { last_seq: 1 }, $set: { updated_at: now } },
            { upsert: true, returnDocument: 'after' }
          );
          chosenSeq = updatedSeq.last_seq;
          pdfNumber = formatPdfNumber(fy, month, chosenSeq, prefixStyle);
          const collision = await stmtsCol.findOne({
            $or: [
              { financial_year: fy, month_abbr: month, seq_num: chosenSeq },
              { pdf_number: pdfNumber }
            ]
          });
          if (!collision) break;
        }
        await seqCol.updateOne(
          { financial_year: fy, month_abbr: month },
          { $set: { last_pdf_number: pdfNumber, updated_at: now } }
        );
      } else {
        if (numberingMode === 'last') {
          const seqRow = await seqCol.findOne({ financial_year: fy, month_abbr: month });
          if (!seqRow || (seqRow.last_seq || 0) <= 0) {
            throw Object.assign(
              new Error(`No previous PDF number exists for ${fy} (${month}). Please use "Generate Next Number (+1)".`),
              { status: 400 }
            );
          }
          chosenSeq = seqRow.last_seq;
          pdfNumber = seqRow.last_pdf_number || formatPdfNumber(fy, month, chosenSeq, prefixStyle);
        } else if (numberingMode === 'manual') {
          const parsedSeq = Math.floor(Number(manualSeq));
          if (!Number.isFinite(parsedSeq) || parsedSeq < 1) {
            throw Object.assign(
              new Error('Manual sequence number must be a positive integer (e.g., 1, 4, 8).'),
              { status: 400 }
            );
          }
          chosenSeq = parsedSeq;
          pdfNumber = formatPdfNumber(fy, month, chosenSeq, prefixStyle);
        } else {
          throw Object.assign(new Error(`Invalid numbering mode: ${numberingMode}`), { status: 400 });
        }

        const dupDocs = await stmtsCol.find({
          $or: [
            { financial_year: fy, month_abbr: month, seq_num: chosenSeq },
            { pdf_number: pdfNumber }
          ]
        }).sort({ id: -1 }).toArray();

        if (dupDocs.length > 0 && !confirmDuplicate) {
          const partyIds = [...new Set(dupDocs.map((d) => d.party_id))];
          const partyDocs = await partiesCol.find({ id: { $in: partyIds } }).toArray();
          const pMap = new Map(partyDocs.map((p) => [p.id, p.name]));
          return {
            ok: false,
            needsConfirmation: true,
            pdfNumber,
            seqNum: chosenSeq,
            duplicates: dupDocs.map((d) => ({
              id: d.id,
              pdf_number: d.pdf_number,
              statement_date: d.statement_date,
              created_at: d.created_at,
              party_name: pMap.get(d.party_id) || 'Unknown Party'
            }))
          };
        }

        isDuplicateOverride = dupDocs.length > 0 ? 1 : 0;

        if (numberingMode === 'manual') {
          const curSeq = await seqCol.findOne({ financial_year: fy, month_abbr: month });
          if (!curSeq || chosenSeq > (curSeq.last_seq || 0)) {
            await seqCol.updateOne(
              { financial_year: fy, month_abbr: month },
              { $set: { last_seq: chosenSeq, last_pdf_number: pdfNumber, updated_at: now } },
              { upsert: true }
            );
          }
        }
      }

      const safeParty = party.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'Party';
      const safePdfNum = pdfNumber.replace(/[^a-zA-Z0-9_-]+/g, '-');
      const fileName = `${safePdfNum}_${safeParty}_${Date.now()}.pdf`;
      const outputPath = path.join(pdfDir, fileName);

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
          pdfNumber,
          statementDate,
          financialYear: fy,
          monthAbbr: month,
          dateFrom,
          dateTo,
          theme,
          includePaymentHistory,
          includeBankDetails,
          includeSignatureStamp,
          customRemarks
        }
      };

      const stmtId = await nextId('statements');
      const stmtDoc = {
        id: stmtId,
        party_id: party.id,
        pdf_number: pdfNumber,
        financial_year: fy,
        month_abbr: month,
        seq_num: chosenSeq,
        statement_date: statementDate,
        date_from: dateFrom,
        date_to: dateTo,
        opening_balance: ledger.openingBalance,
        total_due: ledger.totalDue,
        total_paid: ledger.totalPaid,
        closing_balance: ledger.closingBalance,
        theme,
        include_payment_history: includePaymentHistory ? 1 : 0,
        include_bank_details: includeBankDetails ? 1 : 0,
        include_signature_stamp: includeSignatureStamp ? 1 : 0,
        custom_remarks: customRemarks,
        file_name: fileName,
        file_path: outputPath,
        numbering_mode: numberingMode,
        is_duplicate_override: isDuplicateOverride,
        snapshot_json: JSON.stringify(snapshot),
        created_at: now
      };
      await stmtsCol.insertOne(stmtDoc);

      await recordAudit({
        partyId: party.id,
        entityType: 'statement',
        entityId: stmtId,
        action: 'generate_pdf',
        summary: `Generated Statement PDF ${pdfNumber} (${numberingMode}) — Closing Outstanding: ₹${ledger.closingBalance.toFixed(2)}`,
        after: {
          statement_id: stmtId,
          pdf_number: pdfNumber,
          closing_balance: ledger.closingBalance
        }
      });

      const numberingStatus = await this.getPdfNumberingStatus(fy, month);
      const { snapshot_json, _id, ...cleanStmt } = stmtDoc;
      return {
        ok: true,
        statement: { ...cleanStmt, party_name: party.name },
        filePath: outputPath,
        numberingStatus
      };
    },

    async getStatementById(id) {
      return stmtsCol.findOne({ id: Number(id) }, { projection: { _id: 0 } });
    },

    async deleteStatement(id) {
      const stmtId = Number(id);
      const stmt = await stmtsCol.findOne({ id: stmtId }, { projection: { _id: 0 } });
      if (!stmt) return null;

      await stmtsCol.deleteOne({ id: stmtId });
      try {
        if (stmt.file_path && fs.existsSync(stmt.file_path)) {
          fs.unlinkSync(stmt.file_path);
        }
      } catch { /* ignore */ }

      await recordAudit({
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
      let settings = await settingsCol.findOne({ id: 1 }, { projection: { _id: 0 } });
      if (!settings) {
        settings = defaultSettingsDoc();
        await settingsCol.insertOne(settings);
      }

      const [hasLogoAsset, hasSigAsset, hasStampAsset] = await Promise.all([
        ensureAssetRestoredToDisk('logo', settings.logo_path),
        ensureAssetRestoredToDisk('signature', settings.signature_path),
        ensureAssetRestoredToDisk('stamp', settings.stamp_path)
      ]);

      const refreshed = await settingsCol.findOne({ id: 1 }, { projection: { _id: 0 } });
      return {
        ...refreshed,
        has_logo: Boolean(hasLogoAsset),
        has_signature: Boolean(hasSigAsset),
        has_stamp: Boolean(hasStampAsset)
      };
    },

    async updateSettings(b) {
      const existing = (await settingsCol.findOne({ id: 1 })) || defaultSettingsDoc();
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

      await settingsCol.updateOne(
        { id: 1 },
        {
          $set: {
            company_name: next.company_name || 'Your Company Name Pvt. Ltd.',
            address: next.address,
            phone: next.phone,
            email: next.email,
            gstin: next.gstin.toUpperCase(),
            bank_name: next.bank_name,
            account_name: next.account_name,
            account_number: next.account_number,
            ifsc_code: next.ifsc_code.toUpperCase(),
            branch: next.branch,
            upi_id: next.upi_id,
            payment_instructions: next.payment_instructions,
            terms_conditions: next.terms_conditions,
            signature_label: next.signature_label || 'Authorized Signatory',
            stamp_label: next.stamp_label || 'Company Stamp / Seal',
            default_theme: ['navy', 'green', 'black_gold'].includes(next.default_theme) ? next.default_theme : 'navy',
            pdf_prefix_style: ['fy_start', 'fy_full', 'fy_dash'].includes(next.pdf_prefix_style) ? next.pdf_prefix_style : 'fy_start',
            updated_at: now
          }
        },
        { upsert: true }
      );

      await recordAudit({
        entityType: 'settings',
        entityId: 1,
        action: 'update',
        summary: 'Updated company profile & PDF configuration'
      });

      return this.getSettings();
    },

    async saveAsset(kind, filePath) {
      const col = `${kind}_path`;
      const existing = await settingsCol.findOne({ id: 1 });
      if (existing?.[col] && existing[col] !== filePath && fs.existsSync(existing[col])) {
        try { fs.unlinkSync(existing[col]); } catch { /* ignore */ }
      }
      const buf = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase() || '.png';
      await Promise.all([
        assetsCol.updateOne(
          { kind },
          { $set: { kind, ext, data: buf, updated_at: new Date().toISOString() } },
          { upsert: true }
        ),
        settingsCol.updateOne({ id: 1 }, { $set: { [col]: filePath, updated_at: new Date().toISOString() } })
      ]);
    },

    async removeAsset(kind) {
      const col = `${kind}_path`;
      const existing = await settingsCol.findOne({ id: 1 });
      if (existing?.[col] && fs.existsSync(existing[col])) {
        try { fs.unlinkSync(existing[col]); } catch { /* ignore */ }
      }
      await Promise.all([
        assetsCol.deleteOne({ kind }),
        settingsCol.updateOne({ id: 1 }, { $set: { [col]: '', updated_at: new Date().toISOString() } })
      ]);
    },

    async getAssetPath(kind) {
      const settings = await settingsCol.findOne({ id: 1 });
      const resolved = await ensureAssetRestoredToDisk(kind, settings?.[`${kind}_path`]);
      return resolved ? path.resolve(resolved) : null;
    },

    async exportBackup() {
      const [company_settings, parties, charges, payments, pdf_sequences, statements, audit_logs] = await Promise.all([
        settingsCol.findOne({ id: 1 }, { projection: { _id: 0 } }),
        partiesCol.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
        chargesCol.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
        paymentsCol.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
        seqCol.find({}, { projection: { _id: 0 } }).sort({ financial_year: 1, month_abbr: 1 }).toArray(),
        stmtsCol.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
        auditCol.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray()
      ]);

      return {
        version: 1,
        exported_at: new Date().toISOString(),
        company_settings: company_settings || defaultSettingsDoc(),
        parties,
        charges,
        payments,
        pdf_sequences,
        statements,
        audit_logs
      };
    },

    async restoreBackup(data, { auditSummary } = {}) {
      if (!data || typeof data !== 'object' || !Array.isArray(data.parties)) {
        throw Object.assign(new Error('Invalid backup file format.'), { status: 400 });
      }

      await Promise.all([
        stmtsCol.deleteMany({}),
        paymentsCol.deleteMany({}),
        chargesCol.deleteMany({}),
        partiesCol.deleteMany({}),
        seqCol.deleteMany({}),
        auditCol.deleteMany({})
      ]);

      if (data.company_settings) {
        const s = data.company_settings;
        await settingsCol.updateOne(
          { id: 1 },
          {
            $set: {
              company_name: s.company_name || 'Your Company Name Pvt. Ltd.',
              address: s.address || '',
              phone: s.phone || '',
              email: s.email || '',
              gstin: s.gstin || '',
              bank_name: s.bank_name || '',
              account_name: s.account_name || '',
              account_number: s.account_number || '',
              ifsc_code: s.ifsc_code || '',
              branch: s.branch || '',
              upi_id: s.upi_id || '',
              payment_instructions: s.payment_instructions || '',
              terms_conditions: s.terms_conditions || '1. Please report any discrepancy within 7 days of receipt.',
              signature_label: s.signature_label || 'Authorized Signatory',
              stamp_label: s.stamp_label || 'Company Stamp / Seal',
              default_theme: s.default_theme || 'navy',
              pdf_prefix_style: s.pdf_prefix_style || 'fy_start',
              updated_at: new Date().toISOString()
            }
          },
          { upsert: true }
        );
      }

      if (data.parties.length) {
        const docs = data.parties.map((p) => ({
          id: Number(p.id),
          name: p.name,
          address: p.address || '',
          contact_number: p.contact_number || '',
          gstin: p.gstin || '',
          opening_balance: Number(p.opening_balance || 0),
          manual_amount_due: Number(p.manual_amount_due || 0),
          statement_date: p.statement_date || '',
          financial_year: p.financial_year || '',
          notes: p.notes || '',
          created_at: p.created_at || new Date().toISOString(),
          updated_at: p.updated_at || new Date().toISOString()
        }));
        await partiesCol.insertMany(docs);
        await syncCounter('parties', Math.max(...docs.map((d) => d.id)));
      }

      if (data.charges?.length) {
        const docs = data.charges.map((c) => ({
          id: Number(c.id),
          party_id: Number(c.party_id),
          charge_date: c.charge_date,
          description: c.description,
          amount: Number(c.amount || 0),
          reference_number: c.reference_number || '',
          ...(c.client_request_id ? { client_request_id: c.client_request_id } : {}),
          created_at: c.created_at || new Date().toISOString(),
          updated_at: c.updated_at || new Date().toISOString()
        }));
        await chargesCol.insertMany(docs);
        await syncCounter('charges', Math.max(...docs.map((d) => d.id)));
      }

      if (data.payments?.length) {
        const docs = data.payments.map((pay) => ({
          id: Number(pay.id),
          party_id: Number(pay.party_id),
          payment_date: pay.payment_date,
          description: pay.description || '',
          amount_paid: Number(pay.amount_paid || 0),
          payment_mode: pay.payment_mode || 'Other',
          reference_number: pay.reference_number || '',
          ...(pay.client_request_id ? { client_request_id: pay.client_request_id } : {}),
          created_at: pay.created_at || new Date().toISOString(),
          updated_at: pay.updated_at || new Date().toISOString()
        }));
        await paymentsCol.insertMany(docs);
        await syncCounter('payments', Math.max(...docs.map((d) => d.id)));
      }

      if (data.pdf_sequences?.length) {
        await seqCol.insertMany(
          data.pdf_sequences.map((seq) => ({
            financial_year: seq.financial_year,
            month_abbr: seq.month_abbr,
            last_seq: Number(seq.last_seq || 0),
            last_pdf_number: seq.last_pdf_number || '',
            updated_at: seq.updated_at || new Date().toISOString()
          }))
        );
      }

      if (data.statements?.length) {
        const docs = data.statements.map((st) => ({
          id: Number(st.id),
          party_id: Number(st.party_id),
          pdf_number: st.pdf_number,
          financial_year: st.financial_year,
          month_abbr: st.month_abbr,
          seq_num: Number(st.seq_num),
          statement_date: st.statement_date,
          date_from: st.date_from || '',
          date_to: st.date_to || '',
          opening_balance: Number(st.opening_balance || 0),
          total_due: Number(st.total_due || 0),
          total_paid: Number(st.total_paid || 0),
          closing_balance: Number(st.closing_balance || 0),
          theme: st.theme || 'navy',
          include_payment_history: st.include_payment_history ?? 1,
          include_bank_details: st.include_bank_details ?? 1,
          include_signature_stamp: st.include_signature_stamp ?? 1,
          custom_remarks: st.custom_remarks || '',
          file_name: st.file_name,
          file_path: st.file_path || path.join(pdfDir, st.file_name),
          numbering_mode: st.numbering_mode || 'next',
          is_duplicate_override: st.is_duplicate_override || 0,
          snapshot_json: st.snapshot_json || '{}',
          created_at: st.created_at || new Date().toISOString()
        }));
        await stmtsCol.insertMany(docs);
        await syncCounter('statements', Math.max(...docs.map((d) => d.id)));
      }

      await recordAudit({
        entityType: 'backup',
        action: 'restore',
        summary: auditSummary || `Restored backup (${data.parties.length} parties, ${(data.payments || []).length} payments, ${(data.statements || []).length} statements)`
      });

      return { restored: true, partiesCount: data.parties.length };
    }
  };

  return store;
}
