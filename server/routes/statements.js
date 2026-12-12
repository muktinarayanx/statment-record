import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectFinancialYear,
  getMonthAbbr,
  normalizeFinancialYear,
  todayISO
} from '../utils/fyUtils.js';
import { buildStatementLedgerData, generateStatementPdf } from '../pdf/statementPdf.js';

export function createStatementsRouter(store) {
  const router = express.Router();

  router.get('/numbers/status', async (req, res) => {
    const date = String(req.query.date || todayISO());
    const fy = req.query.financialYear
      ? normalizeFinancialYear(String(req.query.financialYear))
      : detectFinancialYear(date);
    const month = req.query.month
      ? String(req.query.month)
      : getMonthAbbr(date);

    const status = await store.getPdfNumberingStatus(fy, month);
    res.json(status);
  });

  router.get('/', async (req, res) => {
    const data = await store.listStatements({
      partyId: req.query.partyId,
      financialYear: req.query.financialYear,
      month: req.query.month,
      search: req.query.search
    });
    res.json(data);
  });

  router.post('/generate', async (req, res) => {
    const body = req.body || {};
    const party = await store.getPartySummary(body.partyId);
    if (!party) {
      return res.status(404).json({ error: 'Party not found.' });
    }

    const statementDate = String(body.statementDate || party.statement_date || todayISO()).trim();
    const financialYear = body.financialYear
      ? normalizeFinancialYear(body.financialYear)
      : detectFinancialYear(statementDate);
    const monthAbbr = body.monthAbbr
      ? String(body.monthAbbr).trim()
      : getMonthAbbr(statementDate);

    const numberingMode = String(body.numberingMode || 'next');
    const manualSeq = body.manualSeq !== undefined && body.manualSeq !== '' ? Number(body.manualSeq) : null;
    const prefixStyleOverride = body.prefixStyle || null;
    const confirmDuplicate = Boolean(body.confirmDuplicate);

    const dateFrom = String(body.dateFrom || '').trim();
    const dateTo = String(body.dateTo || '').trim();
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return res.status(400).json({ error: 'Start date cannot be later than End date.' });
    }

    const theme = ['navy', 'green', 'black_gold'].includes(body.theme) ? body.theme : 'navy';
    const includePaymentHistory = body.includePaymentHistory !== false;
    const includeBankDetails = body.includeBankDetails !== false;
    const includeSignatureStamp = body.includeSignatureStamp !== false;
    const customRemarks = String(body.customRemarks || '').trim();

    const company = await store.getSettings();
    const ledger = buildStatementLedgerData(party, { dateFrom, dateTo, statementDate });

    const outcome = await store.createStatementWithNumber({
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
    });

    if (!outcome.ok && outcome.needsConfirmation) {
      return res.status(409).json({
        needsConfirmation: true,
        pdfNumber: outcome.pdfNumber,
        seqNum: outcome.seqNum,
        duplicates: outcome.duplicates,
        message: `PDF Number "${outcome.pdfNumber}" has already been used. Confirm to generate with this number anyway.`
      });
    }

    await generateStatementPdf({
      outputPath: outcome.filePath,
      company,
      party,
      ledger,
      pdfNumber: outcome.statement.pdf_number,
      statementDate,
      financialYear: outcome.statement.financial_year,
      dateFrom,
      dateTo,
      themeKey: theme,
      includePaymentHistory,
      includeBankDetails,
      includeSignatureStamp,
      customRemarks
    });

    res.status(201).json({
      statement: outcome.statement,
      numberingStatus: outcome.numberingStatus
    });
  });

  router.post('/:id/regenerate', async (req, res) => {
    const stmt = await store.getStatementById(req.params.id);
    if (!stmt) return res.status(404).json({ error: 'Statement not found.' });

    const body = req.body || {};
    const useLatestPartyData = Boolean(body.useLatestPartyData);
    const snapshot = JSON.parse(stmt.snapshot_json);
    const company = (await store.getSettings()) || snapshot.company;

    let partyObj = snapshot.party;
    let ledgerObj = snapshot.ledger;

    if (useLatestPartyData) {
      const freshParty = await store.getPartySummary(stmt.party_id);
      if (freshParty) {
        partyObj = freshParty;
        ledgerObj = buildStatementLedgerData(freshParty, {
          dateFrom: stmt.date_from,
          dateTo: stmt.date_to,
          statementDate: stmt.statement_date
        });
      }
    }

    const theme = ['navy', 'green', 'black_gold'].includes(body.theme) ? body.theme : stmt.theme;
    const includePaymentHistory = body.includePaymentHistory !== undefined
      ? Boolean(body.includePaymentHistory)
      : Boolean(stmt.include_payment_history);
    const includeBankDetails = body.includeBankDetails !== undefined
      ? Boolean(body.includeBankDetails)
      : Boolean(stmt.include_bank_details);
    const includeSignatureStamp = body.includeSignatureStamp !== undefined
      ? Boolean(body.include_signature_stamp)
      : Boolean(stmt.include_signature_stamp);
    const customRemarks = body.customRemarks !== undefined ? String(body.customRemarks) : stmt.custom_remarks;

    const targetPath = path.join(store.pdfDir, stmt.file_name);

    await generateStatementPdf({
      outputPath: targetPath,
      company,
      party: partyObj,
      ledger: ledgerObj,
      pdfNumber: stmt.pdf_number,
      statementDate: stmt.statement_date,
      financialYear: stmt.financial_year,
      dateFrom: stmt.date_from,
      dateTo: stmt.date_to,
      themeKey: theme,
      includePaymentHistory,
      includeBankDetails,
      includeSignatureStamp,
      customRemarks
    });

    res.json({ regenerated: true, pdfNumber: stmt.pdf_number, statementId: stmt.id });
  });

  router.get('/:id/download', async (req, res) => {
    const stmt = await store.getStatementById(req.params.id);
    if (!stmt) return res.status(404).json({ error: 'Statement not found.' });

    const targetPath = fs.existsSync(stmt.file_path)
      ? stmt.file_path
      : path.join(store.pdfDir, stmt.file_name);

    if (!fs.existsSync(targetPath)) {
      const snapshot = JSON.parse(stmt.snapshot_json);
      const company = (await store.getSettings()) || snapshot.company || {};
      await generateStatementPdf({
        outputPath: targetPath,
        company,
        party: snapshot.party,
        ledger: snapshot.ledger,
        pdfNumber: stmt.pdf_number,
        statementDate: stmt.statement_date,
        financialYear: stmt.financial_year,
        dateFrom: stmt.date_from,
        dateTo: stmt.date_to,
        themeKey: stmt.theme,
        includePaymentHistory: Boolean(stmt.include_payment_history),
        includeBankDetails: Boolean(stmt.include_bank_details),
        includeSignatureStamp: Boolean(stmt.include_signature_stamp),
        customRemarks: stmt.custom_remarks
      });
    }

    const inline = req.query.inline === '1';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${stmt.file_name}"`
    );
    fs.createReadStream(targetPath).pipe(res);
  });

  router.delete('/:id', async (req, res) => {
    const deleted = await store.deleteStatement(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Statement not found.' });
    res.json({ deleted: true });
  });

  return router;
}
