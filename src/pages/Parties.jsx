import React, { useEffect, useState } from 'react';
import {
  Search,
  Plus,
  ArrowUpRight,
  Trash2,
  FileSpreadsheet,
  Users
} from 'lucide-react';
import { api } from '../api/client.js';
import { formatINR } from '../utils/format.js';
import ConfirmModal from '../components/ConfirmModal.jsx';

export default function Parties({ onOpenParty, onNewParty, notify }) {
  const [parties, setParties] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('updated_desc');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadParties = async () => {
    setLoading(true);
    try {
      const res = await api.getParties({ search, status, sort });
      setParties(res.parties || []);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(loadParties, 150);
    return () => clearTimeout(timer);
  }, [search, status, sort]);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteParty(deleteTarget.id);
      notify(`Deleted party "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await loadParties();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Parties &amp; Ledgers</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Maintain party-wise outstanding balances, date-wise payments, and statement history
          </p>
        </div>
        <button
          type="button"
          onClick={onNewParty}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-sm font-semibold shadow-sm"
        >
          <Plus className="w-4 h-4" />
          Add New Party
        </button>
      </div>

      {/* Filters Bar */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center gap-3 shadow-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by party name, contact, GSTIN, or address..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-[#1B365D] focus:outline-none"
          />
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#1B365D] focus:outline-none"
        >
          <option value="all">All Parties</option>
          <option value="due">With Outstanding Due</option>
          <option value="settled">Settled / Zero Balance</option>
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#1B365D] focus:outline-none"
        >
          <option value="updated_desc">Recently Updated</option>
          <option value="outstanding_desc">Highest Outstanding</option>
          <option value="name_asc">Name (A-Z)</option>
          <option value="paid_desc">Highest Paid</option>
        </select>
      </div>

      {/* Grid of Parties */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 rounded-2xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
      ) : parties.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {parties.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs hover:border-[#1B365D]/40 hover:shadow-md transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900 truncate">{p.name}</h3>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      {p.contact_number || 'No contact'} {p.gstin ? `• ${p.gstin}` : ''}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                      p.remaining_outstanding > 0.005
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
                    {p.remaining_outstanding > 0.005 ? 'Due Pending' : 'Settled'}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl bg-slate-50 border border-slate-100 p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Total Due (+Open)</div>
                    <div className="font-semibold text-slate-800 tabular-nums mt-0.5">
                      {formatINR(p.opening_balance + p.total_amount_due)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Total Paid</div>
                    <div className="font-semibold text-emerald-700 tabular-nums mt-0.5">
                      {formatINR(p.total_amount_paid)}
                    </div>
                  </div>
                  <div className="col-span-2 pt-2 border-t border-slate-200 flex items-center justify-between">
                    <span className="font-semibold text-slate-600">Remaining Outstanding</span>
                    <span className="text-sm font-bold text-[#1B365D] tabular-nums">
                      {formatINR(p.remaining_outstanding)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <a
                    href={`/api/parties/${p.id}/export/xlsx`}
                    className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-[#1B365D]"
                    title="Export Excel (.xlsx)"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(p)}
                    className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-600 hover:border-red-200"
                    title="Delete Party"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenParty(p.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-xs font-semibold"
                >
                  Open Ledger
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl bg-white border border-slate-200 p-12 text-center">
          <Users className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-800">No parties found</h3>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            Create your first party account to start tracking dues, payments, and PDF statements.
          </p>
          <button
            type="button"
            onClick={onNewParty}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1B365D] text-white text-sm font-semibold"
          >
            <Plus className="w-4 h-4" /> Add Party
          </button>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        variant="danger"
        title="Delete Party Account"
        message={`Are you sure you want to delete "${deleteTarget?.name}"? All payment records, charges, and generated PDF statement records for this party will be permanently removed.`}
        confirmText="Delete Party"
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
