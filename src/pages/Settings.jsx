import React, { useEffect, useState } from 'react';
import {
  Building2,
  Landmark,
  Upload,
  Trash2,
  Save,
  Download,
  RotateCcw,
  FileText
} from 'lucide-react';
import { api } from '../api/client.js';
import ConfirmModal from '../components/ConfirmModal.jsx';

export default function Settings({ settings, onSettingsUpdated, notify }) {
  const [form, setForm] = useState({
    company_name: '',
    address: '',
    phone: '',
    email: '',
    gstin: '',
    bank_name: '',
    account_name: '',
    account_number: '',
    ifsc_code: '',
    branch: '',
    upi_id: '',
    payment_instructions: '',
    terms_conditions: '',
    signature_label: 'Authorized Signatory',
    stamp_label: 'Company Stamp / Seal',
    default_theme: 'navy',
    pdf_prefix_style: 'fy_start'
  });
  const [saving, setSaving] = useState(false);
  const [assetVersion, setAssetVersion] = useState(Date.now());
  const [restoreData, setRestoreData] = useState(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (settings) {
      setForm({
        company_name: settings.company_name || '',
        address: settings.address || '',
        phone: settings.phone || '',
        email: settings.email || '',
        gstin: settings.gstin || '',
        bank_name: settings.bank_name || '',
        account_name: settings.account_name || '',
        account_number: settings.account_number || '',
        ifsc_code: settings.ifsc_code || '',
        branch: settings.branch || '',
        upi_id: settings.upi_id || '',
        payment_instructions: settings.payment_instructions || '',
        terms_conditions: settings.terms_conditions || '',
        signature_label: settings.signature_label || 'Authorized Signatory',
        stamp_label: settings.stamp_label || 'Company Stamp / Seal',
        default_theme: settings.default_theme || 'navy',
        pdf_prefix_style: settings.pdf_prefix_style || 'fy_start'
      });
    }
  }, [settings]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateSettings(form);
      await onSettingsUpdated();
      notify('Company profile & PDF defaults saved.');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async (kind, file) => {
    if (!file) return;
    try {
      await api.uploadAsset(kind, file);
      setAssetVersion(Date.now());
      await onSettingsUpdated();
      notify(`Uploaded ${kind} image successfully.`);
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleRemoveAsset = async (kind) => {
    try {
      await api.removeAsset(kind);
      setAssetVersion(Date.now());
      await onSettingsUpdated();
      notify(`Removed ${kind} image.`);
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleBackupFileSelect = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.parties)) {
        throw new Error('Selected file is not a valid Party Ledger JSON backup.');
      }
      setRestoreData(parsed);
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const executeRestore = async () => {
    if (!restoreData) return;
    setRestoring(true);
    try {
      const res = await api.restoreBackup(restoreData);
      setRestoreData(null);
      await onSettingsUpdated();
      notify(`Backup restored successfully (${res.partiesCount} parties).`);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Company Profile, Branding &amp; Data Backup</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Configure header logo, bank details, terms, signature/stamp, and manage database backups
        </p>
      </div>

      {/* Branding Assets */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs space-y-4">
        <h3 className="text-sm font-bold text-slate-900">Company Logo, Signature &amp; Stamp Images (for A4 PDF)</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            { kind: 'logo', label: 'Company Logo', has: settings?.has_logo },
            { kind: 'signature', label: 'Authorized Signature', has: settings?.has_signature },
            { kind: 'stamp', label: 'Company Stamp / Seal', has: settings?.has_stamp }
          ].map((item) => (
            <div key={item.kind} className="rounded-xl border border-slate-200 p-4 flex flex-col items-center text-center gap-3 bg-slate-50/50">
              <div className="text-xs font-bold text-slate-700">{item.label}</div>
              <div className="w-28 h-20 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden">
                {item.has ? (
                  <img
                    src={`/api/settings/asset/${item.kind}?v=${assetVersion}`}
                    alt={item.label}
                    className="max-w-full max-h-full object-contain p-1.5"
                  />
                ) : (
                  <span className="text-[11px] text-slate-400">Not uploaded</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {item.has ? 'Replace' : 'Upload'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      handleUpload(item.kind, e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                {item.has && (
                  <button
                    type="button"
                    onClick={() => handleRemoveAsset(item.kind)}
                    className="p-1.5 rounded-xl border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50"
                    title="Remove"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Company & Bank Form */}
      <form onSubmit={handleSave} className="space-y-6">
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#1B365D]" />
            <h3 className="text-sm font-bold text-slate-900">Business Header Details</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Company / Business Name</label>
              <input
                type="text"
                value={form.company_name}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Company GSTIN</label>
              <input
                type="text"
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Phone / Contact</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Business Address</label>
              <textarea
                rows={2}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-[#1B365D]" />
            <h3 className="text-sm font-bold text-slate-900">Company Bank Details (Shown on PDF Footer)</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Bank Name</label>
              <input
                type="text"
                value={form.bank_name}
                onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
                placeholder="e.g., HDFC Bank"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Account Holder Name</label>
              <input
                type="text"
                value={form.account_name}
                onChange={(e) => setForm({ ...form, account_name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Account Number</label>
              <input
                type="text"
                value={form.account_number}
                onChange={(e) => setForm({ ...form, account_number: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">IFSC Code</label>
              <input
                type="text"
                value={form.ifsc_code}
                onChange={(e) => setForm({ ...form, ifsc_code: e.target.value.toUpperCase() })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Branch</label>
              <input
                type="text"
                value={form.branch}
                onChange={(e) => setForm({ ...form, branch: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">UPI ID</label>
              <input
                type="text"
                value={form.upi_id}
                onChange={(e) => setForm({ ...form, upi_id: e.target.value })}
                placeholder="company@hdfcbank"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#1B365D]" />
            <h3 className="text-sm font-bold text-slate-900">PDF Defaults, Instructions &amp; Terms</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Default Colour Theme</label>
              <select
                value={form.default_theme}
                onChange={(e) => setForm({ ...form, default_theme: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="navy">Navy Blue</option>
                <option value="green">Dark Green</option>
                <option value="black_gold">Black &amp; Gold</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Default PDF Number FY Format</label>
              <select
                value={form.pdf_prefix_style}
                onChange={(e) => setForm({ ...form, pdf_prefix_style: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="fy_start">Start Year (e.g., 2026/Dec/01)</option>
                <option value="fy_full">Full FY (e.g., 2026/2027/Dec/01)</option>
                <option value="fy_dash">Short FY (e.g., 2026-27/Dec/01)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Signature Label</label>
              <input
                type="text"
                value={form.signature_label}
                onChange={(e) => setForm({ ...form, signature_label: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Stamp Label</label>
              <input
                type="text"
                value={form.stamp_label}
                onChange={(e) => setForm({ ...form, stamp_label: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Payment Instructions</label>
              <textarea
                rows={3}
                value={form.payment_instructions}
                onChange={(e) => setForm({ ...form, payment_instructions: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Terms &amp; Conditions</label>
              <textarea
                rows={3}
                value={form.terms_conditions}
                onChange={(e) => setForm({ ...form, terms_conditions: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-sm font-semibold shadow-sm disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Company Settings'}
            </button>
          </div>
        </div>
      </form>

      {/* Data Backup & Restore */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">Data Management — Backup &amp; Restore</h3>
        <p className="text-xs text-slate-500">
          Export a complete JSON backup of all parties, charges, date-wise payments, PDF sequences, and statement records, or restore from an existing backup file.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <a
            href="/api/settings/backup/export"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-xs font-semibold shadow-sm"
          >
            <Download className="w-4 h-4" />
            Download Full JSON Backup
          </a>

          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer">
            <RotateCcw className="w-4 h-4" />
            Restore from Backup File
            <input type="file" accept="application/json,.json" className="hidden" onChange={handleBackupFileSelect} />
          </label>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(restoreData)}
        variant="warning"
        title="Restore Database from Backup"
        message={`Restoring this backup will replace current parties, payments, charges, and PDF sequence records with the backup contents (${restoreData?.parties?.length || 0} parties, ${(restoreData?.payments || []).length} payments).`}
        confirmText="Restore Backup"
        loading={restoring}
        onCancel={() => setRestoreData(null)}
        onConfirm={executeRestore}
      />
    </div>
  );
}
