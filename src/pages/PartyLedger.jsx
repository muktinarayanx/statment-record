import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Save,
  FileDown,
  FileSpreadsheet,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  RefreshCw,
  Eye,
  History,
  Receipt,
  CreditCard,
  FileText,
  ListOrdered
} from 'lucide-react';
import { api } from '../api/client.js';
import {
  PAYMENT_MODES,
  detectFinancialYear,
  formatDateTime,
  formatDisplayDate,
  formatINR,
  roundMoney,
  todayISO
} from '../utils/format.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import PdfGeneratorModal from '../components/PdfGeneratorModal.jsx';

export default function PartyLedger({ partyId, settings, onBack, onSettingsUpdated, notify }) {
  const [party, setParty] = useState(null);
  const [statements, setStatements] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingParty, setSavingParty] = useState(false);

  // Editable party & financial fields
  const [form, setForm] = useState({
    name: '',
    address: '',
    contact_number: '',
    gstin: '',
    statement_date: todayISO(),
    financial_year: detectFinancialYear(todayISO()),
    opening_balance: '0',
    manual_amount_due: '0'
  });
  const [dirty, setDirty] = useState(false);

  // Active section tab
  const [activeTab, setActiveTab] = useState('payments'); // 'payments' | 'charges' | 'ledger' | 'statements' | 'audit'

  // Add / Edit Payment state
  const [showAddPayment, setShowAddPayment] = useState(false);
  const [newPayment, setNewPayment] = useState({
    payment_date: todayISO(),
    description: '',
    amount_paid: '',
    payment_mode: 'Bank Transfer',
    reference_number: ''
  });
  const [editingPaymentId, setEditingPaymentId] = useState(null);
  const [editPaymentDraft, setEditPaymentDraft] = useState({});
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Add / Edit Charge state
  const [showAddCharge, setShowAddCharge] = useState(false);
  const [newCharge, setNewCharge] = useState({
    charge_date: todayISO(),
    description: '',
    amount: '',
    reference_number: ''
  });
  const [editingChargeId, setEditingChargeId] = useState(null);
  const [editChargeDraft, setEditChargeDraft] = useState({});

  // Confirmations & Modals
  const [confirmDelete, setConfirmDelete] = useState(null); // { type: 'payment'|'charge'|'party'|'statement', item }
  const [deleting, setDeleting] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [regeneratingId, setRegeneratingId] = useState(null);

  const loadParty = async () => {
    setLoading(true);
    try {
      const res = await api.getParty(partyId);
      setParty(res.party);
      setStatements(res.statements || []);
      setAuditLogs(res.auditLogs || []);
      setForm({
        name: res.party.name || '',
        address: res.party.address || '',
        contact_number: res.party.contact_number || '',
        gstin: res.party.gstin || '',
        statement_date: res.party.statement_date || todayISO(),
        financial_year: res.party.financial_year || detectFinancialYear(todayISO()),
        opening_balance: String(res.party.opening_balance ?? 0),
        manual_amount_due: String(res.party.manual_amount_due ?? 0)
      });
      setDirty(false);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadParty();
  }, [partyId]);

  const handleFormChange = (field, value) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'statement_date' && value) {
        next.financial_year = detectFinancialYear(value);
      }
      return next;
    });
    setDirty(true);
  };

  const savePartyInfo = async (e) => {
    if (e) e.preventDefault();
    if (!form.name.trim()) {
      notify('Party Name is required.', 'error');
      return;
    }
    setSavingParty(true);
    try {
      const res = await api.updateParty(partyId, {
        name: form.name.trim(),
        address: form.address.trim(),
        contact_number: form.contact_number.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        statement_date: form.statement_date,
        financial_year: form.financial_year,
        opening_balance: Number(form.opening_balance) || 0,
        manual_amount_due: Number(form.manual_amount_due) || 0
      });
      setParty(res.party);
      setDirty(false);
      notify('Party & financial details saved.');
      // Refresh audit logs silently
      const full = await api.getParty(partyId);
      setAuditLogs(full.auditLogs || []);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingParty(false);
    }
  };

  // Dynamic live financial calculation reflecting current form values + persisted entries
  const liveTotals = useMemo(() => {
    const opening = roundMoney(form.opening_balance);
    const manualDue = roundMoney(form.manual_amount_due);
    const itemizedDue = roundMoney(
      (party?.charges || []).reduce((sum, c) => sum + Number(c.amount || 0), 0)
    );
    const totalDue = roundMoney(manualDue + itemizedDue);
    const totalPaid = roundMoney(
      (party?.payments || []).reduce((sum, p) => sum + Number(p.amount_paid || 0), 0)
    );
    const remaining = roundMoney(opening + totalDue - totalPaid);
    return { opening, manualDue, itemizedDue, totalDue, totalPaid, remaining };
  }, [form.opening_balance, form.manual_amount_due, party]);

  // Combined chronological ledger rows for preview tab
  const chronologicalLedger = useMemo(() => {
    if (!party) return [];
    const debits = (party.charges || []).map((c) => ({
      id: `chg-${c.id}`,
      date: c.charge_date,
      particulars: c.reference_number ? `${c.description} (Ref: ${c.reference_number})` : c.description,
      debit: roundMoney(c.amount),
      credit: 0,
      order: 1
    }));
    if (liveTotals.manualDue !== 0) {
      debits.push({
        id: 'manual-due',
        date: form.statement_date || todayISO(),
        particulars: debits.length > 0 ? 'Additional Charges / Base Due' : 'Amount Due / Charges Till Date',
        debit: liveTotals.manualDue,
        credit: 0,
        order: 1
      });
    }
    const credits = (party.payments || []).map((p) => ({
      id: `pay-${p.id}`,
      date: p.payment_date,
      particulars: `${p.description || 'Payment Received'} (Mode: ${p.payment_mode}${p.reference_number ? `, Ref: ${p.reference_number}` : ''})`,
      debit: 0,
      credit: roundMoney(p.amount_paid),
      order: 2
    }));

    const sorted = [...debits, ...credits].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      return a.id.localeCompare(b.id);
    });

    let bal = liveTotals.opening;
    return sorted.map((row) => {
      bal = roundMoney(bal + row.debit - row.credit);
      return { ...row, balance: bal };
    });
  }, [party, liveTotals, form.statement_date]);

  // Payment handlers
  const handleAddPayment = async (e) => {
    e.preventDefault();
    if (submittingPayment) return;
    const amt = Number(newPayment.amount_paid);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Please enter a valid Amount Paid greater than zero.', 'error');
      return;
    }
    setSubmittingPayment(true);
    try {
      const reqId = `pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await api.addPayment(partyId, {
        ...newPayment,
        amount_paid: amt,
        client_request_id: reqId
      });
      setNewPayment({
        payment_date: todayISO(),
        description: '',
        amount_paid: '',
        payment_mode: 'Bank Transfer',
        reference_number: ''
      });
      setShowAddPayment(false);
      notify('Payment recorded and totals updated.');
      await loadParty();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleSavePaymentEdit = async (paymentId) => {
    const amt = Number(editPaymentDraft.amount_paid);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Amount Paid must be greater than zero.', 'error');
      return;
    }
    try {
      await api.updatePayment(partyId, paymentId, {
        ...editPaymentDraft,
        amount_paid: amt
      });
      setEditingPaymentId(null);
      notify('Payment record updated.');
      await loadParty();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // Charge handlers
  const handleAddCharge = async (e) => {
    e.preventDefault();
    const amt = Number(newCharge.amount);
    if (!newCharge.description.trim()) {
      notify('Please enter invoice/charge description.', 'error');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Charge amount must be greater than zero.', 'error');
      return;
    }
    try {
      const reqId = `chg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await api.addCharge(partyId, {
        ...newCharge,
        amount: amt,
        client_request_id: reqId
      });
      setNewCharge({ charge_date: todayISO(), description: '', amount: '', reference_number: '' });
      setShowAddCharge(false);
      notify('Charge/invoice added.');
      await loadParty();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleSaveChargeEdit = async (chargeId) => {
    const amt = Number(editChargeDraft.amount);
    if (!editChargeDraft.description?.trim() || !Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid description and amount greater than zero.', 'error');
      return;
    }
    try {
      await api.updateCharge(partyId, chargeId, { ...editChargeDraft, amount: amt });
      setEditingChargeId(null);
      notify('Charge entry updated.');
      await loadParty();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // Unified Delete Handler
  const executeConfirmDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      if (confirmDelete.type === 'payment') {
        await api.deletePayment(partyId, confirmDelete.item.id);
        notify('Payment record deleted.');
        await loadParty();
      } else if (confirmDelete.type === 'charge') {
        await api.deleteCharge(partyId, confirmDelete.item.id);
        notify('Charge entry deleted.');
        await loadParty();
      } else if (confirmDelete.type === 'statement') {
        await api.deleteStatement(confirmDelete.item.id);
        notify(`Deleted statement ${confirmDelete.item.pdf_number}.`);
        await loadParty();
      } else if (confirmDelete.type === 'party') {
        await api.deleteParty(partyId);
        notify(`Deleted party "${party.name}".`);
        onBack();
      }
      setConfirmDelete(null);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleRegenerateStatement = async (stmt) => {
    setRegeneratingId(stmt.id);
    try {
      await api.regenerateStatement(stmt.id, { useLatestPartyData: false });
      notify(`Statement ${stmt.pdf_number} regenerated cleanly without creating a new number.`);
      window.open(`/api/statements/${stmt.id}/download?inline=1`, '_blank');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setRegeneratingId(null);
    }
  };

  if (loading || !party) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-12 bg-white rounded-2xl border border-slate-200" />
        <div className="h-40 bg-white rounded-2xl border border-slate-200" />
        <div className="h-64 bg-white rounded-2xl border border-slate-200" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
            title="Back to Parties"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 truncate">{party.name}</h2>
              {party.gstin && (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-mono text-[11px] font-semibold">
                  GSTIN: {party.gstin}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              FY {form.financial_year} &bull; Statement Date: {formatDisplayDate(form.statement_date)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/api/parties/${partyId}/export/csv`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <FileDown className="w-3.5 h-3.5" /> CSV
          </a>
          <a
            href={`/api/parties/${partyId}/export/xlsx`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" /> Excel
          </a>
          <button
            type="button"
            onClick={async () => {
              if (dirty) await savePartyInfo();
              setPdfModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-xs sm:text-sm font-semibold shadow-sm"
          >
            <FileText className="w-4 h-4" />
            Generate PDF Statement
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete({ type: 'party', item: party })}
            className="p-2 rounded-xl border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50 hover:border-red-200"
            title="Delete Party"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Section 1 & Section 2: Party Information + Financial Information */}
      <form onSubmit={savePartyInfo} className="space-y-6">
        {/* Financial Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              1. Opening Outstanding Balance (₹)
            </label>
            <input
              type="number"
              step="0.01"
              value={form.opening_balance}
              onChange={(e) => handleFormChange('opening_balance', e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 text-lg font-bold text-slate-900 tabular-nums focus:border-[#1B365D] focus:outline-none"
            />
            <p className="text-[11px] text-slate-400 mt-1.5">Carried forward balance</p>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              2. Total Amount Due Till Date (₹)
            </label>
            {party.charges?.length > 0 ? (
              <div className="mt-2 space-y-1.5">
                <div className="text-xl font-bold text-slate-900 tabular-nums">
                  {formatINR(liveTotals.totalDue)}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <span>Charges: {formatINR(liveTotals.itemizedDue)}</span>
                  <span>+ Base:</span>
                  <input
                    type="number"
                    step="0.01"
                    value={form.manual_amount_due}
                    onChange={(e) => handleFormChange('manual_amount_due', e.target.value)}
                    className="w-24 rounded-lg border border-slate-300 px-2 py-0.5 text-xs font-semibold tabular-nums"
                  />
                </div>
              </div>
            ) : (
              <>
                <input
                  type="number"
                  step="0.01"
                  value={form.manual_amount_due}
                  onChange={(e) => handleFormChange('manual_amount_due', e.target.value)}
                  className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 text-lg font-bold text-slate-900 tabular-nums focus:border-[#1B365D] focus:outline-none"
                />
                <p className="text-[11px] text-slate-400 mt-1.5">Or itemize in Charges/Invoices tab</p>
              </>
            )}
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              3. Total Amount Paid
            </span>
            <div className="mt-3 text-2xl font-bold text-emerald-700 tabular-nums">
              {formatINR(liveTotals.totalPaid)}
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              Auto-summed from {party.payments?.length || 0} payment(s)
            </p>
          </div>

          <div className="rounded-2xl bg-[#1B365D] text-white p-4 shadow-md">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-blue-200">
              4. Remaining Outstanding Balance
            </span>
            <div className="mt-3 text-2xl font-bold tabular-nums">
              {formatINR(liveTotals.remaining)}
            </div>
            <p className="text-[11px] text-blue-200 mt-2">
              = Opening + Total Due &minus; Total Paid
            </p>
          </div>
        </div>

        {/* Party Details Form Card */}
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h3 className="text-sm font-bold text-slate-900">Party Information</h3>
            <div className="flex items-center gap-2.5">
              {dirty && (
                <span className="text-xs font-medium text-amber-600">Unsaved changes</span>
              )}
              <button
                type="submit"
                disabled={savingParty || !dirty}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-xs font-semibold disabled:opacity-40"
              >
                <Save className="w-3.5 h-3.5" />
                {savingParty ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Party Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => handleFormChange('name', e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Contact Number</label>
              <input
                type="text"
                value={form.contact_number}
                onChange={(e) => handleFormChange('contact_number', e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">GSTIN (Optional)</label>
              <input
                type="text"
                maxLength={15}
                value={form.gstin}
                onChange={(e) => handleFormChange('gstin', e.target.value.toUpperCase())}
                placeholder="27AABCU9603R1ZM"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-1">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Party Address</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => handleFormChange('address', e.target.value)}
                placeholder="Full billing address"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Statement Generation Date</label>
              <input
                type="date"
                value={form.statement_date}
                onChange={(e) => handleFormChange('statement_date', e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Financial Year</label>
              <input
                type="text"
                value={form.financial_year}
                onChange={(e) => handleFormChange('financial_year', e.target.value)}
                placeholder="2026/2027"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
          </div>
        </div>
      </form>

      {/* Tabs Container */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
        <div className="border-b border-slate-200 px-4 pt-3 flex items-center gap-1 overflow-x-auto">
          {[
            { id: 'payments', label: `Date-Wise Payments (${party.payments?.length || 0})`, icon: CreditCard },
            { id: 'charges', label: `Charges / Invoices (${party.charges?.length || 0})`, icon: Receipt },
            { id: 'ledger', label: 'Chronological Ledger', icon: ListOrdered },
            { id: 'statements', label: `PDF Statements (${statements.length})`, icon: FileText },
            { id: 'audit', label: `Audit Log (${auditLogs.length})`, icon: History }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition-colors ${
                  active
                    ? 'border-[#1B365D] text-[#1B365D]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: DATE-WISE PAYMENT HISTORY */}
        {activeTab === 'payments' && (
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Date-Wise Payment History</h3>
                <p className="text-xs text-slate-500">Automatically sorted chronologically; recalculates total paid &amp; outstanding balance</p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddPayment((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-xs font-semibold shadow-sm"
              >
                <Plus className="w-4 h-4" />
                Add Payment
              </button>
            </div>

            {showAddPayment && (
              <form
                onSubmit={handleAddPayment}
                className="rounded-2xl bg-blue-50/60 border border-blue-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
              >
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Payment Date *</label>
                  <input
                    type="date"
                    required
                    value={newPayment.payment_date}
                    onChange={(e) => setNewPayment({ ...newPayment, payment_date: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#1B365D] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Description</label>
                  <input
                    type="text"
                    value={newPayment.description}
                    onChange={(e) => setNewPayment({ ...newPayment, description: e.target.value })}
                    placeholder="e.g., Part payment against Inv #104"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#1B365D] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Amount Paid (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={newPayment.amount_paid}
                    onChange={(e) => setNewPayment({ ...newPayment, amount_paid: e.target.value })}
                    placeholder="0.00"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold tabular-nums focus:border-[#1B365D] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Payment Mode</label>
                  <select
                    value={newPayment.payment_mode}
                    onChange={(e) => setNewPayment({ ...newPayment, payment_mode: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#1B365D] focus:outline-none"
                  >
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Reference No.</label>
                    <input
                      type="text"
                      value={newPayment.reference_number}
                      onChange={(e) => setNewPayment({ ...newPayment, reference_number: e.target.value })}
                      placeholder="UTR / Cheque #"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#1B365D] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submittingPayment}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 w-14">S.No.</th>
                    <th className="text-left px-4 py-3">Payment Date</th>
                    <th className="text-left px-4 py-3">Description</th>
                    <th className="text-right px-4 py-3">Amount Paid</th>
                    <th className="text-left px-4 py-3">Payment Mode</th>
                    <th className="text-left px-4 py-3">Reference Number</th>
                    <th className="text-right px-4 py-3 w-28">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {party.payments?.length ? (
                    party.payments.map((pay, idx) => {
                      const isEditing = editingPaymentId === pay.id;
                      return (
                        <tr key={pay.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 text-xs font-medium text-slate-500 tabular-nums">{idx + 1}</td>
                          <td className="px-4 py-3 text-xs">
                            {isEditing ? (
                              <input
                                type="date"
                                value={editPaymentDraft.payment_date}
                                onChange={(e) => setEditPaymentDraft({ ...editPaymentDraft, payment_date: e.target.value })}
                                className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              />
                            ) : (
                              <span className="font-medium text-slate-800">{formatDisplayDate(pay.payment_date)}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editPaymentDraft.description}
                                onChange={(e) => setEditPaymentDraft({ ...editPaymentDraft, description: e.target.value })}
                                className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              />
                            ) : (
                              pay.description || <span className="text-slate-400">Payment received</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right text-xs font-bold text-emerald-700 tabular-nums">
                            {isEditing ? (
                              <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={editPaymentDraft.amount_paid}
                                onChange={(e) => setEditPaymentDraft({ ...editPaymentDraft, amount_paid: e.target.value })}
                                className="w-28 rounded-lg border border-slate-300 px-2 py-1 text-xs text-right"
                              />
                            ) : (
                              formatINR(pay.amount_paid)
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {isEditing ? (
                              <select
                                value={editPaymentDraft.payment_mode}
                                onChange={(e) => setEditPaymentDraft({ ...editPaymentDraft, payment_mode: e.target.value })}
                                className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              >
                                {PAYMENT_MODES.map((m) => (
                                  <option key={m} value={m}>{m}</option>
                                ))}
                              </select>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold">
                                {pay.payment_mode}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs font-mono text-slate-600">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editPaymentDraft.reference_number}
                                onChange={(e) => setEditPaymentDraft({ ...editPaymentDraft, reference_number: e.target.value })}
                                className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              />
                            ) : (
                              pay.reference_number || '—'
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleSavePaymentEdit(pay.id)}
                                  className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                                  title="Save"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingPaymentId(null)}
                                  className="p-1.5 rounded-lg bg-slate-200 text-slate-700 hover:bg-slate-300"
                                  title="Cancel"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPaymentId(pay.id);
                                    setEditPaymentDraft({
                                      payment_date: pay.payment_date,
                                      description: pay.description || '',
                                      amount_paid: pay.amount_paid,
                                      payment_mode: pay.payment_mode,
                                      reference_number: pay.reference_number || ''
                                    });
                                  }}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#1B365D] hover:bg-slate-100"
                                  title="Edit Payment"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDelete({ type: 'payment', item: pay })}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                                  title="Delete Payment"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-500">
                        No payments recorded yet. Click &ldquo;Add Payment&rdquo; to record a date-wise payment.
                      </td>
                    </tr>
                  )}
                </tbody>
                {party.payments?.length > 0 && (
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-xs">
                    <tr>
                      <td colSpan={3} className="px-4 py-3 text-slate-700">Total Amount Paid</td>
                      <td className="px-4 py-3 text-right text-emerald-700 tabular-nums">
                        {formatINR(liveTotals.totalPaid)}
                      </td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: CHARGES / INVOICES (DEBITS) */}
        {activeTab === 'charges' && (
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Date-Wise Charges / Invoices (Debit Entries)</h3>
                <p className="text-xs text-slate-500">Itemized bills charged to the party; automatically included in Total Amount Due &amp; PDF Debit column</p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddCharge((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-xs font-semibold shadow-sm"
              >
                <Plus className="w-4 h-4" />
                Add Charge / Invoice
              </button>
            </div>

            {showAddCharge && (
              <form
                onSubmit={handleAddCharge}
                className="rounded-2xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
              >
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Bill / Charge Date *</label>
                  <input
                    type="date"
                    required
                    value={newCharge.charge_date}
                    onChange={(e) => setNewCharge({ ...newCharge, charge_date: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Particulars / Description *</label>
                  <input
                    type="text"
                    required
                    value={newCharge.description}
                    onChange={(e) => setNewCharge({ ...newCharge, description: e.target.value })}
                    placeholder="e.g., Tax Invoice #INV-2026-042"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Amount (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={newCharge.amount}
                    onChange={(e) => setNewCharge({ ...newCharge, amount: e.target.value })}
                    placeholder="0.00"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold tabular-nums"
                  />
                </div>
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Invoice / Ref No.</label>
                    <input
                      type="text"
                      value={newCharge.reference_number}
                      onChange={(e) => setNewCharge({ ...newCharge, reference_number: e.target.value })}
                      placeholder="INV-042"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-[#1B365D] text-white text-xs font-semibold shrink-0"
                  >
                    Add
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 w-14">S.No.</th>
                    <th className="text-left px-4 py-3">Date</th>
                    <th className="text-left px-4 py-3">Particulars / Description</th>
                    <th className="text-left px-4 py-3">Invoice / Ref No.</th>
                    <th className="text-right px-4 py-3">Debit Amount</th>
                    <th className="text-right px-4 py-3 w-28">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {party.charges?.length ? (
                    party.charges.map((chg, idx) => {
                      const isEditing = editingChargeId === chg.id;
                      return (
                        <tr key={chg.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 text-xs text-slate-500">{idx + 1}</td>
                          <td className="px-4 py-3 text-xs">
                            {isEditing ? (
                              <input
                                type="date"
                                value={editChargeDraft.charge_date}
                                onChange={(e) => setEditChargeDraft({ ...editChargeDraft, charge_date: e.target.value })}
                                className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              />
                            ) : (
                              formatDisplayDate(chg.charge_date)
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs font-medium text-slate-800">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editChargeDraft.description}
                                onChange={(e) => setEditChargeDraft({ ...editChargeDraft, description: e.target.value })}
                                className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              />
                            ) : (
                              chg.description
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs font-mono text-slate-600">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editChargeDraft.reference_number}
                                onChange={(e) => setEditChargeDraft({ ...editChargeDraft, reference_number: e.target.value })}
                                className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              />
                            ) : (
                              chg.reference_number || '—'
                            )}
                          </td>
                          <td className="px-4 py-3 text-right text-xs font-bold text-red-700 tabular-nums">
                            {isEditing ? (
                              <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={editChargeDraft.amount}
                                onChange={(e) => setEditChargeDraft({ ...editChargeDraft, amount: e.target.value })}
                                className="w-28 rounded-lg border border-slate-300 px-2 py-1 text-xs text-right"
                              />
                            ) : (
                              formatINR(chg.amount)
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleSaveChargeEdit(chg.id)}
                                  className="p-1.5 rounded-lg bg-emerald-600 text-white"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingChargeId(null)}
                                  className="p-1.5 rounded-lg bg-slate-200 text-slate-700"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingChargeId(chg.id);
                                    setEditChargeDraft({
                                      charge_date: chg.charge_date,
                                      description: chg.description,
                                      amount: chg.amount,
                                      reference_number: chg.reference_number || ''
                                    });
                                  }}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#1B365D] hover:bg-slate-100"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDelete({ type: 'charge', item: chg })}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                        No itemized invoices/charges added. You can enter a lump-sum in &ldquo;Total Amount Due Till Date&rdquo; above or click &ldquo;Add Charge / Invoice&rdquo;.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: CHRONOLOGICAL LEDGER PREVIEW */}
        {activeTab === 'ledger' && (
          <div className="p-5 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Chronological Running Balance Ledger</h3>
              <p className="text-xs text-slate-500">Exact Debit / Credit running balance as rendered in the A4 PDF Statement</p>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-[#1B365D] text-white font-semibold">
                  <tr>
                    <th className="text-left px-4 py-3">Date</th>
                    <th className="text-left px-4 py-3">Particulars</th>
                    <th className="text-right px-4 py-3">Debit (₹)</th>
                    <th className="text-right px-4 py-3">Credit (₹)</th>
                    <th className="text-right px-4 py-3">Balance (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50 font-semibold">
                    <td className="px-4 py-3">Opening</td>
                    <td className="px-4 py-3">Opening Outstanding Balance</td>
                    <td className="px-4 py-3 text-right text-slate-400">—</td>
                    <td className="px-4 py-3 text-right text-slate-400">—</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatINR(liveTotals.opening)}</td>
                  </tr>
                  {chronologicalLedger.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 whitespace-nowrap">{formatDisplayDate(r.date)}</td>
                      <td className="px-4 py-2.5 text-slate-700">{r.particulars}</td>
                      <td className="px-4 py-2.5 text-right text-red-700 tabular-nums">
                        {r.debit > 0 ? formatINR(r.debit) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right text-emerald-700 tabular-nums">
                        {r.credit > 0 ? formatINR(r.credit) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatINR(r.balance)}</td>
                    </tr>
                  ))}
                  <tr className="bg-blue-50/70 font-bold border-t border-slate-200">
                    <td className="px-4 py-3">Total</td>
                    <td className="px-4 py-3">Closing Outstanding Balance</td>
                    <td className="px-4 py-3 text-right text-red-700 tabular-nums">{formatINR(liveTotals.totalDue)}</td>
                    <td className="px-4 py-3 text-right text-emerald-700 tabular-nums">{formatINR(liveTotals.totalPaid)}</td>
                    <td className="px-4 py-3 text-right text-[#1B365D] tabular-nums">{formatINR(liveTotals.remaining)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-center text-xs font-bold text-red-600 pt-1">
              Note: NOT VALID FOR LEGAL PURPOSE
            </p>
          </div>
        )}

        {/* TAB 4: GENERATED PDF STATEMENTS */}
        {activeTab === 'statements' && (
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Generated PDF Statements</h3>
                <p className="text-xs text-slate-500">Download archived PDFs or regenerate using the exact same PDF number</p>
              </div>
              <button
                type="button"
                onClick={() => setPdfModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1B365D] text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> New Statement PDF
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3">PDF Number</th>
                    <th className="text-left px-4 py-3">Statement Date</th>
                    <th className="text-left px-4 py-3">FY / Month</th>
                    <th className="text-right px-4 py-3">Closing Balance</th>
                    <th className="text-left px-4 py-3">Generated At</th>
                    <th className="text-right px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {statements.length ? (
                    statements.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-[#1B365D] font-bold tabular-nums">
                            {s.pdf_number}
                          </span>
                        </td>
                        <td className="px-4 py-3">{formatDisplayDate(s.statement_date)}</td>
                        <td className="px-4 py-3 text-slate-600">{s.financial_year} &bull; {s.month_abbr}</td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums">{formatINR(s.closing_balance)}</td>
                        <td className="px-4 py-3 text-slate-500">{formatDateTime(s.created_at)}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <a
                              href={`/api/statements/${s.id}/download?inline=1`}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#1B365D] hover:bg-slate-50"
                              title="Preview PDF"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </a>
                            <a
                              href={`/api/statements/${s.id}/download`}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#1B365D] hover:bg-slate-50"
                              title="Download PDF"
                            >
                              <FileDown className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              disabled={regeneratingId === s.id}
                              onClick={() => handleRegenerateStatement(s)}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                              title="Regenerate PDF (keeps same number & records)"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${regeneratingId === s.id ? 'animate-spin' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete({ type: 'statement', item: s })}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50"
                              title="Delete Statement Record"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        No PDF statements generated for this party yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 5: AUDIT HISTORY */}
        {activeTab === 'audit' && (
          <div className="p-5 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Financial &amp; Statement Audit Trail</h3>
              <p className="text-xs text-slate-500">Permanent log of all edits to party balances, charges, payments, and PDF generations</p>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {auditLogs.length ? (
                auditLogs.map((log) => (
                  <div key={log.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs bg-white">
                    <div className="flex items-center gap-2.5">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold uppercase text-[10px]">
                        {log.entity_type} &bull; {log.action}
                      </span>
                      <span className="text-slate-800">{log.summary}</span>
                    </div>
                    <span className="text-slate-400 shrink-0">{formatDateTime(log.created_at)}</span>
                  </div>
                ))
              ) : (
                <div className="px-4 py-8 text-center text-xs text-slate-500">No audit history recorded yet.</div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* PDF Generator Modal */}
      <PdfGeneratorModal
        open={pdfModalOpen}
        party={{ ...party, ...form, opening_balance: liveTotals.opening, manual_amount_due: liveTotals.manualDue, remaining_outstanding: liveTotals.remaining }}
        settings={settings}
        onClose={() => setPdfModalOpen(false)}
        onGenerated={async (stmt) => {
          await loadParty();
          setActiveTab('statements');
          window.open(`/api/statements/${stmt.id}/download?inline=1`, '_blank');
        }}
        onSettingsUpdated={onSettingsUpdated}
        notify={notify}
      />

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        open={Boolean(confirmDelete)}
        variant="danger"
        title={
          confirmDelete?.type === 'party'
            ? 'Delete Party Account'
            : confirmDelete?.type === 'statement'
            ? 'Delete PDF Statement'
            : 'Delete Financial Record'
        }
        message={
          confirmDelete?.type === 'party'
            ? `Permanently delete "${party.name}" and all associated payments, charges, and statement records?`
            : confirmDelete?.type === 'statement'
            ? `Delete PDF Statement "${confirmDelete?.item?.pdf_number}" from archive?`
            : `Are you sure you want to delete this ${confirmDelete?.type} record? This action is logged in the audit history.`
        }
        confirmText="Delete"
        loading={deleting}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={executeConfirmDelete}
      />
    </div>
  );
}
