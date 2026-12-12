import React, { useState, useEffect } from 'react';
import { X, UserPlus } from 'lucide-react';
import { api } from '../api/client.js';
import { detectFinancialYear, todayISO } from '../utils/format.js';

export default function NewPartyModal({ open, onClose, onCreated, notify }) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [gstin, setGstin] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [manualAmountDue, setManualAmountDue] = useState('0');
  const [statementDate, setStatementDate] = useState(todayISO());
  const [financialYear, setFinancialYear] = useState(detectFinancialYear(todayISO()));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const today = todayISO();
      setName('');
      setAddress('');
      setContactNumber('');
      setGstin('');
      setOpeningBalance('0');
      setManualAmountDue('0');
      setStatementDate(today);
      setFinancialYear(detectFinancialYear(today));
      setError('');
    }
  }, [open]);

  if (!open) return null;

  const handleDateChange = (val) => {
    setStatementDate(val);
    if (val) setFinancialYear(detectFinancialYear(val));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Party Name is required.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.createParty({
        name: name.trim(),
        address: address.trim(),
        contact_number: contactNumber.trim(),
        gstin: gstin.trim().toUpperCase(),
        opening_balance: Number(openingBalance) || 0,
        manual_amount_due: Number(manualAmountDue) || 0,
        statement_date: statementDate,
        financial_year: financialYear
      });
      notify(`Party "${res.party.name}" created.`);
      onCreated(res.party);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 bg-[#1B365D] text-white">
          <div className="flex items-center gap-2.5">
            <UserPlus className="w-5 h-5" />
            <h2 className="text-base font-bold">Add New Party</h2>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Party Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Shree Ganesh Enterprises"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Party Address (Optional)</label>
            <textarea
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street, City, State, PIN"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Contact Number (Optional)</label>
              <input
                type="text"
                value={contactNumber}
                onChange={(e) => setContactNumber(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">GSTIN (Optional)</label>
              <input
                type="text"
                maxLength={15}
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                placeholder="27AABCU9603R1ZM"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm uppercase focus:border-[#1B365D] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Outstanding Balance (₹)</label>
              <input
                type="number"
                step="0.01"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm tabular-nums focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Amount Due Till Date (₹)</label>
              <input
                type="number"
                step="0.01"
                value={manualAmountDue}
                onChange={(e) => setManualAmountDue(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm tabular-nums focus:border-[#1B365D] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Statement Generation Date</label>
              <input
                type="date"
                value={statementDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Financial Year</label>
              <input
                type="text"
                value={financialYear}
                onChange={(e) => setFinancialYear(e.target.value)}
                placeholder="2026/2027"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-sm font-semibold shadow-sm disabled:opacity-50"
            >
              {saving ? 'Creating...' : 'Create Party & Open Ledger'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
