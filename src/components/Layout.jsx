import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  FileText,
  Settings,
  Menu,
  X,
  Plus,
  Building2,
  Database
} from 'lucide-react';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'parties', label: 'Parties & Ledgers', icon: Users },
  { id: 'statements', label: 'PDF Statements', icon: FileText },
  { id: 'settings', label: 'Company & Backup', icon: Settings }
];

export default function Layout({
  activeTab,
  onNavigate,
  companyName,
  hasLogo,
  dbStatus,
  onNewParty,
  children
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNav = (id) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#1B365D] text-white shadow-xl">
        <div className="flex items-center gap-3 px-5 py-5 border-b border-white/10">
          <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center overflow-hidden shrink-0">
            {hasLogo ? (
              <img src="/api/settings/asset/logo" alt="Logo" className="w-full h-full object-contain bg-white p-1" />
            ) : (
              <Building2 className="w-5 h-5 text-blue-100" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{companyName || 'Party Ledger'}</p>
            <p className="text-[11px] text-blue-200 truncate">Accounts &amp; Statements</p>
          </div>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id || (activeTab === 'ledger' && item.id === 'parties');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? 'bg-white text-[#1B365D] shadow-sm'
                    : 'text-blue-100 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          <button
            type="button"
            onClick={onNewParty}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-500 hover:bg-blue-400 text-white text-sm font-semibold shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            New Party
          </button>

          {dbStatus && (
            <div className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/10 text-[11px] text-blue-100">
              <Database className={`w-3.5 h-3.5 shrink-0 ${dbStatus.engine === 'mongodb' ? 'text-emerald-300' : 'text-amber-300'}`} />
              <div className="min-w-0">
                <div className="font-semibold truncate">
                  {dbStatus.engine === 'mongodb' ? 'MongoDB Atlas' : 'Local SQLite'}
                </div>
                {dbStatus.engine !== 'mongodb' && dbStatus.needsPasswordInEnv && (
                  <div className="text-[10px] text-blue-200 truncate">Set password in .env</div>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Header + Drawer */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl text-slate-600 hover:bg-slate-100"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-[#1B365D] truncate">
                Party Ledger &amp; Dues Statement Generator
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onNewParty}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1B365D] hover:bg-[#142947] text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Add Party</span>
              <span className="sm:hidden">New</span>
            </button>
          </div>
        </header>

        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/50"
              onClick={() => setMobileOpen(false)}
            />
            <div className="relative w-64 max-w-[80vw] bg-[#1B365D] text-white flex flex-col h-full shadow-2xl">
              <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
                <span className="font-semibold text-sm truncate">{companyName || 'Party Ledger'}</span>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="p-1.5 rounded-lg text-blue-100 hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1.5">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id || (activeTab === 'ledger' && item.id === 'parties');
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNav(item.id)}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium ${
                        active ? 'bg-white text-[#1B365D]' : 'text-blue-100 hover:bg-white/10'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
