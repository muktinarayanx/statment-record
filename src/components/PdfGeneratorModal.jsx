import React, { useEffect, useState } from 'react';
import {
  X,
  FileDown,
  Hash,
  Palette,
  Calendar,
  Upload,
  AlertTriangle,
  Check,
  RefreshCw
} from 'lucide-react';
import { api } from '../api/client.js';
import {
  MONTH_ABBRS,
  detectFinancialYear,
  formatINR,
  formatPreviewPdfNumber,
  getMonthAbbr,
  todayISO
} from '../utils/format.js';
import ConfirmModal from './ConfirmModal.jsx';

const THEMES = [
  { id: 'navy', label: 'Navy Blue', primary: '#1B365D', accent: '#2B5B84' },
  { id: 'green', label: 'Dark Green', primary: '#14452F', accent: '#1E6B47' },
  { id: 'black_gold', label: 'Black & Gold', primary: '#18181B', accent: '#B48327' }
];

export default function PdfGeneratorModal({
  open,
  party,
  settings,
  onClose,
  onGenerated,
  onSettingsUpdated,
  notify
}) {
  const [statementDate, setStatementDate] = useState(todayISO());
  const [financialYear, setFinancialYear] = useState(detectFinancialYear(todayISO()));
  const [monthAbbr, setMonthAbbr] = useState(getMonthAbbr(todayISO()));
  const [numberingMode, setNumberingMode] = useState('next'); // 'next' | 'last' | 'manual'
  const [manualSeq, setManualSeq] = useState('1');
  const [prefixStyle, setPrefixStyle] = useState('fy_start');

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [theme, setTheme] = useState('navy');
  const [includePaymentHistory, setIncludePaymentHistory] = useState(true);
  const [includeBankDetails, setIncludeBankDetails] = useState(true);
  const [includeSignatureStamp, setIncludeSignatureStamp] = useState(true);
  const [customRemarks, setCustomRemarks] = useState('');

  const [numStatus, setNumStatus] = useState(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [duplicatePrompt, setDuplicatePrompt] = useState(null);

  useEffect(() => {
    if (!open || !party) return;
    const initDate = party.statement_date || todayISO();
    const initFy = party.financial_year || detectFinancialYear(initDate);
    const initMonth = getMonthAbbr(initDate);

    setStatementDate(initDate);
    setFinancialYear(initFy);
    setMonthAbbr(initMonth);
    setNumberingMode('next');
    setDateFrom('');
    setDateTo('');
    setTheme(settings?.default_theme || 'navy');
    setPrefixStyle(settings?.pdf_prefix_style || 'fy_start');
    setIncludePaymentHistory(true);
    setIncludeBankDetails(true);
    setIncludeSignatureStamp(true);
    setCustomRemarks('');
    setDuplicatePrompt(null);
  }, [open, party, settings]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function loadStatus() {
      setLoadingStatus(true);
      try {
        const res = await api.getNumberingStatus({
          financialYear,
          month: monthAbbr
        });
        if (!cancelled) {
          setNumStatus(res);
          setManualSeq(String(res.next_seq || 1));
          if (numberingMode === 'last' && !res.last_number) {
            setNumberingMode('next');
          }
        }
      } catch (err) {
        if (!cancelled) notify(err.message, 'error');
      } finally {
        if (!cancelled) setLoadingStatus(false);
      }
    }
    loadStatus();
    return () => {
      cancelled = true;
    };
  }, [open, financialYear, monthAbbr]);

  if (!open || !party) return null;

  const handleDateChange = (newDate) => {
    setStatementDate(newDate);
    if (newDate) {
      setFinancialYear(detectFinancialYear(newDate));
      setMonthAbbr(getMonthAbbr(newDate));
    }
  };

  const handleLogoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      await api.uploadAsset('logo', file);
      notify('Company logo uploaded for PDF header.');
      if (onSettingsUpdated) await onSettingsUpdated();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const getPreviewNumber = () => {
    if (!numStatus) return '...';
    if (numberingMode === 'last') {
      return numStatus.last_number || 'None available';
    }
    if (numberingMode === 'manual') {
      return formatPreviewPdfNumber(financialYear, monthAbbr, manualSeq, prefixStyle);
    }
    return formatPreviewPdfNumber(financialYear, monthAbbr, numStatus.next_seq, prefixStyle);
  };

  const submitGeneration = async (confirmDuplicate = false) => {
    setGenerating(true);
    try {
      const res = await api.generateStatement({
        partyId: party.id,
        statementDate,
        financialYear,
        monthAbbr,
        numberingMode,
        manualSeq: numberingMode === 'manual' ? Number(manualSeq) : undefined,
        prefixStyle,
        confirmDuplicate,
        dateFrom,
        dateTo,
        theme,
        includePaymentHistory,
        includeBankDetails,
        includeSignatureStamp,
        customRemarks
      });

      setDuplicatePrompt(null);
      notify(`PDF Statement ${res.statement.pdf_number} generated & saved!`);
      onGenerated(res.statement);
      onClose();
    } catch (err) {
      if (err.status === 409 && err.data?.needsConfirmation) {
        setDuplicatePrompt(err.data);
      } else {
        notify(err.message, 'error');
      }
    } finally {
      setGenerating(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-3 sm:p-5 overflow-y-auto">
        <div className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 bg-[#1B365D] text-white">
            <div>
              <h2 className="text-lg font-bold">Generate Professional A4 PDF Statement</h2>
              <p className="text-xs text-blue-200 mt-0.5">
                Party: <span className="font-semibold text-white">{party.name}</span> &bull; Closing Outstanding:{' '}
                <span className="font-semibold text-white">{formatINR(party.remaining_outstanding)}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-blue-200 hover:text-white hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5 sm:p-6 space-y-6 max-h-[82vh] overflow-y-auto">
            {/* Section A: PDF Numbering System */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Hash className="w-4 h-4 text-[#1B365D]" />
                  <h3 className="text-sm font-bold text-slate-900">PDF Numbering System (YYYY/MM/XX)</h3>
                </div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#1B365D] text-white">
                  {loadingStatus ? <RefreshCw className="w-3 h-3 animate-spin" /> : null}
                  Assigned Number: {getPreviewNumber()}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Statement Date</label>
                  <input
                    type="date"
                    value={statementDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Financial Year</label>
                  <input
                    type="text"
                    value={financialYear}
                    onChange={(e) => setFinancialYear(e.target.value)}
                    placeholder="2026/2027"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Month (MM)</label>
                  <select
                    value={monthAbbr}
                    onChange={(e) => setMonthAbbr(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
                  >
                    {MONTH_ABBRS.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">FY Format in Number</label>
                  <select
                    value={prefixStyle}
                    onChange={(e) => setPrefixStyle(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
                  >
                    <option value="fy_start">Start Year (2026/{monthAbbr}/01)</option>
                    <option value="fy_full">Full FY (2026/2027/{monthAbbr}/01)</option>
                    <option value="fy_dash">Short FY (2026-27/{monthAbbr}/01)</option>
                  </select>
                </div>
              </div>

              {/* Status Banner: Last & Next Available */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-white border border-slate-200 px-3.5 py-2.5 flex items-center justify-between">
                  <span className="text-xs text-slate-500 font-medium">Last Generated ({financialYear} &bull; {monthAbbr})</span>
                  <span className="text-sm font-bold text-slate-800 tabular-nums">
                    {numStatus?.last_number || 'None yet'}
                  </span>
                </div>
                <div className="rounded-xl bg-white border border-slate-200 px-3.5 py-2.5 flex items-center justify-between">
                  <span className="text-xs text-slate-500 font-medium">Next Available (+1)</span>
                  <span className="text-sm font-bold text-emerald-700 tabular-nums">
                    {numStatus ? formatPreviewPdfNumber(financialYear, monthAbbr, numStatus.next_seq, prefixStyle) : '...'}
                  </span>
                </div>
              </div>

              {/* Numbering Option Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setNumberingMode('next')}
                  className={`text-left rounded-xl p-3 border transition-all ${
                    numberingMode === 'next'
                      ? 'border-[#1B365D] bg-blue-50/60 ring-2 ring-[#1B365D]/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-bold text-[#1B365D]">Option B: Generate Next (+1)</div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Advances sequence safely ({numStatus ? formatPreviewPdfNumber(financialYear, monthAbbr, numStatus.next_seq, prefixStyle) : '...'}).
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!numStatus?.last_number}
                  onClick={() => setNumberingMode('last')}
                  className={`text-left rounded-xl p-3 border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                    numberingMode === 'last'
                      ? 'border-[#1B365D] bg-blue-50/60 ring-2 ring-[#1B365D]/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-800">Option A: Use Last Number</div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {numStatus?.last_number
                      ? `Reuses ${numStatus.last_number} without incrementing.`
                      : 'No previous number in this month yet.'}
                  </div>
                </button>

                <div
                  onClick={() => setNumberingMode('manual')}
                  className={`cursor-pointer rounded-xl p-3 border transition-all ${
                    numberingMode === 'manual'
                      ? 'border-[#1B365D] bg-blue-50/60 ring-2 ring-[#1B365D]/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800">Manual Sequence (XX)</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      type="number"
                      min="1"
                      value={manualSeq}
                      onFocus={() => setNumberingMode('manual')}
                      onChange={(e) => {
                        setNumberingMode('manual');
                        setManualSeq(e.target.value);
                      }}
                      className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold tabular-nums focus:border-[#1B365D] focus:outline-none"
                    />
                    <span className="text-[11px] text-slate-500 truncate">
                      {formatPreviewPdfNumber(financialYear, monthAbbr, manualSeq, prefixStyle)}
                    </span>
                  </div>
                </div>
              </div>

              {numberingMode === 'last' && numStatus?.last_number && (
                <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                  <span>
                    Option A reuses <strong>{numStatus.last_number}</strong>. You will be asked to confirm before overwriting/reusing an already-issued number.
                  </span>
                </div>
              )}
            </div>

            {/* Section B: Date Range & Color Theme */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#1B365D]" />
                  <h4 className="text-sm font-bold text-slate-900">Transaction Date Range (Optional)</h4>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">From Date</label>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">To Date</label>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Leave blank to include all transactions. Entries before &ldquo;From Date&rdquo; automatically roll into Opening Balance.
                </p>
              </div>

              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Palette className="w-4 h-4 text-[#1B365D]" />
                  <h4 className="text-sm font-bold text-slate-900">PDF Colour Theme</h4>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  {THEMES.map((t) => {
                    const selected = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTheme(t.id)}
                        className={`flex flex-col items-start p-2.5 rounded-xl border text-left transition-all ${
                          selected
                            ? 'border-[#1B365D] ring-2 ring-[#1B365D]/20 bg-slate-50'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full mb-1.5">
                          <div className="flex items-center gap-1">
                            <span className="w-4 h-4 rounded-full" style={{ backgroundColor: t.primary }} />
                            <span className="w-3 h-3 rounded-full" style={{ backgroundColor: t.accent }} />
                          </div>
                          {selected && <Check className="w-3.5 h-3.5 text-[#1B365D]" />}
                        </div>
                        <span className="text-xs font-semibold text-slate-800">{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Section C: Content Toggles & Logo Upload */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-2.5">
                <h4 className="text-sm font-bold text-slate-900">Include Sections</h4>
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includePaymentHistory}
                    onChange={(e) => setIncludePaymentHistory(e.target.checked)}
                    className="rounded border-slate-300 text-[#1B365D] focus:ring-[#1B365D]"
                  />
                  Include Date-Wise Payment History
                </label>
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeBankDetails}
                    onChange={(e) => setIncludeBankDetails(e.target.checked)}
                    className="rounded border-slate-300 text-[#1B365D] focus:ring-[#1B365D]"
                  />
                  Include Company Bank Details
                </label>
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSignatureStamp}
                    onChange={(e) => setIncludeSignatureStamp(e.target.checked)}
                    className="rounded border-slate-300 text-[#1B365D] focus:ring-[#1B365D]"
                  />
                  Include Authorized Signature &amp; Stamp
                </label>
              </div>

              <div className="space-y-2.5">
                <h4 className="text-sm font-bold text-slate-900">Company Logo for Header</h4>
                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                    {settings?.has_logo ? (
                      <img src={`/api/settings/asset/logo?t=${Date.now()}`} alt="Company Logo" className="w-full h-full object-contain p-1" />
                    ) : (
                      <span className="text-[10px] text-slate-400 text-center px-1">No Logo</span>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingLogo ? 'Uploading...' : settings?.has_logo ? 'Change Logo' : 'Upload Logo'}
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleLogoUpload} />
                  </label>
                </div>
              </div>
            </div>

            {/* Custom Remarks */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Custom Remarks / Reconciliation Note (Optional)</label>
              <textarea
                rows={2}
                value={customRemarks}
                onChange={(e) => setCustomRemarks(e.target.value)}
                placeholder="e.g., Kindly clear the overdue invoice balance by 25th of this month."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-[#1B365D] focus:outline-none"
              />
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-3 px-6 py-4 bg-slate-50 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={generating}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => submitGeneration(false)}
              disabled={generating || (numberingMode === 'last' && !numStatus?.last_number)}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-sm font-semibold shadow-sm disabled:opacity-50"
            >
              <FileDown className="w-4 h-4" />
              {generating ? 'Generating PDF...' : 'Generate & Save PDF'}
            </button>
          </div>
        </div>
      </div>

      {/* Duplicate PDF Number Confirmation Modal */}
      <ConfirmModal
        open={Boolean(duplicatePrompt)}
        variant="warning"
        title="Duplicate PDF Number Detected"
        message={
          duplicatePrompt
            ? `PDF Number "${duplicatePrompt.pdfNumber}" has already been generated previously. Reusing this number will not advance the sequence counter.`
            : ''
        }
        details={
          duplicatePrompt?.duplicates?.length ? (
            <div className="space-y-1">
              <div className="font-semibold text-slate-800">Existing Statement(s) with this number:</div>
              {duplicatePrompt.duplicates.slice(0, 3).map((d) => (
                <div key={d.id}>
                  &bull; {d.pdf_number} — {d.party_name} ({d.statement_date})
                </div>
              ))}
            </div>
          ) : null
        }
        confirmText="Confirm & Use This Number"
        loading={generating}
        onCancel={() => setDuplicatePrompt(null)}
        onConfirm={() => submitGeneration(true)}
      />
    </>
  );
}
