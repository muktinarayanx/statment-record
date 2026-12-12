import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api/client.js';
import Layout from './components/Layout.jsx';
import Toast from './components/Toast.jsx';
import NewPartyModal from './components/NewPartyModal.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Parties from './pages/Parties.jsx';
import PartyLedger from './pages/PartyLedger.jsx';
import Statements from './pages/Statements.jsx';
import Settings from './pages/Settings.jsx';

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedPartyId, setSelectedPartyId] = useState(null);
  const [settings, setSettings] = useState(null);
  const [dbStatus, setDbStatus] = useState(null);
  const [newPartyOpen, setNewPartyOpen] = useState(false);
  const [toasts, setToasts] = useState([]);

  const notify = useCallback((message, type = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const [settingsRes, healthRes] = await Promise.all([
        api.getSettings(),
        api.getHealth()
      ]);
      setSettings(settingsRes.settings);
      setDbStatus(healthRes.database || null);
    } catch {
      // handled gracefully
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const openParty = (partyId) => {
    setSelectedPartyId(partyId);
    setActiveTab('ledger');
  };

  const handleNavigate = (tab) => {
    setActiveTab(tab);
    if (tab !== 'ledger') setSelectedPartyId(null);
  };

  return (
    <>
      <Layout
        activeTab={activeTab}
        onNavigate={handleNavigate}
        companyName={settings?.company_name}
        hasLogo={settings?.has_logo}
        dbStatus={dbStatus}
        onNewParty={() => setNewPartyOpen(true)}
      >
        {activeTab === 'dashboard' && (
          <Dashboard
            onOpenParty={openParty}
            onNavigate={handleNavigate}
            onNewParty={() => setNewPartyOpen(true)}
            notify={notify}
          />
        )}

        {activeTab === 'parties' && (
          <Parties
            onOpenParty={openParty}
            onNewParty={() => setNewPartyOpen(true)}
            notify={notify}
          />
        )}

        {activeTab === 'ledger' && selectedPartyId && (
          <PartyLedger
            partyId={selectedPartyId}
            settings={settings}
            onBack={() => handleNavigate('parties')}
            onSettingsUpdated={loadSettings}
            notify={notify}
          />
        )}

        {activeTab === 'statements' && (
          <Statements
            onOpenParty={openParty}
            notify={notify}
          />
        )}

        {activeTab === 'settings' && (
          <Settings
            settings={settings}
            onSettingsUpdated={loadSettings}
            notify={notify}
          />
        )}
      </Layout>

      <NewPartyModal
        open={newPartyOpen}
        onClose={() => setNewPartyOpen(false)}
        onCreated={(party) => openParty(party.id)}
        notify={notify}
      />

      <Toast
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </>
  );
}
