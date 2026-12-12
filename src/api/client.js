async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: options.body instanceof FormData
      ? undefined
      : { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const err = new Error((data && data.error) || (data && data.message) || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  getHealth: () => request('/api/health'),
  getDashboard: () => request('/api/dashboard'),

  // Parties
  getParties: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/parties${qs ? `?${qs}` : ''}`);
  },
  getParty: (id) => request(`/api/parties/${id}`),
  createParty: (payload) => request('/api/parties', { method: 'POST', body: JSON.stringify(payload) }),
  updateParty: (id, payload) => request(`/api/parties/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteParty: (id) => request(`/api/parties/${id}`, { method: 'DELETE' }),

  // Charges (Debits)
  addCharge: (partyId, payload) => request(`/api/parties/${partyId}/charges`, { method: 'POST', body: JSON.stringify(payload) }),
  updateCharge: (partyId, chargeId, payload) => request(`/api/parties/${partyId}/charges/${chargeId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteCharge: (partyId, chargeId) => request(`/api/parties/${partyId}/charges/${chargeId}`, { method: 'DELETE' }),

  // Payments (Credits)
  addPayment: (partyId, payload) => request(`/api/parties/${partyId}/payments`, { method: 'POST', body: JSON.stringify(payload) }),
  updatePayment: (partyId, paymentId, payload) => request(`/api/parties/${partyId}/payments/${paymentId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deletePayment: (partyId, paymentId) => request(`/api/parties/${partyId}/payments/${paymentId}`, { method: 'DELETE' }),

  // Statements & PDF Numbering
  getNumberingStatus: ({ financialYear, month, date }) => {
    const qs = new URLSearchParams();
    if (financialYear) qs.set('financialYear', financialYear);
    if (month) qs.set('month', month);
    if (date) qs.set('date', date);
    return request(`/api/statements/numbers/status?${qs.toString()}`);
  },
  getStatements: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    return request(`/api/statements${qs.toString() ? `?${qs.toString()}` : ''}`);
  },
  generateStatement: (payload) => request('/api/statements/generate', { method: 'POST', body: JSON.stringify(payload) }),
  regenerateStatement: (id, payload = {}) => request(`/api/statements/${id}/regenerate`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteStatement: (id) => request(`/api/statements/${id}`, { method: 'DELETE' }),

  // Settings & Assets & Backup
  getSettings: () => request('/api/settings'),
  updateSettings: (payload) => request('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  uploadAsset: (kind, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/api/settings/upload/${kind}`, { method: 'POST', body: fd });
  },
  removeAsset: (kind) => request(`/api/settings/upload/${kind}`, { method: 'DELETE' }),
  restoreBackup: (jsonData) => request('/api/settings/backup/restore', { method: 'POST', body: JSON.stringify(jsonData) })
};
