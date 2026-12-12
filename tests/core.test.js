import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import { amountToIndianWords, formatINR } from '../server/utils/indianCurrency.js';
import { detectFinancialYear, formatPdfNumber, getMonthAbbr } from '../server/utils/fyUtils.js';
import { createApp, isConfiguredMongoUri } from '../server/index.js';
import { buildStatementLedgerData, generateStatementPdf } from '../server/pdf/statementPdf.js';
import { generatePartyLedgerCsv, generatePartyLedgerExcel } from '../server/utils/csvExport.js';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'party-ledger-test-'));
}

async function startTestServer(dataDir) {
  const { app, store } = await createApp({ dataDir });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, store, baseUrl };
}

async function apiJson(baseUrl, pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

test('Indian currency words and formatting', () => {
  assert.equal(amountToIndianWords(0), 'Rupees Zero Only');
  assert.equal(amountToIndianWords(125450), 'Rupees One Lakh Twenty Five Thousand Four Hundred Fifty Only');
  assert.equal(amountToIndianWords(20304050.75), 'Rupees Two Crore Three Lakh Four Thousand Fifty and Seventy Five Paise Only');
  assert.equal(formatINR(125450), '₹1,25,450.00');
});

test('Financial year detection & PDF number formatting', () => {
  assert.equal(detectFinancialYear('2026-12-12'), '2026/2027');
  assert.equal(detectFinancialYear('2027-02-15'), '2026/2027');
  assert.equal(detectFinancialYear('2026-03-31'), '2025/2026');
  assert.equal(getMonthAbbr('2027-02-15'), 'Feb');
  assert.equal(formatPdfNumber('2026/2027', 'Feb', 8, 'fy_start'), '2026/Feb/08');
  assert.equal(formatPdfNumber('2026/2027', 'Feb', 8, 'fy_full'), '2026/2027/Feb/08');
});

test('MongoDB URI placeholder & format detection', () => {
  assert.equal(isConfiguredMongoUri(''), false);
  assert.equal(isConfiguredMongoUri('mongodb+srv://foradvance700_db_user:<db_password>@statmet-record.tgflvih.mongodb.net/'), false);
  assert.equal(isConfiguredMongoUri('mongodb+srv://foradvance700_db_user:MySecret123@statmet-record.tgflvih.mongodb.net/party_ledger'), true);
});

test('End-to-end API: Party calculations, chronological payments, Option A/B/Manual numbering, concurrency safety, and multi-page A4 PDF', async () => {
  const tmpDir = createTempDir();
  const { server, store, baseUrl } = await startTestServer(tmpDir);

  try {
    // 1. Create party
    const createRes = await apiJson(baseUrl, '/api/parties', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Apex Industrial Corp',
        address: 'Plot 14, MIDC, Pune 411018',
        contact_number: '9876543210',
        gstin: '27AABCU9603R1ZM',
        opening_balance: 50000,
        manual_amount_due: 25000,
        statement_date: '2026-12-12',
        financial_year: '2026/2027'
      })
    });
    assert.equal(createRes.status, 201);
    const partyId = createRes.body.party.id;
    assert.equal(createRes.body.party.remaining_outstanding, 75000);

    // 2. Add itemized charge & multiple date-wise payments out of chronological order
    await apiJson(baseUrl, `/api/parties/${partyId}/charges`, {
      method: 'POST',
      body: JSON.stringify({
        charge_date: '2026-12-01',
        description: 'Invoice #INV-101',
        amount: 45000,
        reference_number: 'INV-101'
      })
    });

    await apiJson(baseUrl, `/api/parties/${partyId}/payments`, {
      method: 'POST',
      body: JSON.stringify({
        payment_date: '2026-12-10',
        description: 'Second Installment',
        amount_paid: 20000,
        payment_mode: 'UPI',
        reference_number: 'UTR999'
      })
    });

    await apiJson(baseUrl, `/api/parties/${partyId}/payments`, {
      method: 'POST',
      body: JSON.stringify({
        payment_date: '2026-12-03',
        description: 'First Installment',
        amount_paid: 15000,
        payment_mode: 'Bank Transfer',
        reference_number: 'NEFT123'
      })
    });

    const partyRes = await apiJson(baseUrl, `/api/parties/${partyId}`);
    assert.equal(partyRes.status, 200);
    // Chronological order check
    assert.equal(partyRes.body.party.payments[0].payment_date, '2026-12-03');
    assert.equal(partyRes.body.party.payments[1].payment_date, '2026-12-10');
    // Formula check: Opening (50000) + Due (25000 + 45000 = 70000) - Paid (35000) = 85000
    assert.equal(partyRes.body.party.total_amount_due, 70000);
    assert.equal(partyRes.body.party.total_amount_paid, 35000);
    assert.equal(partyRes.body.party.remaining_outstanding, 85000);

    // 3. Generate first PDF using Option B (+1) -> 2026/Dec/01
    const gen1 = await apiJson(baseUrl, '/api/statements/generate', {
      method: 'POST',
      body: JSON.stringify({
        partyId,
        statementDate: '2026-12-12',
        financialYear: '2026/2027',
        monthAbbr: 'Dec',
        numberingMode: 'next',
        theme: 'navy'
      })
    });
    assert.equal(gen1.status, 201);
    assert.equal(gen1.body.statement.pdf_number, '2026/Dec/01');
    assert.equal(gen1.body.numberingStatus.last_number, '2026/Dec/01');
    assert.equal(gen1.body.numberingStatus.next_number, '2026/Dec/02');

    // 4. Option A (Use Last Number) without confirmation returns 409 needsConfirmation
    const genLastWarn = await apiJson(baseUrl, '/api/statements/generate', {
      method: 'POST',
      body: JSON.stringify({
        partyId,
        statementDate: '2026-12-12',
        financialYear: '2026/2027',
        monthAbbr: 'Dec',
        numberingMode: 'last'
      })
    });
    assert.equal(genLastWarn.status, 409);
    assert.equal(genLastWarn.body.needsConfirmation, true);
    assert.equal(genLastWarn.body.pdfNumber, '2026/Dec/01');

    // 5. Option A confirmed -> reuses 2026/Dec/01 and does NOT increment sequence!
    const genLastOk = await apiJson(baseUrl, '/api/statements/generate', {
      method: 'POST',
      body: JSON.stringify({
        partyId,
        statementDate: '2026-12-12',
        financialYear: '2026/2027',
        monthAbbr: 'Dec',
        numberingMode: 'last',
        confirmDuplicate: true,
        theme: 'green'
      })
    });
    assert.equal(genLastOk.status, 201);
    assert.equal(genLastOk.body.statement.pdf_number, '2026/Dec/01');
    assert.equal(genLastOk.body.numberingStatus.next_number, '2026/Dec/02');

    // 6. Separate month bucket maintains separate sequence
    const genNov = await apiJson(baseUrl, '/api/statements/generate', {
      method: 'POST',
      body: JSON.stringify({
        partyId,
        statementDate: '2026-11-28',
        financialYear: '2026/2027',
        monthAbbr: 'Nov',
        numberingMode: 'next',
        theme: 'black_gold'
      })
    });
    assert.equal(genNov.status, 201);
    assert.equal(genNov.body.statement.pdf_number, '2026/Nov/01');

    // Verify Dec bucket stayed at last=01, next=02
    const decStatus = await apiJson(baseUrl, '/api/statements/numbers/status?financialYear=2026/2027&month=Dec');
    assert.equal(decStatus.body.last_number, '2026/Dec/01');
    assert.equal(decStatus.body.next_number, '2026/Dec/02');

    // 7. Concurrency test: fire 5 simultaneous Option B (+1) generations for Dec
    const concurrentResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        apiJson(baseUrl, '/api/statements/generate', {
          method: 'POST',
          body: JSON.stringify({
            partyId,
            statementDate: '2026-12-12',
            financialYear: '2026/2027',
            monthAbbr: 'Dec',
            numberingMode: 'next'
          })
        })
      )
    );
    const issuedNums = concurrentResults.map((r) => {
      assert.equal(r.status, 201);
      return r.body.statement.pdf_number;
    }).sort();
    assert.deepEqual(issuedNums, [
      '2026/Dec/02',
      '2026/Dec/03',
      '2026/Dec/04',
      '2026/Dec/05',
      '2026/Dec/06'
    ]);

    // 8. Verify PDF download streams valid PDF
    const dlRes = await fetch(`${baseUrl}/api/statements/${gen1.body.statement.id}/download`);
    assert.equal(dlRes.status, 200);
    const pdfBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');

    // 9. Compact single-page check (10 transactions) & Multi-page PDF stress test (45 transactions)
    const tenLedger = buildStatementLedgerData({
      opening_balance: 50000,
      manual_amount_due: 25000,
      charges: [],
      payments: Array.from({ length: 10 }, (_, i) => ({
        id: i + 1,
        payment_date: `2026-12-${String(i + 1).padStart(2, '0')}`,
        description: `Payment #${i + 1}`,
        amount_paid: 2000,
        payment_mode: 'UPI',
        reference_number: `UTR${100 + i}`
      }))
    });
    const tenPdfPath = path.join(tmpDir, 'singlepage.pdf');
    const tenPdfRes = await generateStatementPdf({
      outputPath: tenPdfPath,
      company: { company_name: 'Test Corp', gstin: '27AABCU9603R1ZM', bank_name: 'HDFC Bank', account_number: '123456789' },
      party: { name: 'Single Page Party', address: 'Mumbai' },
      ledger: tenLedger,
      pdfNumber: '2026/Dec/98',
      statementDate: '2026-12-12',
      financialYear: '2026/2027'
    });
    assert.equal(tenPdfRes.totalPages, 1, `Expected 1 page for 10 transactions, got ${tenPdfRes.totalPages}`);
    const tenRaw = fs.readFileSync(tenPdfPath, 'latin1');
    const tenPageCount = (tenRaw.match(/\/Type\s*\/Page\b/g) || []).length;
    assert.equal(tenPageCount, 1, `Expected 1 physical /Page object in PDF binary, got ${tenPageCount}`);

    const manyPayments = Array.from({ length: 45 }, (_, i) => ({
      id: i + 1,
      payment_date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
      description: `Installment Payment #${i + 1}`,
      amount_paid: 1000,
      payment_mode: 'UPI',
      reference_number: `UTR${1000 + i}`
    }));
    const bigLedger = buildStatementLedgerData({
      opening_balance: 100000,
      manual_amount_due: 50000,
      charges: [],
      payments: manyPayments
    });
    assert.equal(bigLedger.closingBalance, 105000);
    const bigPdfPath = path.join(tmpDir, 'multipage.pdf');
    const { totalPages } = await generateStatementPdf({
      outputPath: bigPdfPath,
      company: { company_name: 'Test Corp', gstin: '27AABCU9603R1ZM', bank_name: 'HDFC Bank', account_number: '123456789' },
      party: { name: 'Multi Page Party', address: 'Mumbai' },
      ledger: bigLedger,
      pdfNumber: '2026/Dec/99',
      statementDate: '2026-12-12',
      financialYear: '2026/2027'
    });
    assert.ok(totalPages >= 2, `Expected multi-page PDF, got ${totalPages} pages`);
    const bigRaw = fs.readFileSync(bigPdfPath, 'latin1');
    const bigPageCount = (bigRaw.match(/\/Type\s*\/Page\b/g) || []).length;
    assert.equal(bigPageCount, totalPages, `Expected physical /Page count (${bigPageCount}) to match totalPages (${totalPages})`);
    assert.ok(fs.statSync(bigPdfPath).size > 2000);

    // 10. CSV & Excel export test
    const csvStr = generatePartyLedgerCsv(partyRes.body.party);
    assert.ok(csvStr.includes('Apex Industrial Corp'));
    assert.ok(csvStr.includes('85000.00'));
    const xlsxBuf = await generatePartyLedgerExcel(partyRes.body.party, { company_name: 'Test Corp' });
    assert.ok(xlsxBuf.byteLength > 1000);

    // 11. Audit logs recorded
    assert.ok(partyRes.body.auditLogs.length >= 4);
  } finally {
    await store.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
