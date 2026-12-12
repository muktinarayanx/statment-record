import express from 'express';
import { generatePartyLedgerCsv, generatePartyLedgerExcel } from '../utils/csvExport.js';

export function createPartiesRouter(store) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const parties = await store.listParties({
      search: req.query.search,
      status: req.query.status,
      sort: req.query.sort
    });
    res.json({ parties });
  });

  router.post('/', async (req, res) => {
    const party = await store.createParty(req.body || {});
    res.status(201).json({ party });
  });

  router.get('/:id', async (req, res) => {
    const details = await store.getPartyDetails(req.params.id);
    if (!details) return res.status(404).json({ error: 'Party not found.' });
    res.json(details);
  });

  router.put('/:id', async (req, res) => {
    const updated = await store.updateParty(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Party not found.' });
    res.json({ party: updated });
  });

  router.delete('/:id', async (req, res) => {
    const deleted = await store.deleteParty(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Party not found.' });
    res.json({ deleted: true });
  });

  // Charges / Debits
  router.post('/:id/charges', async (req, res) => {
    const result = await store.addCharge(req.params.id, req.body || {});
    if (!result) return res.status(404).json({ error: 'Party not found.' });
    res.status(result.deduplicated ? 200 : 201).json(result);
  });

  router.put('/:id/charges/:chargeId', async (req, res) => {
    const party = await store.updateCharge(req.params.id, req.params.chargeId, req.body || {});
    if (!party) return res.status(404).json({ error: 'Charge entry not found.' });
    res.json({ party });
  });

  router.delete('/:id/charges/:chargeId', async (req, res) => {
    const party = await store.deleteCharge(req.params.id, req.params.chargeId);
    if (!party) return res.status(404).json({ error: 'Charge entry not found.' });
    res.json({ party });
  });

  // Payments / Credits
  router.post('/:id/payments', async (req, res) => {
    const result = await store.addPayment(req.params.id, req.body || {});
    if (!result) return res.status(404).json({ error: 'Party not found.' });
    res.status(result.deduplicated ? 200 : 201).json(result);
  });

  router.put('/:id/payments/:paymentId', async (req, res) => {
    const party = await store.updatePayment(req.params.id, req.params.paymentId, req.body || {});
    if (!party) return res.status(404).json({ error: 'Payment record not found.' });
    res.json({ party });
  });

  router.delete('/:id/payments/:paymentId', async (req, res) => {
    const party = await store.deletePayment(req.params.id, req.params.paymentId);
    if (!party) return res.status(404).json({ error: 'Payment record not found.' });
    res.json({ party });
  });

  // Exports
  router.get('/:id/export/csv', async (req, res) => {
    const party = await store.getPartySummary(req.params.id);
    if (!party) return res.status(404).json({ error: 'Party not found.' });

    const csv = generatePartyLedgerCsv(party);
    const safeName = party.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}_ledger.csv"`);
    res.send(csv);
  });

  router.get('/:id/export/xlsx', async (req, res) => {
    const party = await store.getPartySummary(req.params.id);
    if (!party) return res.status(404).json({ error: 'Party not found.' });

    const company = await store.getSettings();
    const buffer = await generatePartyLedgerExcel(party, company);
    const safeName = party.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}_ledger.xlsx"`);
    res.send(Buffer.from(buffer));
  });

  return router;
}
