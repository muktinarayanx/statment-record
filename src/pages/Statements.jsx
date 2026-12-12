import React, { useEffect, useState } from 'react';
import {
  Search,
  FileDown,
  Eye,
  RefreshCw,
  Trash2,
  Hash,
  ArrowUpRight
} from 'lucide-react';
import { api } from '../api/client.js';
import { MONTH_ABBRS, formatDateTime, formatDisplayDate, formatINR } from '../utils/format.js';
import ConfirmModal from '../components/ConfirmModal.jsx';

export default function Statements({ onOpenParty, notify }) {
  const [statements, setStatements] = useState([]);
  const [sequences, setSequences] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [fyFilter, setFyFilter] = useState('');
  const [monthFilter, setMonthFilter] = useState('');
  const [regeneratingId, setRegeneratingId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadStatements = async () => {
    setLoading(true);
    try {
      const res = await api.getStatements({
        search,
        financialYear: fyFilter,
        month: monthFilter
      });
      setStatements(res.statements || []);
      setSequences(res.sequences || []);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(loadStatements, 150);
    return () => clearTimeout(t);
  }, [search, fyFilter, monthFilter]);

  const distinctFys = Array.from(new Set(sequences.map((s) => s.financial_year)));

  const handleRegenerate = async (stmt) => {
    setRegeneratingId(stmt.id);
    try {
      await api.regenerateStatement(stmt.id);
      notify(`PDF ${stmt.pdf_number} regenerated using original snapshot without advancing sequence.`);
      window.open(`/api/statements/${stmt.id}/download?inline=1`, '_blank');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setRegeneratingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteStatement(deleteTarget.id);
      notify(`Deleted statement ${deleteTarget.pdf_number}.`);
      setDeleteTarget(null);
      await loadStatements();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">PDF Statements &amp; Numbering Registry</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          View, filter, download, or regenerate generated A4 statements and inspect sequential PDF counters
        </p>
      </div>

      {/* Active Numbering Sequence Buckets */}
      {sequences.length > 0 && (
        <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center gap-2 mb-3">
            <Hash className="w-4 h-4 text-[#1B365D]" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Active PDF Numbering Sequences (By Financial Year &amp; Month)
            </h3>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {sequences.map((seq) => (
              <div
                key={`${seq.financial_year}-${seq.month_abbr}`}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs"
              >
                <span className="font-semibold text-slate-600">{seq.financial_year} &bull; {seq.month_abbr}:</span>{' '}
                <span className="font-bold text-[#1B365D] tabular-nums">{seq.last_pdf_number || `#${seq.last_seq}`}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center gap-3 shadow-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by PDF number (e.g. 2026/Dec/01) or party name..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-[#1B365D] focus:outline-none"
          />
        </div>

        <select
          value={fyFilter}
          onChange={(e) => setFyFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#1B365D] focus:outline-none"
        >
          <option value="">All Financial Years</option>
          {distinctFys.map((fy) => (
            <option key={fy} value={fy}>{fy}</option>
          ))}
        </select>

        <select
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#1B365D] focus:outline-none"
        >
          <option value="">All Months</option>
          {MONTH_ABBRS.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
      </div>

      {/* Statements Table */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-left px-5 py-3">PDF Number</th>
                <th className="text-left px-4 py-3">Party Name</th>
                <th className="text-left px-4 py-3">Statement Date</th>
                <th className="text-left px-4 py-3">FY / Month</th>
                <th className="text-right px-4 py-3">Closing Bal.</th>
                <th className="text-left px-4 py-3">Generated On</th>
                <th className="text-right px-5 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-slate-400">
                    Loading statements...
                  </td>
                </tr>
              ) : statements.length ? (
                statements.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-[#1B365D] text-xs font-bold tabular-nums">
                        {s.pdf_number}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => onOpenParty(s.party_id)}
                        className="font-semibold text-slate-900 hover:text-[#1B365D] inline-flex items-center gap-1 text-left"
                      >
                        {s.party_name}
                        <ArrowUpRight className="w-3 h-3 text-slate-400" />
                      </button>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-700">{formatDisplayDate(s.statement_date)}</td>
                    <td className="px-4 py-3.5 text-xs text-slate-600">{s.financial_year} &bull; {s.month_abbr}</td>
                    <td className="px-4 py-3.5 text-right font-bold text-slate-900 tabular-nums text-xs">
                      {formatINR(s.closing_balance)}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-500">{formatDateTime(s.created_at)}</td>
                    <td className="px-5 py-3.5 text-right">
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
                          onClick={() => handleRegenerate(s)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                          title="Regenerate PDF (keeps original number)"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${regeneratingId === s.id ? 'animate-spin' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(s)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50"
                          title="Delete Statement"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                    No generated PDF statements found matching your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        variant="danger"
        title="Delete Statement Record"
        message={`Delete statement "${deleteTarget?.pdf_number}" for ${deleteTarget?.party_name}?`}
        confirmText="Delete"
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
