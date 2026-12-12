import React, { useEffect, useMemo, useState } from 'react';
import {
  Users,
  IndianRupee,
  CheckCircle2,
  FileText,
  ArrowUpRight,
  Search,
  Download,
  TrendingUp,
  Clock,
  Plus
} from 'lucide-react';
import { api } from '../api/client.js';
import { formatDisplayDate, formatINR } from '../utils/format.js';

export default function Dashboard({ onOpenParty, onNavigate, onNewParty, notify }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('outstanding_desc');

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.getDashboard();
      setData(res);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filteredParties = useMemo(() => {
    if (!data?.parties) return [];
    let list = [...data.parties];
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((p) =>
        p.name.toLowerCase().includes(q) ||
        (p.contact_number || '').toLowerCase().includes(q) ||
        (p.gstin || '').toLowerCase().includes(q)
      );
    }
    if (statusFilter === 'due') {
      list = list.filter((p) => p.remaining_outstanding > 0.005);
    } else if (statusFilter === 'settled') {
      list = list.filter((p) => p.remaining_outstanding <= 0.005);
    }

    list.sort((a, b) => {
      if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
      if (sortBy === 'paid_desc') return b.total_amount_paid - a.total_amount_paid;
      if (sortBy === 'updated_desc') return b.updated_at.localeCompare(a.updated_at);
      return b.remaining_outstanding - a.remaining_outstanding;
    });
    return list;
  }, [data, search, statusFilter, sortBy]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-2xl bg-white border border-slate-200" />
          ))}
        </div>
        <div className="h-64 rounded-2xl bg-white border border-slate-200" />
      </div>
    );
  }

  const summary = data?.summary || {
    totalParties: 0,
    totalOutstandingDues: 0,
    totalPaymentsReceived: 0,
    totalStatements: 0
  };
  const maxOutstanding = Math.max(
    1,
    ...(data?.topOutstandingParties || []).map((p) => Math.max(0, p.remaining_outstanding))
  );

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Parties</span>
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#1B365D] flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-bold text-slate-900 tabular-nums">{summary.totalParties}</div>
          <p className="text-xs text-slate-500 mt-1">Active customer &amp; business ledgers</p>
        </div>

        <div className="rounded-2xl bg-[#1B365D] text-white p-5 shadow-md">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-blue-200">Total Outstanding Dues</span>
            <div className="w-9 h-9 rounded-xl bg-white/15 text-white flex items-center justify-center">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-bold tabular-nums">{formatINR(summary.totalOutstandingDues)}</div>
          <p className="text-xs text-blue-200 mt-1">Receivable across all pending parties</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Payments Received</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-bold text-emerald-700 tabular-nums">{formatINR(summary.totalPaymentsReceived)}</div>
          <p className="text-xs text-slate-500 mt-1">Recorded date-wise collections</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Generated Statements</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-bold text-slate-900 tabular-nums">{summary.totalStatements}</div>
          <button
            type="button"
            onClick={() => onNavigate('statements')}
            className="text-xs font-semibold text-[#1B365D] hover:underline mt-1 inline-flex items-center gap-1"
          >
            View PDF archive <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Middle 3-column insight panels */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Highest Outstanding Parties */}
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#1B365D]" />
              <h2 className="text-sm font-bold text-slate-900">Highest Outstanding Balances</h2>
            </div>
          </div>

          {data?.topOutstandingParties?.length ? (
            <div className="space-y-3.5 flex-1">
              {data.topOutstandingParties.map((p) => {
                const pct = Math.max(4, Math.min(100, (Math.max(0, p.remaining_outstanding) / maxOutstanding) * 100));
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenParty(p.id)}
                    className="w-full text-left group"
                  >
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-semibold text-slate-800 group-hover:text-[#1B365D] truncate pr-2">
                        {p.name}
                      </span>
                      <span className={`font-bold tabular-nums shrink-0 ${p.remaining_outstanding > 0 ? 'text-slate-900' : 'text-emerald-700'}`}>
                        {formatINR(p.remaining_outstanding)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${p.remaining_outstanding > 0 ? 'bg-[#1B365D]' : 'bg-emerald-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center py-8 text-center">
              <p className="text-xs text-slate-500 mb-3">No parties added yet.</p>
              <button
                type="button"
                onClick={onNewParty}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1B365D] text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> Add First Party
              </button>
            </div>
          )}
        </div>

        {/* Recently Generated Statements */}
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#1B365D]" />
              <h2 className="text-sm font-bold text-slate-900">Recently Generated Statements</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('statements')}
              className="text-xs font-semibold text-[#1B365D] hover:underline"
            >
              All
            </button>
          </div>

          {data?.recentStatements?.length ? (
            <div className="divide-y divide-slate-100 flex-1">
              {data.recentStatements.slice(0, 5).map((s) => (
                <div key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[#1B365D] text-[11px] font-bold tabular-nums">
                        {s.pdf_number}
                      </span>
                      <span className="text-xs font-semibold text-slate-800 truncate">{s.party_name}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {formatDisplayDate(s.statement_date)} &bull; {formatINR(s.closing_balance)}
                    </div>
                  </div>
                  <a
                    href={`/api/statements/${s.id}/download`}
                    className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-[#1B365D] shrink-0"
                    title="Download PDF"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-400">
              No PDF statements generated yet.
            </div>
          )}
        </div>

        {/* Recent Payment Activity */}
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-emerald-700" />
              <h2 className="text-sm font-bold text-slate-900">Recent Payment Activity</h2>
            </div>
          </div>

          {data?.recentPayments?.length ? (
            <div className="divide-y divide-slate-100 flex-1">
              {data.recentPayments.slice(0, 5).map((pay) => (
                <button
                  key={pay.id}
                  type="button"
                  onClick={() => onOpenParty(pay.party_id)}
                  className="w-full text-left py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/60 rounded-lg px-1 -mx-1"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 truncate">{pay.party_name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {formatDisplayDate(pay.payment_date)} &bull; {pay.payment_mode}
                      {pay.reference_number ? ` (${pay.reference_number})` : ''}
                    </div>
                  </div>
                  <span className="text-xs font-bold text-emerald-700 tabular-nums shrink-0">
                    +{formatINR(pay.amount_paid)}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-400">
              No payments recorded yet.
            </div>
          )}
        </div>
      </div>

      {/* Party Overview Table with Search, Filter & Sort */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Party Accounts Directory</h2>
            <p className="text-xs text-slate-500">Click any party to manage date-wise payments and generate statements</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search party, phone, GSTIN..."
                className="pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm w-56 focus:border-[#1B365D] focus:outline-none"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm bg-white focus:border-[#1B365D] focus:outline-none"
            >
              <option value="all">All Status</option>
              <option value="due">Dues Pending</option>
              <option value="settled">Settled / Advance</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm bg-white focus:border-[#1B365D] focus:outline-none"
            >
              <option value="outstanding_desc">Highest Outstanding</option>
              <option value="name_asc">Party Name (A-Z)</option>
              <option value="paid_desc">Most Paid</option>
              <option value="updated_desc">Recently Updated</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-left px-5 py-3">Party Name</th>
                <th className="text-left px-4 py-3">Contact / GSTIN</th>
                <th className="text-right px-4 py-3">Opening Bal.</th>
                <th className="text-right px-4 py-3">Total Due</th>
                <th className="text-right px-4 py-3">Total Paid</th>
                <th className="text-right px-4 py-3">Remaining Due</th>
                <th className="text-center px-4 py-3">PDFs</th>
                <th className="text-right px-5 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredParties.length ? (
                filteredParties.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => onOpenParty(p.id)}
                    className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      {p.address && <div className="text-xs text-slate-500 truncate max-w-xs">{p.address}</div>}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600">
                      <div>{p.contact_number || '—'}</div>
                      {p.gstin && <div className="font-mono text-[11px] text-slate-500">{p.gstin}</div>}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{formatINR(p.opening_balance)}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{formatINR(p.total_amount_due)}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-emerald-700 font-medium">{formatINR(p.total_amount_paid)}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums font-bold">
                      <span className={p.remaining_outstanding > 0.005 ? 'text-[#1B365D]' : 'text-emerald-700'}>
                        {formatINR(p.remaining_outstanding)}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
                        {p.statement_count}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B365D]">
                        Open Ledger <ArrowUpRight className="w-3.5 h-3.5" />
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-sm text-slate-500">
                    {search || statusFilter !== 'all'
                      ? 'No parties match your search or filter.'
                      : 'No parties created yet. Click "Add Party" to get started.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
