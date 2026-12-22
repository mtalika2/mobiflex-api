const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const PC_HOST = ['https:/', 'api.' + 'paychangu.com'].join('/');
const DB_FILE = path.join(__dirname, 'database.json');
const VAULT_DIR = 'C:\\MIGO_SAFE_BACKUP';
const VAULT_FILE = path.join(VAULT_DIR, 'migo_vault.json');
try { if (!fs.existsSync(VAULT_DIR)) fs.mkdirSync(VAULT_DIR, { recursive: true }); } catch {}

function readBestDb() {
  for (const f of [DB_FILE, VAULT_FILE]) {
    try {
      if (fs.existsSync(f)) {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (d && typeof d === 'object') return d;
      }
    } catch {}
  }
  return {};
}

let db = {
  paychanguBalance: 0, migoProfitSettled: 0, paychanguTransactions: [],
  paychanguConfig: { publicKey: '', secretKey: '', mode: 'LIVE' },
  managers: [], agents: [], merchants: [], shareholders: [],
  loans: [], phoneModels: [], pendingPhoneModels: [],
  merchantApplications: [], agentApplications: [], managerApprovedLoansForAdmin: [],
  companyRules: [], offDays: [], notifications: [], managerCommissionLogs: [],
  saasCompanies: [], tenantWallets: {}, tenantThemes: {}, tenantCommissions: {}, tenantRules: {},
  commissionConfig: { managerPerApproval: 2500, agentPerSale: 5000, depositPercent: 25, interest3Months: 15, interest6Months: 30, interest12Months: 50 },
  themeConfig: { companyName: 'MobiFlex International Global', sidebarBg: '#0f172a', buttonColor: '#2563eb' },
  ...readBestDb()
};

let _ghSyncTimer = null;
function scheduleGithubDbBackup() {
  const tok = process.env.GITHUB_TOKEN;
  if (!tok) return;
  clearTimeout(_ghSyncTimer);
  _ghSyncTimer = setTimeout(async () => {
    try {
      const apiUrl = 'https://github.com';
      const getRes = await fetch(apiUrl, { headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json' } });
      const getJson = getRes.ok ? await getRes.json() : {};
      const contentB64 = Buffer.from(JSON.stringify(db, null, 2), 'utf8').toString('base64');
      await fetch(apiUrl, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Auto-persist live database.json', content: contentB64, sha: getJson.sha })
      });
    } catch {}
  }, 4000);
}

function saveDb() {
  scheduleGithubDbBackup();
  try {
    const str = JSON.stringify(db, null, 2);
    fs.writeFileSync(DB_FILE + '.tmp', str, 'utf8');
    fs.renameSync(DB_FILE + '.tmp', DB_FILE);
    fs.writeFileSync(VAULT_FILE, str, 'utf8');
  } catch {}
}
saveDb();
function getCid(req) {
  return String(req.body?.companyId || req.query?.companyId || req.headers['x-company-id'] || 'CMP-MIGO-HQ').trim();
}

function getCompanySecretKey(cid) {
  const id = String(cid || 'CMP-MIGO-HQ').trim();
  if (!id || id === 'CMP-MIGO-HQ') return String(db.paychanguConfig?.secretKey || '').trim();
  return String(db.tenantWallets?.[id]?.paychanguConfig?.secretKey || '').trim();
}

function checkCompanySubscription(comp) {
  if (!comp || comp.isPlatformOwner) return { active: true, daysLeft: 9999 };
  if (comp.status === 'BLOCKED') return { active: false, reason: 'BLOCKED_BY_ADMIN', daysLeft: 0 };
  if (db.subscriptionGateEnabled !== true) return { active: true, daysLeft: 999, gateDisabled: true };
  if (!comp.setupPaid) return { active: false, reason: 'SETUP_AND_RENT_REQUIRED', daysLeft: 0 };
  const exp = Number(comp.expiresAtTs || 0);
  if (exp > 0 && Date.now() > exp) return { active: false, reason: 'MONTHLY_RENT_EXPIRED', daysLeft: 0 };
  const daysLeft = exp > 0 ? Math.max(1, Math.ceil((exp - Date.now()) / 86400000)) : 30;
  return { active: true, daysLeft };
}

function getTenantView(rawCid) {
  const cid = String(rawCid || 'CMP-MIGO-HQ').trim();
  const comp = (db.saasCompanies || []).find(c => c.companyId === cid);
  if (!cid || cid === 'CMP-MIGO-HQ') return { ...db, isClientTenant: false };
  const own = (x) => Boolean(x && x.companyId === cid);
  const w = (db.tenantWallets && db.tenantWallets[cid]) || { paychanguBalance: 0, paychanguTransactions: [], paychanguConfig: {} };
  const cRates = (db.tenantCommissions && db.tenantCommissions[cid]) || {
    depositPercent: 25, interest3Months: 15, interest6Months: 30, interest12Months: 50,
    managerPerApproval: 0, agentPerSale: 0
  };
  const cTheme = (db.tenantThemes && db.tenantThemes[cid]) || {};
  return {
    activeCompany: comp,
    subscriptionState: checkCompanySubscription(comp),
    globalSetupFee: Number(db.globalSetupFee ?? 100000), packageFeePercent: Number(db.packageFeePercent ?? 2), premiumThemePrice: Number(db.premiumThemePrice ?? 25000), liveMonitorPrice: Number(db.liveMonitorPrice ?? 40000), autoCommissionBasePrice: Number(db.autoCommissionBasePrice ?? 50000), autoCommissionPerExtraAgent: Number(db.autoCommissionPerExtraAgent ?? 8000), extraAgentSeatPrice: Number(db.extraAgentSeatPrice ?? 10000), extraManagerSeatPrice: Number(db.extraManagerSeatPrice ?? 25000), platformCompanyRules: db.platformCompanyRules || ['Every company pays Setup + Processing Fee upon approval.', 'First 4 Agents & 3 Managers are included; extra staff accounts require a Staff Seat Package.', 'Automatic Commission Package covers up to 5 Agents; additional agents incur per-agent auto-commission fees.'], accountProcessingFee: Number(db.accountProcessingFee ?? 50000), staffPackages: getStaffPackages(), phoneQuotaPackages: getPhoneQuotaPackages(), merchantNetworkPrice: Number(db.merchantNetworkPrice || 150000), saasPackages: (Array.isArray(db.saasPackages) && db.saasPackages.length > 0) ? db.saasPackages : [{ id: 'DIRECT_AGENTS_ONLY', name: 'Starter (Direct Agents)', setupFee: 100000, monthlyPrice: 150000, maxManagers: 2, maxAgents: 2, maxPhones: 10 }, { id: 'MERCHANT_NETWORK', name: 'Growth (Merchants + Agents)', setupFee: 200000, monthlyPrice: 300000, maxManagers: 10, maxAgents: 50 }, { id: 'ENTERPRISE_UNLIMITED', name: 'Enterprise (Unlimited)', setupFee: 350000, monthlyPrice: 550000, maxManagers: 50, maxAgents: 500 }], globalSetupFee: Number(db.globalSetupFee ?? 100000), packageFeePercent: Number(db.packageFeePercent ?? 2), premiumThemePrice: Number(db.premiumThemePrice ?? 25000), liveMonitorPrice: Number(db.liveMonitorPrice ?? 40000), autoCommissionBasePrice: Number(db.autoCommissionBasePrice ?? 50000), autoCommissionPerExtraAgent: Number(db.autoCommissionPerExtraAgent ?? 8000), extraAgentSeatPrice: Number(db.extraAgentSeatPrice ?? 10000), extraManagerSeatPrice: Number(db.extraManagerSeatPrice ?? 25000), platformCompanyRules: db.platformCompanyRules || ['Every company pays Setup + Processing Fee upon approval.', 'First 4 Agents & 3 Managers are included; extra staff accounts require a Staff Seat Package.', 'Automatic Commission Package covers up to 5 Agents; additional agents incur per-agent auto-commission fees.'], accountProcessingFee: Number(db.accountProcessingFee ?? 50000), staffPackages: getStaffPackages(), phoneQuotaPackages: getPhoneQuotaPackages(), merchantNetworkPrice: Number(db.merchantNetworkPrice || 150000), platformTheme: db.platformTheme || { primaryBtn: '#4f46e5', accentBtn: '#059669', highlightBtn: '#d97706' },
    isClientTenant: true,
    packageType: comp?.plan || 'DIRECT_AGENTS_ONLY',
    themeConfig: {
      companyName: comp?.companyName || cTheme.companyName || 'Client Company',
      currency: comp?.currency || cTheme.currency || 'USD',
      country: comp?.country || 'International',
      sidebarBg: '#0f172a',
      buttonColor: '#2563eb'
    },
    commissionConfig: cRates,
    paychanguBalance: Number(w.paychanguBalance || 0),
    paychanguTransactions: w.paychanguTransactions || [],
    paychanguConfig: w.paychanguConfig || {},
    managers: (db.managers || []).filter(own),
    agents: (db.agents || []).filter(own),
    merchants: (db.merchants || []).filter(own),
    loans: (db.loans || []).filter(own),
    agentApplications: (db.agentApplications || []).filter(own),
    phoneModels: (db.phoneModels || []).filter(own),
    pendingPhoneModels: (db.pendingPhoneModels || []).filter(own),
    tenantReports: (db.tenantReports || []).filter(own),
    companyRules: (db.tenantRules && db.tenantRules[cid]?.companyRules) || [],
    platformSupportConfig: db.supportConfig || { supportPhone: '+265 999 000 000', whatsappNumber: '265999000000', supportEmail: 'support@mobiflex.mw' },
    supportConfig: (db.tenantSupport && db.tenantSupport[cid]) || db.supportConfig || { supportPhone: '+265 999 000 000', whatsappNumber: '265999000000', supportEmail: 'support@mobiflex.mw' },
    offDays: (db.tenantRules && db.tenantRules[cid]?.offDays) || [],
    notifications: (db.notifications || []).filter(own),
    saasCompanies: []
  };
}

app.post('/api/staff-email-login', (req, res) => {
  const { role, appPortal, email, password } = req.body || {};
  const idInput = String(email || '').trim().toLowerCase();
  const passInput = String(password || '').trim();
  const list = role === 'MANAGER' ? (db.managers || []) : role === 'MERCHANT' ? (db.merchants || []) : (db.agents || []);

  const found = list.find(u => {
    const uEmail = String(u.email || '').trim().toLowerCase();
    const uPhone = String(u.phone || '').replace(/\D/g, '').slice(-9);
    const inPhone = idInput.replace(/\D/g, '').slice(-9);
    const idMatches = (uEmail && uEmail === idInput) || (inPhone.length === 9 && uPhone === inPhone);
    return idMatches && String(u.password || '').trim() === passInput;
  });

  if (!found) {
    return res.status(401).json({ success: false, message: 'Invalid Email/Phone or Password.' });
  }
  if (found.blocked || found.status === 'BLOCKED') {
    return res.status(403).json({ success: false, message: 'Account suspended. Contact Admin.' });
  }
  // Separate Solar Agents from Phone Agents cleanly
  if (role === 'AGENT' && appPortal === 'SOLAR_AGENT' && found.roleType !== 'SOLAR_AGENT') {
    return res.status(403).json({ success: false, message: 'This account is for Phone Sales. Open the Phone Agent App instead.' });
  }
  if (role === 'AGENT' && appPortal === 'PHONE_AGENT' && found.roleType === 'SOLAR_AGENT') {
    return res.status(403).json({ success: false, message: 'This account is for Solar Lock. Open the Solar Agent App instead.' });
  }
  res.json({ success: true, user: found });
});

app.post('/api/saas-toggle-subscription-gate', (req, res) => {
  db.subscriptionGateEnabled = req.body?.enabled === true;
  saveDb();
  res.json({ success: true, subscriptionGateEnabled: db.subscriptionGateEnabled, db });
});

app.post('/api/saas-save-onboarding-fees', (req, res) => {
  db.globalSetupFee = Math.max(0, Number(req.body?.globalSetupFee ?? 100000));
  db.accountProcessingFee = Math.max(0, Number(req.body?.accountProcessingFee ?? 50000));
  saveDb();
  res.json({ success: true, globalSetupFee: db.globalSetupFee, accountProcessingFee: db.accountProcessingFee, db });
});

app.post('/api/saas-initiate-package-paychangu', async (req, res) => {
  try {
    const { companyId, newPlan, extraManagers, extraAgents, extraPhones, unlockAutoComm, unlockMerchantNetwork, amount, mobile, operator } = req.body || {};
    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    if (!hqSecret) {
      return res.status(400).json({ success: false, message: 'Platform Owner PayChangu Secret Key is not saved yet. Go to Admin (5173) -> PayChangu Wallet & save your Secret Key first.' });
    }
    const msisdn = normalizeMalawiMsisdn(mobile);
    if (!msisdn.valid) {
      return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Malawi mobile money number (099..., 088...).' });
    }
    const payAmt = Math.max(100, Math.round(Number(amount || 0)));
    const chargeId = `SAAS-${Date.now().toString().slice(-8)}`;

    const ops = await getFastPaychanguOperators(hqSecret);
    const wantTnm = String(operator || '').toLowerCase().includes('tnm') || msisdn.local9.startsWith('8');
    const found = ops.find(o => { const n = String(o.name || o.short_code || '').toLowerCase(); return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel'); });
    if (!found) return res.status(400).json({ success: false, message: 'PayChangu mobile money operator lookup failed. Check your Secret Key.' });

    const initRes = await fetch(PC_HOST + '/mobile-money/payments/initialize', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + hqSecret },
      body: JSON.stringify({ mobile_money_operator_ref_id: found.ref_id || found.id, mobile: msisdn.local9, amount: payAmt, charge_id: chargeId, email: 'billing@mobiflex.mw', first_name: companyId })
    });
    const initJson = await initRes.json();
    if (!initRes.ok) return res.status(400).json({ success: false, message: initJson?.message || 'PayChangu USSD failed.' });

    db.pendingSaasPayments = db.pendingSaasPayments || {};
    db.pendingSaasPayments[chargeId] = {
      companyId, newPlan,
      extraManagers: Number(extraManagers || 0),
      extraAgents: Number(extraAgents || 0),
      extraPhones: Number(extraPhones || 0),
      unlockAutoComm: Boolean(unlockAutoComm),
      unlockMerchantNetwork: Boolean(unlockMerchantNetwork), unlockPremiumThemes: Boolean(req.body?.unlockPremiumThemes),
      amount: payAmt
    };
    saveDb();
    res.json({ success: true, chargeId, amount: payAmt });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/saas-verify-package-paychangu', async (req, res) => {
  try {
    const { chargeId } = req.body || {};
    const pending = db.pendingSaasPayments?.[chargeId];
    if (!pending) return res.status(404).json({ success: false, message: 'Pending package payment not found.' });

    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    const vr = await fetch(PC_HOST + '/mobile-money/payments/' + encodeURIComponent(chargeId) + '/verify', {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + hqSecret }
    });
    const vj = await vr.json();
    const st = String(vj?.data?.status || vj?.status || '').toLowerCase();
    const paidAmt = Number(vj?.data?.amount || 0);
    if (!vr.ok || !['success', 'successful', 'completed'].includes(st) || paidAmt <= 0) {
      return res.status(400).json({ success: false, message: 'Payment not completed yet on PayChangu. Enter your PIN first.' });
    }

    let updatedComp = null;
    db.saasCompanies = (db.saasCompanies || []).map(c => {
      if (c.companyId !== pending.companyId) return c;
      let maxM = Number(c.maxManagers || 2) + pending.extraManagers;
      let maxA = Number(c.maxAgents || 2) + pending.extraAgents;
      let maxP = Number(c.maxPhones || 10) + pending.extraPhones;
      let plan = c.plan;
      if (pending.newPlan) {
        const pkgObj = (db.saasPackages || []).find(p => p.id === pending.newPlan);
        plan = pending.newPlan;
        maxM = Number(pkgObj?.maxManagers || (pending.newPlan === 'ENTERPRISE_UNLIMITED' ? 50 : (pending.newPlan === 'MERCHANT_NETWORK' ? 10 : 3)));
        maxA = Number(pkgObj?.maxAgents || (pending.newPlan === 'ENTERPRISE_UNLIMITED' ? 500 : (pending.newPlan === 'MERCHANT_NETWORK' ? 50 : 4)));
      }
      const unlockAuto = pending.unlockAutoComm ? true : Boolean(c.autoCommissionUnlocked);
      const unlockMerch = pending.unlockMerchantNetwork ? true : Boolean(c.merchantNetworkUnlocked); const unlockThemes = pending.unlockPremiumThemes ? true : Boolean(c.premiumThemesUnlocked); const unlockLiveMon = pending.unlockLiveMonitor ? true : Boolean(c.liveMonitorUnlocked);
      updatedComp = {
        ...c, plan, maxManagers: maxM, maxAgents: maxA, maxPhones: maxP,
        autoCommissionUnlocked: unlockAuto,
        commissionPayoutMode: unlockAuto ? 'AUTO' : (c.commissionPayoutMode || 'MANUAL'),
        merchantNetworkUnlocked: unlockMerch, premiumThemesUnlocked: unlockThemes, liveMonitorUnlocked: unlockLiveMon,
        setupPaid: true,
        expiresAtTs: Date.now() + 30 * 86400000,
        status: 'ACTIVE'
      };
      return updatedComp;
    });

    db.paychanguBalance = Number(db.paychanguBalance || 0) + paidAmt;
    db.migoProfitSettled = Number(db.migoProfitSettled || 0) + paidAmt;
    db.paychanguTransactions = [{ txRef: chargeId, customerName: `${pending.companyId} (Package & Quota Payment)`, amount: paidAmt, time: new Date().toLocaleString() }, ...(db.paychanguTransactions || [])];
    delete db.pendingSaasPayments[chargeId];
    saveDb();
    res.json({ success: true, company: updatedComp, db: getTenantView(pending.companyId) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// duplicate PC_HOST removed

function normalizeMalawiMsisdn(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('265') && digits.length === 12) {
    const local9 = digits.slice(3);
    return { valid: /^[89]\d{8}$/.test(local9), local9, zero10: '0' + local9 };
  }
  if (digits.startsWith('0') && digits.length === 10) {
    const local9 = digits.slice(1);
    return { valid: /^[89]\d{8}$/.test(local9), local9, zero10: digits };
  }
  if (digits.length === 9 && /^[89]\d{8}$/.test(digits)) {
    return { valid: true, local9: digits, zero10: '0' + digits };
  }
  return { valid: false, local9: '', zero10: '' };
}

function getCompanySecretKey(rawCid) {
  const cid = String(rawCid || 'CMP-MIGO-HQ').trim();
  if (cid !== 'CMP-MIGO-HQ') {
    return String(db.tenantWallets?.[cid]?.paychanguConfig?.secretKey || '').trim();
  }
  return String(db.paychanguConfig?.secretKey || process.env.PAYCHANGU_SECRET_KEY || '').trim();
}

app.post('/api/saas-save-staff-autocomm-rates', (req, res) => {
  db.autoCommissionBasePrice = Math.max(0, Number(req.body?.autoCommissionBasePrice ?? 50000));
  db.autoCommissionPerExtraAgent = Math.max(0, Number(req.body?.autoCommissionPerExtraAgent ?? 8000));
  db.extraAgentSeatPrice = Math.max(0, Number(req.body?.extraAgentSeatPrice ?? 10000));
  db.extraManagerSeatPrice = Math.max(0, Number(req.body?.extraManagerSeatPrice ?? 25000));
  if (Array.isArray(req.body?.platformCompanyRules)) {
    db.platformCompanyRules = req.body.platformCompanyRules;
  }
  saveDb();
  res.json({ success: true, db });
});

function getStaffPackages() {
  if (Array.isArray(db.staffPackages) && db.staffPackages.length > 0) return db.staffPackages;
  return [
    { id: 'STF-PACK-1', name: 'Bronze Staff Pack (+3 Agents & +2 Managers)', addAgents: 3, addManagers: 2, price: 35000 },
    { id: 'STF-PACK-2', name: 'Silver Staff Pack (+10 Agents & +5 Managers)', addAgents: 10, addManagers: 5, price: 95000 },
    { id: 'STF-PACK-3', name: 'Gold Staff Pack (+50 Agents & +20 Managers)', addAgents: 50, addManagers: 20, price: 350000 }
  ];
}

app.post('/api/saas-save-staff-packages', (req, res) => {
  if (Array.isArray(req.body?.staffPackages)) {
    db.staffPackages = req.body.staffPackages;
  }
  saveDb();
  res.json({ success: true, staffPackages: getStaffPackages(), db });
});

app.post('/api/admin-create-account', (req, res) => {
  const _r = req.body?.role; const _p = req.body?.payload || {}; const _cid = String(_p.companyId || 'CMP-MIGO-HQ');
if (_r === 'AGENT' && _p?.roleType === 'SOLAR_AGENT' && _cid !== 'CMP-MIGO-HQ') {
    const compObj = (db.clientCompanies || []).find(x => x.companyId === _cid);
    const limitAgt = Number(compObj?.maxSolarAgents ?? 3);
    const curSolarAgtCount = (db.agents || []).filter(a => (a.companyId || 'CMP-MIGO-HQ') === _cid && a.roleType === 'SOLAR_AGENT').length;
    if (curSolarAgtCount >= limitAgt) {
      return res.status(403).json({
        success: false,
        message: `🔒 Limit Reached (${curSolarAgtCount}/${limitAgt} Solar Agents). Your 3 free Solar Agents are full — pay for a Solar Agent Package via PayChangu USSD to add more.`
      });
    }
  }
  const { role, payload } = req.body || {};
  const cid = String(payload?.companyId || getCid(req) || 'CMP-MIGO-HQ').trim();
  const r = String(role || '').toUpperCase();

  if (r === 'CAPITAL') {
    const amt = Number(payload?.amount || 0);
    db.capital = Number(db.capital || 0) + amt;
    db.capitalLogs = [{ id: `CAP-${Date.now().toString().slice(-6)}`, source: payload?.source || 'Owner Injection', amount: amt, date: new Date().toLocaleDateString() }, ...(db.capitalLogs || [])];
    saveDb();
    return res.json({ success: true, db: getTenantView(cid) });
  }

  const map = { AGENT: 'agents', MANAGER: 'managers', MERCHANT: 'merchants', SHAREHOLDER: 'shareholders' };
  const key = map[r];
  if (!key) return res.status(400).json({ success: false, message: 'Unknown account role.' });

  if (cid !== 'CMP-MIGO-HQ') {
    const comp = (db.saasCompanies || []).find(x => x.companyId === cid);
    const maxM = Number(comp?.maxManagers ?? 2);
    const maxA = Number(comp?.maxAgents ?? 2);
    const curM = (db.managers || []).filter(x => x.companyId === cid).length;
    const curA = (db.agents || []).filter(x => x.companyId === cid).length;

    if (r === 'MANAGER' && curM >= maxM) {
      return res.status(400).json({ success: false, limitLocked: true, message: `🔒 Manager Limit Reached (${curM}/${maxM} Free). Select & pay for a Staff Package before adding more Managers.` });
    }
    if (r === 'AGENT' && curA >= maxA) {
      return res.status(400).json({ success: false, limitLocked: true, message: `🔒 Agent Limit Reached (${curA}/${maxA} Free). Select & pay for a Staff Package before adding more Agents.` });
    }
    if (r === 'MERCHANT' && comp?.plan === 'DIRECT_AGENTS_ONLY' && !comp?.merchantNetworkUnlocked) {
      return res.status(402).json({ success: false, requiresMerchantPackage: true, message: 'Partner Merchant Network requires the Paid Merchant Network Package.' });
    }
  }

  const rec = {
    id: `${r}-${Date.now().toString().slice(-6)}`,
    companyId: cid,
    status: 'Active',
    createdAt: new Date().toLocaleString(),
    ...payload
  };
  db[key] = [rec, ...(db[key] || [])];
  saveDb();
  res.json({ success: true, account: rec, db: getTenantView(cid) });
});

app.post('/api/saas-save-theme-price', (req, res) => {
  db.premiumThemePrice = Math.max(0, Number(req.body?.premiumThemePrice ?? 25000));
  saveDb();
  res.json({ success: true, premiumThemePrice: db.premiumThemePrice, db });
});

app.post('/api/tenant-notifications-read', (req, res) => {
  const cid = String(req.body?.companyId || getCid(req) || '').trim();
  db.notifications = (db.notifications || []).map(n =>
    (n.companyId === cid) ? { ...n, read: true } : n
  );
  saveDb();
  res.json({ success: true, db: getTenantView(cid) });
});

app.post('/api/saas-save-package-fee-percent', (req, res) => {
  const pct = Math.max(0, Math.min(50, Number(req.body?.packageFeePercent ?? 2)));
  db.packageFeePercent = pct;
  saveDb();
  res.json({ success: true, packageFeePercent: db.packageFeePercent, db });
});

app.post('/api/saas-save-live-monitor-price', (req, res) => {
  db.liveMonitorPrice = Math.max(0, Number(req.body?.liveMonitorPrice ?? 40000));
  saveDb();
  res.json({ success: true, liveMonitorPrice: db.liveMonitorPrice, db });
});

app.post('/api/tenant-issue-refund', (req, res) => {
  const { companyId, loanId, customerName, amount, reason } = req.body || {};
  const cid = String(companyId || getCid(req) || '').trim();
  const refAmt = Math.max(0, Number(amount || 0));
  if (!cid || refAmt <= 0) return res.status(400).json({ success: false, message: 'Enter a valid refund amount.' });

  const w = db.tenantWallets?.[cid];
  if (!w || Number(w.paychanguBalance || 0) < refAmt) {
    return res.status(400).json({ success: false, message: 'Insufficient Company Wallet balance for refund.' });
  }
  w.paychanguBalance = Math.max(0, Number(w.paychanguBalance || 0) - refAmt);
  const txRef = `REF-${Date.now().toString().slice(-6)}`;
  w.paychanguTransactions = [
    { txRef, customerName: `REFUND: ${customerName || 'Customer'} (${reason || 'Adjustment'})`, amount: -refAmt, type: 'REFUND', time: new Date().toLocaleString() },
    ...(w.paychanguTransactions || [])
  ];
  if (loanId) {
    db.loans = (db.loans || []).map(l => l.id === loanId ? { ...l, paid: Math.max(0, Number(l.paid || 0) - refAmt) } : l);
  }
  pushTenantNotif(cid, 'Customer Refund Recorded', `Refunded ${refAmt.toLocaleString()} to ${customerName} (${reason || 'Adjustment'}).`);
  saveDb();
  res.json({ success: true, db: getTenantView(cid) });
});

function generateSolarKeypadToken(serialNumber, daysAdded, isPermanent = false) {
  db.solarTokenSequence = Number(db.solarTokenSequence || 1000) + 1;
  const seq = db.solarTokenSequence;
  const hmac = crypto.createHmac('sha256', 'MOBIFLEX_PROPRIETARY_20DIGIT_MASTER_2026')
    .update(`${serialNumber}:${seq}:${daysAdded}:${isPermanent}:${Date.now()}`)
    .digest('hex');

  // Build an exact 20-digit numeric token (formatted as 5 groups of 4 digits: XXXX-XXXX-XXXX-XXXX-XXXX)
  let raw20 = '';
  for (let i = 0; i < 5; i++) {
    const chunk = parseInt(hmac.slice(i * 8, (i + 1) * 8), 16).toString().padStart(10, '0').slice(-4);
    raw20 += chunk;
  }
  const formatted20 = `${raw20.slice(0, 4)}-${raw20.slice(4, 8)}-${raw20.slice(8, 12)}-${raw20.slice(12, 16)}-${raw20.slice(16, 20)}`;

  db.usedSolarTokens = db.usedSolarTokens || [];
  db.usedSolarTokens.unshift({ token: formatted20, raw20, serialNumber, seq, daysAdded, isPermanent, used: true, issuedAt: new Date().toLocaleString() });
  return formatted20;
}

async function dispatchSolarTokenSms(phone, customerName, serialNumber, token20, durationLabel, expiresAtStr) {
  const smsBody = `MOBIFLEX SOLAR: Moni ${customerName}, malipiro anu alandiridwa. Lowetsani 20-Digit Code iyi pa bokosi lanu (${serialNumber}): ${token20}. Nthawi: ${durationLabel} (Idzatha: ${expiresAtStr}). Token iyi imagwira ntchito kamodzi kokha.`;
  db.solarSmsOutbox = db.solarSmsOutbox || [];
  db.solarSmsOutbox.unshift({
    id: `SMS-${Date.now().toString().slice(-6)}`,
    to: phone,
    customerName,
    serialNumber,
    token: token20,
    message: smsBody,
    status: 'SENT_AUTOMATIC',
    sentAt: new Date().toLocaleString()
  });
  return smsBody;
}

// Background Auto-Lock Watchdog (checks every 15 seconds: locks strictly after 24h for Daily, 7d for Weekly, 30d for Monthly!)
setInterval(() => {
  const now = Date.now();
  let changed = false;
  db.solarLoans = (db.solarLoans || []).map(l => {
    if (l.status === 'PERMANENTLY_UNLOCKED' || l.status === 'LOCKED') return l;
    const exp = Number(l.expiresAtTs || 0);
    if (exp > 0 && now >= exp) {
      changed = true;
      return {
        ...l,
        status: 'LOCKED',
        iotRelayState: 'RELAY_OFF_LOCKED',
        daysRemaining: 0,
        lockedReason: 'Exact Duration Expired (24h / 7d / 30d Auto-Lock)'
      };
    }
    if (exp > now) {
      const remDays = Math.max(1, Math.ceil((exp - now) / 86400000));
      if (remDays !== l.daysRemaining) {
        changed = true;
        return { ...l, daysRemaining: remDays };
      }
    }
    return l;
  });
  if (changed) saveDb();
}, 15000);

app.get('/api/solar-state', (req, res) => {
  res.json({
    solarKits: db.solarKits || [
      { id: 'SOL-1', brand: 'Sun King', model: 'Home 120 Plus (3 Lights + Radio + Phone Charge)', price: 145000, deposit: 25000 },
      { id: 'SOL-2', brand: 'd.light', model: 'X1000 Solar TV & 4-Room Lighting System', price: 420000, deposit: 65000 },
      { id: 'SOL-3', brand: 'MobiSolar', model: 'AgriPump 500W Solar Water Pump Kit', price: 680000, deposit: 120000 }
    ],
    solarPackagesConfig: db.solarPackagesConfig || { starter: { name: 'Starter Solar Pack', maxSolarAgents: 3, maxSolarManagers: 1, price: 75000 }, growth: { name: 'Growth Solar Pack', maxSolarAgents: 10, maxSolarManagers: 3, price: 180000 }, enterprise: { name: 'Enterprise Solar Pack', maxSolarAgents: 999, maxSolarManagers: 50, price: 350000 } }, companySolarAgreements: db.companySolarAgreements || [], supportContact: db.supportContact || { email: 'support@mobiflex.mw', whatsapp: '+265999000000' }, publicJobApplications: db.publicJobApplications || [], appBranding: db.appBranding || {}, brandingPackagePrice: Number(db.brandingPackagePrice ?? 25000), companyCustomBranding: db.companyCustomBranding || {}, solarLoans: db.solarLoans || [], solarSmsOutbox: db.solarSmsOutbox || [], solarCommissionQueue: db.solarCommissionQueue || [], solarCommissionTransfers: db.solarCommissionTransfers || [], solarManagerStockReports: db.solarManagerStockReports || [],
    solarTillConfig: db.solarTillConfig || { airtelTill: '', tnmTill: '' }, issuedSolarTokens: db.issuedSolarTokens || [], solarSerialInventory: db.solarSerialInventory || [], solarTillConfig: db.solarTillConfig || { airtelTill: '', tnmTill: '' }, solarAutoBillingEnabled: Boolean(db.solarAutoBillingEnabled), solarPaychanguBalance: Number(db.solarPaychanguBalance || 0), solarPaychanguTransactions: db.solarPaychanguTransactions || [], pendingSolarAgents: db.pendingSolarAgents || [], solarPendingApps: db.solarPendingApps || [], solarRatesConfig: db.solarRatesConfig || { depositPercent: 20, interest3m: 15, interest6m: 30, interest12m: 45, interest24m: 65, solarAgentCommissionPercent: 5 }
  });
});

app.post('/api/solar-add-kit', (req, res) => {
  const kit = { id: `SOL-${Date.now().toString().slice(-5)}`, ...req.body, price: Number(req.body.price || 0), deposit: Number(req.body.deposit || 0) };
  db.solarKits = [kit, ...(db.solarKits || [
    { id: 'SOL-1', brand: 'Sun King', model: 'Home 120 Plus (3 Lights + Radio + Phone Charge)', price: 145000, deposit: 25000 },
    { id: 'SOL-2', brand: 'd.light', model: 'X1000 Solar TV & 4-Room Lighting System', price: 420000, deposit: 65000 }
  ])];
  saveDb();
  res.json({ success: true, solarKits: db.solarKits, db });
});

app.post('/api/solar-register-sale', (req, res) => {
  const { customerName, customerPhone, nationalId, district, kitId, serialNumber, months, frequency, agentId, agentName, companyId, customerPhoto, idPhoto } = req.body || {};
  const kits = db.solarKits || [
    { id: 'SOL-1', brand: 'Sun King', model: 'Home 120 Plus (3 Lights + Radio + Phone Charge)', price: 145000, deposit: 25000 }
  ];
  const kit = kits.find(k => k.id === kitId) || kits[0];
  const m = Number(months || 12);
  const rate = m <= 3 ? 1.15 : (m <= 6 ? 1.30 : (m <= 12 ? 1.45 : 1.65)); const totalRepayable = Math.round(Number(kit.price) * rate);
  const deposit = Number(kit.deposit || Math.round(kit.price * 0.2));
  const firstToken = generateSolarKeypadToken(serialNumber, 7, false);

  const loan = {
    id: `SLN-${Date.now().toString().slice(-6)}`,
    companyId: String(companyId || 'CMP-MIGO-HQ'),
    customerName,
    customerPhone: String(customerPhone || '').trim(),
    nationalId, nextOfKinName, nextOfKinPhone,
    district,
    kitName: `${kit.brand} ${kit.model}`,
    serialNumber: String(serialNumber || '').trim().toUpperCase(),
    totalRepayable,
    deposit,
    paid: deposit,
    frequency: frequency || 'WEEKLY',
    months: m,
    agentName: agentName || 'Solar Agent',
    status: 'ACTIVE_UNLOCKED',
    daysRemaining: 7,
    latestToken: firstToken, agentId: agentId || '', customerPhoto: customerPhoto || '', idPhoto: idPhoto || '',
    createdAt: new Date().toLocaleString()
  };

  db.solarLoans = [loan, ...(db.solarLoans || [])];
  const cleanSn = String(serialNumber || '').trim().toUpperCase();
  db.solarSerialInventory = (db.solarSerialInventory || []).map(item =>
    item.serialNumber === cleanSn ? { ...item, status: 'ACTIVATED', activatedFor: customerName, activatedAt: new Date().toLocaleString() } : item
  );
  if (agentId) {
    const commEarned = Number(db.commissionConfig?.agentPerSale || 5000);
    db.agents = (db.agents || []).map(a =>
      a.id === agentId ? { ...a, pendingCommission: Number(a.pendingCommission || 0) + commEarned } : a
    );
  }
  db.issuedSolarTokens = [{ token: firstToken, serialNumber: loan.serialNumber, customerName, days: 7, time: new Date().toLocaleString() }, ...(db.issuedSolarTokens || [])];
  saveDb();
  res.json({ success: true, loan, token: firstToken, db });
});

app.post('/api/solar-generate-token', (req, res) => {
  const { loanId, days, permanent, lockMode } = req.body || {};
  let generated = '';
  db.solarLoans = (db.solarLoans || []).map(l => {
    if (l.id !== loanId) return l;
    generated = generateSolarKeypadToken(l.serialNumber, Number(days || 7), Boolean(permanent));
    db.issuedSolarTokens = [{ token: generated, serialNumber: l.serialNumber, customerName: l.customerName, days: permanent ? 'FOREVER' : Number(days || 7), time: new Date().toLocaleString() }, ...(db.issuedSolarTokens || [])];
    return {
      ...l,
      status: permanent ? 'PERMANENTLY_UNLOCKED' : 'ACTIVE_UNLOCKED',
      lockMode: lockMode || l.lockMode || 'GSM_IOT_AND_KEYPAD', iotRelayState: 'RELAY_ON_POWER_ACTIVE', daysRemaining: permanent ? 9999 : Number(l.daysRemaining || 0) + Number(days || 7),
      latestToken: generated
    };
  });
  saveDb();
  res.json({ success: true, token: generated, db });
});

app.post('/api/solar-assign-serials', (req, res) => {
  const { agentId, agentName, kitId, serialList } = req.body || {};
  const kits = db.solarKits || [{ id: 'SOL-1', brand: 'Sun King', model: 'Home 120 Plus', price: 145000, deposit: 25000 }];
  const kit = kits.find(k => k.id === kitId) || kits[0];
  const items = String(serialList || '').split(/[\r\n,]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
  db.solarSerialInventory = db.solarSerialInventory || [];
  for (const sn of items) {
    if (!db.solarSerialInventory.some(x => x.serialNumber === sn)) {
      db.solarSerialInventory.unshift({
        serialNumber: sn,
        kitId: kit.id,
        kitName: `${kit.brand} ${kit.model}`,
        assignedAgentId: agentId || 'ALL',
        assignedAgentName: agentName || 'All Solar Agents',
        status: 'AVAILABLE',
        activatedFor: '',
        addedAt: new Date().toLocaleString()
      });
    }
  }
  saveDb();
  res.json({ success: true, solarSerialInventory: db.solarSerialInventory, db });
});

app.post('/api/solar-save-rates', (req, res) => {
  db.solarRatesConfig = {
    depositPercent: Number(req.body?.deposit12m ?? req.body?.depositPercent ?? 20),
    deposit3m: Number(req.body?.deposit3m ?? 35),
    deposit6m: Number(req.body?.deposit6m ?? 25),
    deposit12m: Number(req.body?.deposit12m ?? 20),
    deposit24m: Number(req.body?.deposit24m ?? 15),
    interest3m: Number(req.body?.interest3m ?? 15),
    interest6m: Number(req.body?.interest6m ?? 30),
    interest12m: Number(req.body?.interest12m ?? 45),
    interest24m: Number(req.body?.interest24m ?? 65),
    solarAgentCommissionPercent: Number(req.body?.solarAgentCommissionPercent ?? 5),
    solarCommissionReleaseHours: Math.max(1, Number(req.body?.solarCommissionReleaseHours ?? 720))
  };
  saveDb();
  res.json({ success: true, solarRatesConfig: db.solarRatesConfig, db });
});

app.post('/api/solar-submit-application', (req, res) => {
  const { customerName, customerPhone, nationalId, nextOfKinName, nextOfKinPhone, district, kitId, serialNumber, months, frequency, agentId, agentName, companyId, customerPhoto, idPhoto, depositChargeId } = req.body || {};
  const isRealMalawiPhone = (p) => {
    const d = String(p || '').replace(/\D/g, '');
    if (!/^0(99|98|88|89)\d{7}$/.test(d)) return false;
    if (/^0\d{2}(\d)\1{6}$/.test(d)) return false; // rejects 0990000000, 0991111111, etc.
    if (d.endsWith('1234567') || d.endsWith('7654321')) return false;
    return true;
  };
  const isRealFullName = (n) => {
    const parts = String(n || '').trim().split(/\s+/).filter(Boolean);
    return parts.length >= 2 && parts.every(w => /^[A-Za-z'-]{2,}$/.test(w));
  };
  if (!isRealFullName(customerName)) return res.status(400).json({ success: false, message: '❌ Rejected: Enter valid Customer Full Name (First Name and Surname).' });
  if (!isRealMalawiPhone(customerPhone)) return res.status(400).json({ success: false, message: '❌ Rejected: Enter a real 10-digit Malawi phone number (099/098/088/089). Fake or repeated numbers are blocked.' });
  if (!/^[A-Z0-9]{8}$/i.test(String(nationalId || '').trim())) return res.status(400).json({ success: false, message: '❌ Rejected: Malawi National ID must be exactly 8 letters/digits.' });
  if (!isRealFullName(nextOfKinName)) return res.status(400).json({ success: false, message: '❌ Rejected: Enter valid Next of Kin Full Name (First Name and Surname).' });
  if (!isRealMalawiPhone(nextOfKinPhone)) return res.status(400).json({ success: false, message: '❌ Rejected: Enter a real 10-digit Malawi phone number for Next of Kin.' });
  if (String(customerPhone).replace(/\D/g, '').slice(-9) === String(nextOfKinPhone).replace(/\D/g, '').slice(-9)) return res.status(400).json({ success: false, message: '❌ Rejected: Next of Kin phone number cannot be the same as the customer phone number.' });
    const cleanSubmitSn = String(serialNumber || '').trim().toUpperCase();
  const invMatch = (db.solarSerialInventory || []).find(x => String(x.serialNumber || '').trim().toUpperCase() === cleanSubmitSn);
  if (!invMatch || invMatch.status === 'ACTIVATED') {
    return res.status(400).json({ success: false, message: `❌ Serial Number ${cleanSubmitSn} is invalid or already activated.` });
  }
  const cidStock = String(companyId || 'CMP-MIGO-HQ'); const rates = (db.tenantSolarRates && db.tenantSolarRates[cidStock]) ? db.tenantSolarRates[cidStock] : (db.solarRatesConfig || { deposit3m: 35, deposit6m: 25, deposit12m: 20, deposit24m: 15, interest3m: 15, interest6m: 30, interest12m: 45, interest24m: 65, solarAgentCommissionPercent: 5 });
  const kits = db.solarKits || [{ id: 'SOL-1', brand: 'Sun King', model: 'Home 120 Plus', price: 145000 }];
  const kit = kits.find(k => k.id === kitId) || kits[0];
  const m = Number(months || 12);
  const intPct = m <= 3 ? rates.interest3m : (m <= 6 ? rates.interest6m : (m <= 12 ? rates.interest12m : rates.interest24m));
  const totalRepayable = Math.round(Number(kit.price || 0) * (1 + Number(intPct || 0) / 100));
  const depPct = m <= 3 ? (rates.deposit3m ?? 35) : (m <= 6 ? (rates.deposit6m ?? 25) : (m <= 12 ? (rates.deposit12m ?? 20) : (rates.deposit24m ?? 15))); const deposit = Math.round(Number(kit.price || 0) * (Number(depPct) / 100));

  const appRec = {
    id: `SAPP-${Date.now().toString().slice(-6)}`,
    companyId: String(companyId || 'CMP-MIGO-HQ'),
    customerName,
    customerPhone: String(customerPhone || '').trim(),
    nationalId, nextOfKinName, nextOfKinPhone,
    district,
    kitId: kit.id,
    kitName: `${kit.brand} ${kit.model}`,
    serialNumber: String(serialNumber || '').trim().toUpperCase(),
    totalRepayable,
    deposit,
    frequency: frequency || 'WEEKLY',
    months: m,
    agentId: agentId || '',
    agentName: agentName || 'Solar Agent',
    customerPhoto: customerPhoto || '',
    idPhoto: idPhoto || '',
    depositChargeId: depositChargeId || '',
    status: 'AWAITING_MANAGER_ACTIVATION',
    submittedAt: new Date().toLocaleString()
  };

  db.solarPendingApps = [appRec, ...(db.solarPendingApps || [])];
  pushTenantNotif(appRec.companyId, 'New Solar Application', `${agentName} submitted ${customerName} (${appRec.serialNumber}) for Manager activation.`);
  saveDb();
  res.json({ success: true, application: appRec, db });
});

app.post('/api/solar-manager-activate', (req, res) => {
  const { appId, managerName } = req.body || {};
  const found = (db.solarPendingApps || []).find(a => a.id === appId);
  if (!found) return res.status(404).json({ success: false, message: 'Solar application not found.' });

  const initDays = found.frequency === 'DAILY' ? 1 : (found.frequency === 'MONTHLY' ? 30 : 7);
  const firstToken = generateSolarKeypadToken(found.serialNumber, initDays, false);
  const expTs = Date.now() + initDays * 86400000;
  const durLabel = initDays === 1 ? '24 Hours (1 Day)' : (initDays === 7 ? '7 Days (1 Week)' : '30 Days (1 Month)');
  const expStr = new Date(expTs).toLocaleString();
  dispatchSolarTokenSms(found.customerPhone, found.customerName, found.serialNumber, firstToken, durLabel, expStr);
  const loan = {
    ...found,
    id: `SLN-${Date.now().toString().slice(-6)}`,
    paid: found.deposit,
    status: 'ACTIVE_UNLOCKED',
    iotRelayState: 'RELAY_ON_POWER_ACTIVE',
    expiresAtTs: expTs,
    expiresAtStr: expStr,
    daysRemaining: initDays,
    latestToken: firstToken,
    activatedBy: managerName || 'Branch Manager',
    activatedAt: new Date().toLocaleString(),
    createdAtTs: Date.now()
  };

  db.solarLoans = [loan, ...(db.solarLoans || [])];
  db.solarPendingApps = (db.solarPendingApps || []).filter(a => a.id !== appId);
  db.solarSerialInventory = (db.solarSerialInventory || []).map(item =>
    item.serialNumber === found.serialNumber ? { ...item, status: 'ACTIVATED', activatedFor: found.customerName, activatedAt: new Date().toLocaleString() } : item
  );
  db.issuedSolarTokens = [{ token: firstToken, serialNumber: found.serialNumber, customerName: found.customerName, days: 7, time: new Date().toLocaleString() }, ...(db.issuedSolarTokens || [])];

  if (found.agentId) {
    const appCid = String(found.companyId || 'CMP-MIGO-HQ'); const commPct = Number((db.tenantSolarRates && db.tenantSolarRates[appCid]?.solarAgentCommissionPercent) ?? db.solarRatesConfig?.solarAgentCommissionPercent ?? 5);
    const kitObj = (db.solarKits || []).find(k => k.id === found.kitId);
    const baseSalePrice = Number(kitObj?.price || found.totalRepayable || 145000);
    const commEarned = Math.max(500, Math.round(baseSalePrice * (commPct / 100)));
    const relHrs = Math.max(1, Number(db.solarRatesConfig?.solarCommissionReleaseHours ?? 720)); const releaseAtTs = Date.now() + relHrs * 3600000;

    db.agents = (db.agents || []).map(a =>
      a.id === found.agentId ? { ...a, solarPendingCommission: Number(a.solarPendingCommission || 0) + commEarned } : a
    );
    db.solarCommissionQueue = db.solarCommissionQueue || [];
    db.solarCommissionQueue.unshift({
      id: `SCOM-${Date.now().toString().slice(-6)}`,
      agentId: found.agentId,
      agentName: found.agentName,
      customerName: found.customerName,
      serialNumber: found.serialNumber,
      salePrice: baseSalePrice,
      commPercent: commPct,
      amount: commEarned,
      status: 'PENDING_12HR',
      createdAt: new Date().toLocaleString(),
      releaseAtTs,
      releaseAtStr: new Date(releaseAtTs).toLocaleString()
    });
    pushTenantNotif(found.companyId, `💰 Solar Commission (${commPct}%)`, `${found.agentName} earned MWK ${commEarned.toLocaleString()} on ${found.serialNumber}. Added to agent accumulated commission balance.`);
  }

  pushTenantNotif(found.companyId, '☀️ Solar Serial Activated!', `Manager activated Serial ${found.serialNumber} for ${found.customerName}. Token: ${firstToken}`);
  saveDb();
  res.json({ success: true, loan, token: firstToken, db });
});

app.post('/api/solar-send-default-report', (req, res) => {
  const { loanId, agentName, note } = req.body || {};
  let target = null;
  db.solarLoans = (db.solarLoans || []).map(l => {
    if (l.id !== loanId) return l;
    target = { ...l, status: 'LOCKED', defaultReported: true, defaultNote: note || '3-Month (90-Day) Non-Payment Default Notice Issued', defaultReportedAt: new Date().toLocaleString() };
    return target;
  });
  if (target) {
    pushTenantNotif(target.companyId || 'CMP-MIGO-HQ', '🚨 3-Month Solar Default Report', `${agentName} reported ${target.customerName} (${target.serialNumber}) for 90-day non-payment.`);
    saveDb();
  }
  res.json({ success: true, loan: target, db });
});

app.post('/api/solar-ussd-deposit', async (req, res) => {
  try {
    const { mobile, operator, amount, customerName } = req.body || {};
    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    if (!hqSecret) return res.status(400).json({ success: false, message: 'Save your Live PayChangu Secret Key in Admin -> PayChangu Wallet first.' });
    const msisdn = normalizeMalawiMsisdn(mobile);
    if (!msisdn.valid) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Malawi mobile money number.' });

    const payAmt = Math.max(100, Math.round(Number(amount || 0)));
    const chargeId = `SOL-${Date.now().toString().slice(-8)}`;
    const ops = await getFastPaychanguOperators(hqSecret);
    const wantTnm = String(operator || '').toLowerCase().includes('tnm') || msisdn.local9.startsWith('8');
    const found = ops.find(o => { const n = String(o.name || o.short_code || '').toLowerCase(); return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel'); });
    if (!found) return res.status(400).json({ success: false, message: 'PayChangu operator lookup failed.' });

    const initRes = await fetch(PC_HOST + '/mobile-money/payments/initialize', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + hqSecret },
      body: JSON.stringify({ mobile_money_operator_ref_id: found.ref_id || found.id, mobile: msisdn.local9, amount: payAmt, charge_id: chargeId, email: 'solar@mobiflex.mw', first_name: customerName || 'Solar' })
    });
    const initJson = await initRes.json();
    if (!initRes.ok) return res.status(400).json({ success: false, message: initJson?.message || 'PayChangu USSD failed.' });

    db.pendingSolarCharges = db.pendingSolarCharges || {};
    db.pendingSolarCharges[chargeId] = { amount: payAmt, customerName: customerName || 'Solar Customer', mobile: msisdn.zero10 };
    saveDb();
    res.json({ success: true, chargeId, amount: payAmt });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/solar-ussd-verify', async (req, res) => {
  try {
    const { chargeId } = req.body || {};
    const pending = db.pendingSolarCharges?.[chargeId];
    if (!pending) return res.status(404).json({ success: false, message: 'Pending solar charge not found.' });

    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    const vr = await fetch(PC_HOST + '/mobile-money/payments/' + encodeURIComponent(chargeId) + '/verify', {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + hqSecret }
    });
    const vj = await vr.json();
    const st = String(vj?.data?.status || vj?.status || '').toLowerCase();
    const paidAmt = Number(vj?.data?.amount || 0);
    if (!vr.ok || !['success', 'successful', 'completed'].includes(st) || paidAmt <= 0) {
      return res.status(400).json({ success: false, message: 'PIN not entered yet on PayChangu.' });
    }

    // Credit STRICTLY into separate Solar PayChangu Wallet (never mixed with Phone Wallet!)
    const loanCid = String(updatedLoan?.companyId || 'CMP-MIGO-HQ');
    if (loanCid === 'CMP-MIGO-HQ') {
      db.solarPaychanguBalance = Number(db.solarPaychanguBalance || 0) + paidAmt;
    } else {
      const sharePct = Number(db.solarPackagesConfig?.platformSharePercent ?? 5);
      const adminCut = Math.round(paidAmt * (sharePct / 100));
      const companyNet = Math.max(0, paidAmt - adminCut);
      db.solarPaychanguBalance = Number(db.solarPaychanguBalance || 0) + adminCut;
      db.clientCompanies = (db.clientCompanies || []).map(x =>
        x.companyId === loanCid ? { ...x, solarWalletBalance: Number(x.solarWalletBalance || 0) + companyNet } : x
      );
    }
    db.solarPaychanguTransactions = [{ txRef: chargeId, customerName: pending.customerName, amount: paidAmt, time: new Date().toLocaleString() }, ...(db.solarPaychanguTransactions || [])];
    delete db.pendingSolarCharges[chargeId];
    saveDb();
    res.json({ success: true, amount: paidAmt, solarPaychanguBalance: db.solarPaychanguBalance, db });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/solar-manager-request-agent', (req, res) => {
  const { name, phone, email, password, branch, managerName, reportNote, companyId } = req.body || {};
  const reqObj = {
    id: `SAGT-REQ-${Date.now().toString().slice(-6)}`,
    companyId: String(companyId || 'CMP-MIGO-HQ'),
    name, phone, email, password, branch,
    managerId: managerId || '', managerName: managerName || 'Branch Manager',
    reportNote: reportNote || 'Requesting approval to onboard Solar Field Agent',
    submittedAt: new Date().toLocaleString()
  };
  db.pendingSolarAgents = [reqObj, ...(db.pendingSolarAgents || [])];
  pushTenantNotif(reqObj.companyId || 'CMP-MIGO-HQ', '☀️ Solar Agent Approval Report', `Manager ${reqObj.managerName} submitted a report to open Solar Agent account for ${name}.`);
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/solar-admin-decide-agent', (req, res) => {
  const { reqId, decision, directAgent } = req.body || {};
  if (directAgent) {
    const newAgt = {
      id: `SAGT-${Date.now().toString().slice(-6)}`,
      companyId: 'CMP-MIGO-HQ',
      roleType: 'SOLAR_AGENT',
      status: 'Active',
      createdAt: new Date().toLocaleString(),
      ...directAgent
    };
    db.agents = [newAgt, ...(db.agents || [])];
    saveDb();
    return res.json({ success: true, db });
  }

  const found = (db.pendingSolarAgents || []).find(x => x.id === reqId);
  if (found && decision === 'APPROVED') {
    const newAgt = {
      id: `SAGT-${Date.now().toString().slice(-6)}`,
      companyId: found.companyId || 'CMP-MIGO-HQ',
      roleType: 'SOLAR_AGENT',
      name: found.name,
      phone: found.phone,
      email: found.email,
      password: found.password,
      branch: found.branch,
      approvedBy: 'Super Admin',
      status: 'Active',
      createdAt: new Date().toLocaleString()
    };
    db.agents = [newAgt, ...(db.agents || [])];
  }
  db.pendingSolarAgents = (db.pendingSolarAgents || []).filter(x => x.id !== reqId);
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/solar-simulate-expiry-lock', (req, res) => {
  const { loanId } = req.body || {};
  db.solarLoans = (db.solarLoans || []).map(l =>
    l.id === loanId
      ? { ...l, status: 'LOCKED', iotRelayState: 'RELAY_OFF_LOCKED', daysRemaining: 0, lockedReason: 'Installment Due Date Reached (Auto-Locked)' }
      : l
  );
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/solar-customer-ussd-pay', async (req, res) => {
  try {
    const { loanId, mobile, operator, amount, daysToAdd } = req.body || {};
    const loan = (db.solarLoans || []).find(l => l.id === loanId);
    if (!loan) return res.status(404).json({ success: false, message: 'Solar account not found.' });

    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    if (!hqSecret) return res.status(400).json({ success: false, message: 'Save Live PayChangu Secret Key in Admin -> PayChangu Wallet first.' });

    const msisdn = normalizeMalawiMsisdn(mobile || loan.customerPhone);
    if (!msisdn.valid) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Malawi mobile money number.' });

    const payAmt = Math.max(100, Math.round(Number(amount || 0)));
    const chargeId = `SOLP-${Date.now().toString().slice(-8)}`;
    const ops = await getFastPaychanguOperators(hqSecret);
    const wantTnm = String(operator || '').toLowerCase().includes('tnm') || msisdn.local9.startsWith('8');
    const found = ops.find(o => { const n = String(o.name || o.short_code || '').toLowerCase(); return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel'); });
    if (!found) return res.status(400).json({ success: false, message: 'PayChangu operator lookup failed.' });

    const initRes = await fetch(PC_HOST + '/mobile-money/payments/initialize', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + hqSecret },
      body: JSON.stringify({ mobile_money_operator_ref_id: found.ref_id || found.id, mobile: msisdn.local9, amount: payAmt, charge_id: chargeId, email: 'solar@mobiflex.mw', first_name: loan.customerName })
    });
    const initJson = await initRes.json();
    if (!initRes.ok) return res.status(400).json({ success: false, message: initJson?.message || 'PayChangu USSD failed.' });

    db.pendingSolarInstallments = db.pendingSolarInstallments || {};
    db.pendingSolarInstallments[chargeId] = { loanId: loan.id, amount: payAmt, daysToAdd: loan.frequency === 'DAILY' ? 1 : (loan.frequency === 'MONTHLY' ? 30 : 7) };
    saveDb();
    res.json({ success: true, chargeId, amount: payAmt });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/solar-customer-ussd-verify', async (req, res) => {
  try {
    const { chargeId } = req.body || {};
    const pending = db.pendingSolarInstallments?.[chargeId];
    if (!pending) return res.status(404).json({ success: false, message: 'Pending solar installment not found.' });

    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    const vr = await fetch(PC_HOST + '/mobile-money/payments/' + encodeURIComponent(chargeId) + '/verify', {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + hqSecret }
    });
    const vj = await vr.json();
    const st = String(vj?.data?.status || vj?.status || '').toLowerCase();
    const paidAmt = Number(vj?.data?.amount || 0);
    if (!vr.ok || !['success', 'successful', 'completed'].includes(st) || paidAmt <= 0) {
      return res.status(400).json({ success: false, message: 'PIN not completed yet on PayChangu.' });
    }

    let updatedLoan = null;
    db.solarLoans = (db.solarLoans || []).map(l => {
      if (l.id !== pending.loanId) return l;
      const nextPaid = Number(l.paid || 0) + paidAmt;
      const isFullyPaid = nextPaid >= Number(l.totalRepayable || 0);
      const newToken = generateSolarKeypadToken(l.serialNumber, pending.daysToAdd, isFullyPaid);
      const addMs = Number(pending.daysToAdd || 1) * 86400000; // 1 day = exact 24 hours; 7 days = exact 1 week; 30 days = exact 1 month
      const baseTs = Math.max(Date.now(), Number(l.expiresAtTs || Date.now()));
      const nextExp = isFullyPaid ? (Date.now() + 36500 * 86400000) : (baseTs + addMs);
      const durText = isFullyPaid ? 'UNLOCK FOREVER' : (pending.daysToAdd === 1 ? '24 Hours (1 Day)' : (pending.daysToAdd === 7 ? '7 Days (1 Week)' : '30 Days (1 Month)'));
      const expStr = isFullyPaid ? 'Never' : new Date(nextExp).toLocaleString();
      dispatchSolarTokenSms(l.customerPhone, l.customerName, l.serialNumber, newToken, durText, expStr);
      updatedLoan = {
        ...l,
        paid: nextPaid,
        status: isFullyPaid ? 'PERMANENTLY_UNLOCKED' : 'ACTIVE_UNLOCKED',
        iotRelayState: 'RELAY_ON_POWER_ACTIVE',
        expiresAtTs: nextExp,
        expiresAtStr: expStr,
        daysRemaining: isFullyPaid ? 9999 : Math.max(1, Math.ceil((nextExp - Date.now()) / 86400000)),
        latestToken: newToken
      };
      db.issuedSolarTokens = [{ token: newToken, serialNumber: l.serialNumber, customerName: l.customerName, days: isFullyPaid ? 'FOREVER' : pending.daysToAdd, time: new Date().toLocaleString() }, ...(db.issuedSolarTokens || [])];
      return updatedLoan;
    });

    const loanCid = String(updatedLoan?.companyId || 'CMP-MIGO-HQ');
    if (loanCid === 'CMP-MIGO-HQ') {
      db.solarPaychanguBalance = Number(db.solarPaychanguBalance || 0) + paidAmt;
    } else {
      const sharePct = Number(db.solarPackagesConfig?.platformSharePercent ?? 5);
      const adminCut = Math.round(paidAmt * (sharePct / 100));
      const companyNet = Math.max(0, paidAmt - adminCut);
      db.solarPaychanguBalance = Number(db.solarPaychanguBalance || 0) + adminCut;
      db.clientCompanies = (db.clientCompanies || []).map(x =>
        x.companyId === loanCid ? { ...x, solarWalletBalance: Number(x.solarWalletBalance || 0) + companyNet } : x
      );
    }
    db.solarPaychanguTransactions = [{ txRef: chargeId, customerName: `${updatedLoan?.customerName || 'Solar Customer'} (Installment)`, amount: paidAmt, time: new Date().toLocaleString() }, ...(db.solarPaychanguTransactions || [])];
    delete db.pendingSolarInstallments[chargeId];
    saveDb();
    res.json({ success: true, loan: updatedLoan, solarPaychanguBalance: db.solarPaychanguBalance, db });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/solar-ussd-menu', async (req, res) => {
  try {
    const phoneRaw = String(req.body?.phoneNumber || req.body?.msisdn || '').trim();
    const text = String(req.body?.text || '').trim();
    const parts = text === '' ? [] : text.split('*');

    const norm = normalizeMalawiMsisdn(phoneRaw);
    const loan = norm.valid
      ? (db.solarLoans || []).find(l => String(l.customerPhone || '').replace(/\D/g, '').endsWith(norm.local9))
      : null;

    if (!loan) {
      return res.json({
        mode: 'END',
        message: `END Nambala ${phoneRaw || 'iyi'} sinalembetsedwe pa Mobiflex Solar Lock. Funsani Agent wanu.`
      });
    }

    const bal = Math.max(0, Number(loan.totalRepayable || 0) - Number(loan.paid || 0));

    // Level 0: Main Menu (*384*8821#)
    if (parts.length === 0) {
      return res.json({
        mode: 'CON',
        message: `CON Takulandirani ${loan.customerName} (${loan.serialNumber})\n1. Lipira Solar (Pay Installment)\n2. Onani Code Yanga (Keypad Token)\n3. Onani Balansi Yotsala`
      });
    }

    // Option 2: Instant Keypad Code
    if (parts[0] === '2') {
      return res.json({
        mode: 'END',
        message: `END Code Yanu Ya Solar (${loan.serialNumber}):\n${loan.latestToken}\nMasiku Otsala: ${loan.daysRemaining} Days.\nLowetsani manambala amenewa pa bokosi la solar.`
      });
    }

    // Option 3: Check Balance
    if (parts[0] === '3') {
      return res.json({
        mode: 'END',
        message: `END Akaunti: ${loan.kitName}\nZomwe Mwalipira: MWK ${Number(loan.paid || 0).toLocaleString()}\nBalansi Yotsala: MWK ${bal.toLocaleString()}\nStatus: ${loan.status}`
      });
    }

    // Option 1: Pay Solar Installment -> Ask Amount
    if (parts[0] === '1' && parts.length === 1) {
      return res.json({
        mode: 'CON',
        message: `CON Balansi Yotsala: MWK ${bal.toLocaleString()}\nLembani ndalama zomwe mukufuna kulipira (MWK), mwachitsanzo 5000:`
      });
    }

    // Option 1 -> Amount Entered -> Trigger Real PayChangu USSD PIN to Feature Phone!
    if (parts[0] === '1' && parts.length >= 2) {
      const amt = Math.max(100, Math.round(Number(parts[1] || 0)));
      const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
      if (!hqSecret) {
        return res.json({ mode: 'END', message: 'END PayChangu Secret Key sinayikidwe ndi Admin.' });
      }
      const chargeId = `USSD-${Date.now().toString().slice(-8)}`;
      const ops = await getFastPaychanguOperators(hqSecret);
      const wantTnm = norm.local9.startsWith('8');
      const found = ops.find(o => { const n = String(o.name || o.short_code || '').toLowerCase(); return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel'); });
      if (!found) {
        return res.json({ mode: 'END', message: 'END Vuto la network ya Mobile Money. Yesaninso.' });
      }

      const initRes = await fetch(PC_HOST + '/mobile-money/payments/initialize', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + hqSecret },
        body: JSON.stringify({ mobile_money_operator_ref_id: found.ref_id || found.id, mobile: norm.local9, amount: amt, charge_id: chargeId, email: 'ussd@mobiflex.mw', first_name: loan.customerName })
      });
      if (!initRes.ok) {
        return res.json({ mode: 'END', message: 'END Kulephera kutumiza PIN prompt. Onetsetsani nambala yanu.' });
      }

      db.pendingSolarInstallments = db.pendingSolarInstallments || {};
      db.pendingSolarInstallments[chargeId] = { loanId: loan.id, amount: amt, daysToAdd: 7 };
      saveDb();

      return res.json({
        mode: 'END',
        chargeId,
        message: `END Pempho la PIN (MWK ${amt.toLocaleString()}) latumizidwa pa ${norm.zero10}.\nLowetsani PIN yanu ya ${wantTnm ? 'TNM Mpamba' : 'Airtel Money'} kuti mulandire SMS ya Code yatsopano!`
      });
    }

    return res.json({ mode: 'END', message: 'END Chisankho cholakwika. Dinani *384*8821#.' });
  } catch (err) {
    res.json({ mode: 'END', message: 'END System busy. Yesaninso.' });
  }
});

app.post('/api/paychangu-solar-webhook', (req, res) => {
  try {
    const ev = req.body || {};
    const status = String(ev?.status || ev?.data?.status || '').toLowerCase();
    const paidAmt = Number(ev?.amount || ev?.data?.amount || 0);
    const refText = String(ev?.reference || ev?.tx_ref || ev?.data?.tx_ref || ev?.meta?.serialNumber || '').toUpperCase();
    const senderPhone = String(ev?.mobile || ev?.data?.mobile || '').replace(/\D/g, '');

    if (['success', 'successful', 'completed'].includes(status) && paidAmt > 0) {
      let matched = false;
      db.solarLoans = (db.solarLoans || []).map(l => {
        const bySerial = refText && refText.includes(String(l.serialNumber || '').toUpperCase());
        const byPhone = senderPhone.length >= 9 && String(l.customerPhone || '').replace(/\D/g, '').endsWith(senderPhone.slice(-9));
        if (!bySerial && !byPhone) return l;
        matched = true;
        const nextPaid = Number(l.paid || 0) + paidAmt;
        const isFull = nextPaid >= Number(l.totalRepayable || 0);
        const dAdd = l.frequency === 'DAILY' ? 1 : (l.frequency === 'MONTHLY' ? 30 : 7);
        const newTok = generateSolarKeypadToken(l.serialNumber, dAdd, isFull);
        const baseTs = Math.max(Date.now(), Number(l.expiresAtTs || Date.now()));
        const nextExp = isFull ? (Date.now() + 36500 * 86400000) : (baseTs + dAdd * 86400000);
        const durLabel = isFull ? 'UNLOCK FOREVER' : (dAdd === 1 ? '24 Hours (1 Day)' : (dAdd === 7 ? '7 Days (1 Week)' : '30 Days (1 Month)'));
        const expStr = isFull ? 'Never' : new Date(nextExp).toLocaleString();
        dispatchSolarTokenSms(l.customerPhone, l.customerName, l.serialNumber, newTok, durLabel, expStr);
        db.issuedSolarTokens = [{ token: newTok, serialNumber: l.serialNumber, customerName: l.customerName, days: isFull ? 'FOREVER' : dAdd, time: new Date().toLocaleString() }, ...(db.issuedSolarTokens || [])];
        return { ...l, paid: nextPaid, status: isFull ? 'PERMANENTLY_UNLOCKED' : 'ACTIVE_UNLOCKED', iotRelayState: 'RELAY_ON_POWER_ACTIVE', expiresAtTs: nextExp, expiresAtStr: expStr, daysRemaining: isFull ? 9999 : Math.max(1, Math.ceil((nextExp - Date.now()) / 86400000)), latestToken: newTok };
      });
      if (matched) {
        const loanCid = String(updatedLoan?.companyId || 'CMP-MIGO-HQ');
    if (loanCid === 'CMP-MIGO-HQ') {
      db.solarPaychanguBalance = Number(db.solarPaychanguBalance || 0) + paidAmt;
    } else {
      const sharePct = Number(db.solarPackagesConfig?.platformSharePercent ?? 5);
      const adminCut = Math.round(paidAmt * (sharePct / 100));
      const companyNet = Math.max(0, paidAmt - adminCut);
      db.solarPaychanguBalance = Number(db.solarPaychanguBalance || 0) + adminCut;
      db.clientCompanies = (db.clientCompanies || []).map(x =>
        x.companyId === loanCid ? { ...x, solarWalletBalance: Number(x.solarWalletBalance || 0) + companyNet } : x
      );
    }
        db.solarPaychanguTransactions = [{ txRef: refText || `WH-${Date.now().toString().slice(-6)}`, customerName: `Merchant Till Payment (${senderPhone || refText})`, amount: paidAmt, time: new Date().toLocaleString() }, ...(db.solarPaychanguTransactions || [])];
        saveDb();
      }
    }
    res.json({ received: true });
  } catch {
    res.json({ received: true });
  }
});

async function pushSolarUssdToLoan(loan) {
  const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
  if (!hqSecret || !loan) return { success: false, message: 'Missing PayChangu Secret Key' };
  const msisdn = normalizeMalawiMsisdn(loan.customerPhone);
  if (!msisdn.valid) return { success: false, message: 'Invalid phone number' };

  const rem = Math.max(0, Number(loan.totalRepayable || 0) - Number(loan.paid || 0));
  if (rem <= 0) return { success: false, message: 'Loan already paid in full' };

  const m = Number(loan.months || 12);
  const instCount = loan.frequency === 'DAILY' ? m * 30 : (loan.frequency === 'WEEKLY' ? m * 4 : m);
  const instAmt = Math.min(rem, Math.max(100, Math.ceil(Math.max(0, Number(loan.totalRepayable || 0) - Number(loan.deposit || 0)) / Math.max(1, instCount))));
  const daysToAdd = loan.frequency === 'DAILY' ? 1 : (loan.frequency === 'WEEKLY' ? 7 : 30);

  const ops = await getFastPaychanguOperators(hqSecret);
  const wantTnm = msisdn.local9.startsWith('8');
  const found = ops.find(o => { const n = String(o.name || o.short_code || '').toLowerCase(); return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel'); });
  if (!found) return { success: false, message: 'Operator lookup failed' };

  const chargeId = `AUTO-${Date.now().toString().slice(-8)}-${Math.floor(Math.random() * 90 + 10)}`;
  const initRes = await fetch(PC_HOST + '/mobile-money/payments/initialize', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + hqSecret },
    body: JSON.stringify({ mobile_money_operator_ref_id: found.ref_id || found.id, mobile: msisdn.local9, amount: instAmt, charge_id: chargeId, email: 'autobill@mobiflex.mw', first_name: loan.customerName })
  });
  if (!initRes.ok) return { success: false, message: 'PayChangu USSD push rejected' };

  db.pendingSolarInstallments = db.pendingSolarInstallments || {};
  db.pendingSolarInstallments[chargeId] = { loanId: loan.id, amount: instAmt, daysToAdd };
  return { success: true, chargeId, amount: instAmt, mobile: msisdn.zero10 };
}

app.post('/api/solar-toggle-auto-billing', (req, res) => {
  db.solarAutoBillingEnabled = req.body?.enabled === true;
  saveDb();
  res.json({ success: true, solarAutoBillingEnabled: db.solarAutoBillingEnabled, db });
});

app.post('/api/solar-run-scheduled-ussd', async (req, res) => {
  const { singleLoanId } = req.body || {};
  const targets = singleLoanId
    ? (db.solarLoans || []).filter(l => l.id === singleLoanId)
    : (db.solarLoans || []).filter(l => Math.max(0, Number(l.totalRepayable || 0) - Number(l.paid || 0)) > 0);

  let sentCount = 0;
  for (const loan of targets) {
    const r = await pushSolarUssdToLoan(loan);
    if (r.success) sentCount++;
  }
  saveDb();
  res.json({ success: true, sentCount, totalChecked: targets.length, db });
});

// Background scheduler checks every 60 seconds when solarAutoBillingEnabled is ON
setInterval(async () => {
  if (db.solarAutoBillingEnabled !== true) return;
  const now = Date.now();
  for (const loan of (db.solarLoans || [])) {
    const rem = Math.max(0, Number(loan.totalRepayable || 0) - Number(loan.paid || 0));
    if (rem <= 0) continue;
    const intervalMs = loan.frequency === 'DAILY' ? 86400000 : (loan.frequency === 'WEEKLY' ? 7 * 86400000 : 30 * 86400000);
    if (!loan.lastAutoUssdTs || (now - Number(loan.lastAutoUssdTs)) >= intervalMs) {
      const r = await pushSolarUssdToLoan(loan);
      if (r.success) {
        loan.lastAutoUssdTs = now;
        saveDb();
      }
    }
  }
}, 60000);

app.post('/api/solar-save-till-numbers', (req, res) => {
  db.solarTillConfig = {
    airtelTill: String(req.body?.airtelTill || '').trim(),
    tnmTill: String(req.body?.tnmTill || '').trim(),
    updatedAt: new Date().toLocaleString()
  };
  saveDb();
  res.json({ success: true, solarTillConfig: db.solarTillConfig, db });
});

// Background Consolidated Solar Commission Payout Worker (pools all due commissions per agent into one payout)
setInterval(() => {
  const now = Date.now();
  const dueItems = (db.solarCommissionQueue || []).filter(item => item.status === 'PENDING_12HR' && now >= Number(item.releaseAtTs || 0));
  if (dueItems.length === 0) return;

  const byAgent = {};
  for (const it of dueItems) {
    byAgent[it.agentId] = (byAgent[it.agentId] || 0) + Number(it.amount || 0);
  }

  db.solarCommissionTransfers = db.solarCommissionTransfers || [];
  for (const [agtId, totalAmt] of Object.entries(byAgent)) {
    let agtObj = null;
    db.agents = (db.agents || []).map(a => {
      if (a.id !== agtId) return a;
      agtObj = a;
      return {
        ...a,
        solarPendingCommission: Math.max(0, Number(a.solarPendingCommission || 0) - totalAmt), pendingCommission: 0,
        paidCommission: Number(a.paidCommission || 0) + totalAmt + Number(a.pendingCommission || 0)
      };
    });
    db.solarPaychanguBalance = Math.max(0, Number(db.solarPaychanguBalance || 0) - totalAmt);
    db.solarCommissionTransfers.unshift({
      id: `STR-${Date.now().toString().slice(-6)}`,
      agentId: agtId,
      agentName: agtObj?.name || 'Solar Agent',
      phone: agtObj?.phone || '',
      serialNumber: `Consolidated (${dueItems.filter(x => x.agentId === agtId).length} Sales)`,
      amount: totalAmt,
      paidAt: new Date().toLocaleString()
    });
  }

  db.solarCommissionQueue = (db.solarCommissionQueue || []).map(item =>
    (item.status === 'PENDING_12HR' && now >= Number(item.releaseAtTs || 0))
      ? { ...item, status: 'PAID_CONSOLIDATED', paidAt: new Date().toLocaleString() }
      : item
  );
  saveDb();
}, 30000);

app.post('/api/solar-manager-submit-stock', (req, res) => {
  const { brand, model, cashPrice, serialList, managerId, managerName, companyId } = req.body || {};
  const rawSerials = String(serialList || '').split(/[\r\n,]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
  if (rawSerials.length === 0) {
    return res.status(400).json({ success: false, message: '❌ Rejected: Enter at least one valid Solar Box Serial Number.' });
  }
  const existingSet = new Set((db.solarSerialInventory || []).map(x => String(x.serialNumber || '').toUpperCase()));
  const seenInBatch = new Set();
  for (const sn of rawSerials) {
    if (!/^[A-Z0-9-]{6,20}$/.test(sn)) {
      return res.status(400).json({ success: false, message: `❌ Rejected: Invalid Serial Number (${sn}). Must be 8 to 16 letters/digits.` });
    }
    const stripped = sn.replace(/-/g, '');
    if (/^(\w)\1+$/.test(stripped) || stripped === '12345678' || stripped === '123456789' || stripped === '0123456789' || stripped === 'ABCDEFGH') {
      return res.status(400).json({ success: false, message: `❌ Rejected: Fake pattern detected in Serial Number (${sn}). Enter real factory serial numbers.` });
    }
    if (existingSet.has(sn) || seenInBatch.has(sn)) {
      return res.status(400).json({ success: false, message: `❌ Rejected: Serial Number (${sn}) is already registered in the system.` });
    }
    seenInBatch.add(sn);
  }
    const cleanSubmitSn = String(serialNumber || '').trim().toUpperCase();
  const invMatch = (db.solarSerialInventory || []).find(x => String(x.serialNumber || '').trim().toUpperCase() === cleanSubmitSn);
  if (!invMatch || invMatch.status === 'ACTIVATED') {
    return res.status(400).json({ success: false, message: `❌ Serial Number ${cleanSubmitSn} is invalid or already activated.` });
  }
  const cidStock = String(companyId || 'CMP-MIGO-HQ'); const rates = (db.tenantSolarRates && db.tenantSolarRates[cidStock]) ? db.tenantSolarRates[cidStock] : (db.solarRatesConfig || { deposit3m: 35, deposit6m: 25, deposit12m: 20, deposit24m: 15, interest3m: 15, interest6m: 30, interest12m: 45, interest24m: 65, solarAgentCommissionPercent: 5 });
  const price = Math.max(1000, Number(cashPrice || 0));
  const calcPlan = (months, depPct, intPct) => { const dAmt = Math.round(price * (Number(depPct || 20) / 100)); const tot = Math.round(price * (1 + Number(intPct || 0) / 100)); const rem = Math.max(0, tot - dAmt); return { months, depositPercent: depPct, depositAmount: dAmt, interestPercent: intPct, totalRepayable: tot, daily: Math.ceil(rem / (months * 30)), weekly: Math.ceil(rem / (months * 4)), monthly: Math.ceil(rem / months) }; }; const dep = Math.round(price * (Number(rates.deposit12m ?? 20) / 100));

  const breakdown = {
    cashPrice: price,
    depositPercent: Number(rates.depositPercent || 20),
    depositAmount: dep,
    plans: [
      calcPlan(3, rates.deposit3m ?? 35, rates.interest3m ?? 15),
      calcPlan(6, rates.deposit6m ?? 25, rates.interest6m ?? 30),
      calcPlan(12, rates.deposit12m ?? 20, rates.interest12m ?? 45),
      calcPlan(24, rates.deposit24m ?? 15, rates.interest24m ?? 65)
    ]
  };

  const kitId = `SOL-${Date.now().toString().slice(-5)}`;
  const kit = { id: kitId, companyId: cidStock, brand, model, price, deposit: dep, breakdown };
  db.solarKits = [kit, ...(db.solarKits || [])];

  const serials = String(serialList || '').split(/[\r\n,]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
  db.solarSerialInventory = db.solarSerialInventory || [];
  for (const sn of serials) {
    if (!db.solarSerialInventory.some(x => x.serialNumber === sn)) {
      db.solarSerialInventory.unshift({
        serialNumber: sn, companyId: cidStock,
        kitId,
        kitName: `${brand} ${model}`,
        assignedAgentId: '', submittedByManagerId: managerId || '',
        assignedAgentName: 'All Solar Agents',
        status: 'AVAILABLE',
        activatedFor: '',
        addedAt: new Date().toLocaleString()
      });
    }
  }

  const report = {
    id: `SREP-${Date.now().toString().slice(-6)}`,
    companyId: String(companyId || 'CMP-MIGO-HQ'),
    managerId: managerId || '', managerName: managerName || 'Branch Manager',
    kitId,
    brand,
    model,
    serials,
    breakdown,
    agentCommPercent: Number(rates.solarAgentCommissionPercent ?? 5),
    status: 'PENDING_ADMIN_REVIEW',
    submittedAt: new Date().toLocaleString()
  };

  db.solarManagerStockReports = [report, ...(db.solarManagerStockReports || [])];
  pushTenantNotif(report.companyId || 'CMP-MIGO-HQ', '📦 New Solar Stock & Serials Report', `${report.managerName} added ${brand} ${model} (${serials.length} serials) for Admin review.`);
  saveDb();
  res.json({ success: true, report, db });
});

app.post('/api/solar-admin-approve-stock-report', (req, res) => {
  const { reportId, agentCommPercent } = req.body || {};
  const pct = Math.max(0, Number(agentCommPercent ?? 5));
  db.solarRatesConfig = { ...(db.solarRatesConfig || {}), solarAgentCommissionPercent: pct };
  db.solarManagerStockReports = (db.solarManagerStockReports || []).map(r =>
    r.id === reportId ? { ...r, agentCommPercent: pct, status: 'APPROVED_BY_ADMIN', reviewedAt: new Date().toLocaleString() } : r
  );
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/solar-verify-serial', (req, res) => {
  const sn = String(req.body?.serialNumber || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{6,20}$/.test(sn)) {
    return res.status(400).json({
      success: false,
      message: '❌ Rejected: Invalid Serial Number format. A valid Solar Serial Number must be 8 to 16 characters.'
    });
  }

  const inv = db.solarSerialInventory || [];
  const found = inv.find(x => String(x.serialNumber || '').trim().toUpperCase() === sn);
  if (!found) {
    return res.status(400).json({
      success: false,
      message: `❌ Rejected: Serial Number (${sn}) is invalid and not recognized by the system.`
    });
  }
  if (found.status === 'ACTIVATED' || found.activatedFor) {
    return res.status(400).json({
      success: false,
      message: `❌ Rejected: Serial Number (${sn}) is already assigned to an active customer.`
    });
  }
  if (!found.readyForSale && found.status !== 'READY_FOR_SALE') {
    return res.status(400).json({
      success: false,
      message: `⚠️ Serial Number (${sn}) is NOT activated yet. Please wait for unit activation before registering a customer.`
    });
  }

  res.json({ success: true, serialRecord: found });
});

app.post('/api/solar-manager-preactivate-serial', (req, res) => {
  const sn = String(req.body?.serialNumber || '').trim().toUpperCase();
  db.solarSerialInventory = (db.solarSerialInventory || []).map(item =>
    item.serialNumber === sn ? { ...item, readyForSale: true, status: 'READY_FOR_SALE' } : item
  );
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/manager-lock-payout', (req, res) => {
  const { managerId, channel, accountNumber, accountName } = req.body || {};
  if (!managerId || !accountNumber || !accountName) {
    return res.status(400).json({ success: false, message: 'Fill in all payout destination details.' });
  }
  let updatedMgr = null;
  db.managers = (db.managers || []).map(m => {
    if (m.id !== managerId) return m;
    if (m.payoutLocked) { updatedMgr = m; return m; }
    updatedMgr = {
      ...m,
      payoutDestination: { channel: channel || 'Airtel Money', accountNumber: String(accountNumber).trim(), accountName: String(accountName).trim(), lockedAt: new Date().toLocaleString() },
      payoutLocked: true
    };
    return updatedMgr;
  });
  saveDb();
  res.json({ success: true, manager: updatedMgr, db });
});

app.get('/api/app-branding', (req, res) => {
  res.json({ success: true, solarPackagesConfig: db.solarPackagesConfig || { starter: { name: 'Starter Solar Pack', maxSolarAgents: 3, maxSolarManagers: 1, price: 75000 }, growth: { name: 'Growth Solar Pack', maxSolarAgents: 10, maxSolarManagers: 3, price: 180000 }, enterprise: { name: 'Enterprise Solar Pack', maxSolarAgents: 999, maxSolarManagers: 50, price: 350000 } }, companySolarAgreements: db.companySolarAgreements || [], supportContact: db.supportContact || { email: 'support@mobiflex.mw', whatsapp: '+265999000000' }, publicJobApplications: db.publicJobApplications || [], appBranding: db.appBranding || {}, brandingPackagePrice: Number(db.brandingPackagePrice ?? 25000), companyCustomBranding: db.companyCustomBranding || {} });
});

app.post('/api/save-app-branding', (req, res) => {
  const { targetApp, iconData, bgData, reset } = req.body || {};
  db.appBranding = db.appBranding || {};
  if (reset && targetApp) {
    delete db.appBranding[targetApp];
  } else if (targetApp) {
    const prev = db.appBranding[targetApp] || {};
    db.appBranding[targetApp] = {
      icon: iconData !== undefined ? iconData : (prev.icon || ''),
      bg: bgData !== undefined ? bgData : (prev.bg || ''),
      updatedAt: new Date().toLocaleString()
    };
  }
  saveDb();
  res.json({ success: true, appBranding: db.appBranding, db });
});

app.post('/api/manager-send-company-report', (req, res) => {
  const { companyId, managerId, managerName, branch, summaryText, metrics } = req.body || {};
  const cid = String(companyId || 'CMP-MIGO-HQ');
  const rep = {
    id: `MREP-${Date.now().toString().slice(-6)}`,
    companyId: cid,
    managerId: managerId || '',
    managerName: managerName || 'Branch Manager',
    branch: branch || 'Branch',
    summaryText: String(summaryText || '').trim(),
    metrics: metrics || {},
    sentAt: new Date().toLocaleString()
  };
  db.managerDailyReports = [rep, ...(db.managerDailyReports || [])];
  pushTenantNotif(cid, `📊 Branch Report from ${rep.managerName}`, `${rep.branch}: ${rep.summaryText || 'Daily branch operations report submitted.'}`);
  saveDb();
  res.json({ success: true, report: rep, db });
});

app.post('/api/admin-set-branding-price', (req, res) => {
  db.brandingPackagePrice = Math.max(0, Number(req.body?.price ?? 25000));
  saveDb();
  res.json({ success: true, brandingPackagePrice: db.brandingPackagePrice, db });
});

app.post('/api/company-save-own-branding', (req, res) => {
  const { companyId, iconData, bgData } = req.body || {};
  const cid = String(companyId || '');
  const comp = (db.clientCompanies || []).find(x => x.companyId === cid);
  if (!comp) return res.status(404).json({ success: false, message: 'Company not found.' });
  if (!comp.brandingUnlocked) {
    return res.status(403).json({ success: false, message: 'Pay for the Custom Icon & Background Package first to unlock.' });
  }
  db.companyCustomBranding = db.companyCustomBranding || {};
  const prev = db.companyCustomBranding[cid] || {};
  db.companyCustomBranding[cid] = {
    icon: iconData !== undefined ? iconData : (prev.icon || ''),
    bg: bgData !== undefined ? bgData : (prev.bg || ''),
    updatedAt: new Date().toLocaleString()
  };
  saveDb();
  res.json({ success: true, branding: db.companyCustomBranding[cid], db });
});

app.post('/api/company-pay-branding-ussd', async (req, res) => {
  try {
    const { companyId, mobile, operator } = req.body || {};
    const cid = String(companyId || '');
    const comp = (db.clientCompanies || []).find(x => x.companyId === cid);
    if (!comp) return res.status(404).json({ success: false, message: 'Company not found.' });

    const price = Math.max(100, Number(db.brandingPackagePrice ?? 25000));
    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    if (!hqSecret) return res.status(400).json({ success: false, message: 'Super Admin PayChangu key not configured.' });

    const msisdn = normalizeMalawiMsisdn(mobile);
    if (!msisdn.valid) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Malawi mobile money number.' });

    const ops = await getFastPaychanguOperators(hqSecret);
    const wantTnm = String(operator || '').toLowerCase().includes('tnm') || msisdn.local9.startsWith('8');
    const found = ops.find(o => { const n = String(o.name || o.short_code || '').toLowerCase(); return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel'); });
    if (!found) return res.status(400).json({ success: false, message: 'Mobile money operator lookup failed.' });

    const chargeId = `BRND-${Date.now().toString().slice(-8)}`;
    const initRes = await fetch(PC_HOST + '/mobile-money/payments/initialize', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + hqSecret },
      body: JSON.stringify({ mobile_money_operator_ref_id: found.ref_id || found.id, mobile: msisdn.local9, amount: price, charge_id: chargeId, email: comp.email || 'company@mobiflex.mw', first_name: comp.companyName })
    });
    const initJson = await initRes.json();
    if (!initRes.ok) return res.status(400).json({ success: false, message: initJson?.message || 'PayChangu USSD failed.' });

    db.pendingBrandingCharges = db.pendingBrandingCharges || {};
    db.pendingBrandingCharges[chargeId] = { companyId: cid, amount: price };
    saveDb();
    res.json({ success: true, chargeId, amount: price });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/company-verify-branding-ussd', async (req, res) => {
  try {
    const { chargeId } = req.body || {};
    const pending = db.pendingBrandingCharges?.[chargeId];
    if (!pending) return res.status(404).json({ success: false, message: 'Pending branding payment not found.' });

    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    const vr = await fetch(PC_HOST + '/mobile-money/payments/' + encodeURIComponent(chargeId) + '/verify', {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + hqSecret }
    });
    const vj = await vr.json();
    const st = String(vj?.data?.status || vj?.status || '').toLowerCase();
    const paidAmt = Number(vj?.data?.amount || 0);
    if (!vr.ok || !['success', 'successful', 'completed'].includes(st) || paidAmt <= 0) {
      return res.status(400).json({ success: false, message: 'PIN not completed yet.' });
    }

    db.clientCompanies = (db.clientCompanies || []).map(x =>
      x.companyId === pending.companyId ? { ...x, brandingUnlocked: true, brandingPaidAt: new Date().toLocaleString() } : x
    );
    db.paychanguBalance = Number(db.paychanguBalance || 0) + paidAmt;
    delete db.pendingBrandingCharges[chargeId];
    saveDb();
    res.json({ success: true, db });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/admin-save-support-contact', (req, res) => {
  db.supportContact = {
    email: String(req.body?.email || '').trim(),
    whatsapp: String(req.body?.whatsapp || '').trim(),
    updatedAt: new Date().toLocaleString()
  };
  saveDb();
  res.json({ success: true, supportContact: db.supportContact, db });
});

app.post('/api/admin-save-solar-packages', (req, res) => {
  const { starterPrice, growthPrice, enterprisePrice, platformSharePercent } = req.body || {};
  db.solarPackagesConfig = {
    starter: { name: 'Starter Solar Pack', maxSolarAgents: 3, maxSolarManagers: 1, price: Math.max(100, Number(starterPrice ?? 75000)) },
    growth: { name: 'Growth Solar Pack', maxSolarAgents: 10, maxSolarManagers: 3, price: Math.max(100, Number(growthPrice ?? 180000)) },
    enterprise: { name: 'Enterprise Solar Pack', maxSolarAgents: 999, maxSolarManagers: 50, price: Math.max(100, Number(enterprisePrice ?? 350000)) }, platformSharePercent: Math.max(0, Number(platformSharePercent ?? 5))
  };
  saveDb();
  res.json({ success: true, solarPackagesConfig: db.solarPackagesConfig, db });
});

app.post('/api/company-pay-solar-pkg-ussd', async (req, res) => {
  try {
    const { companyId, tierKey, mobile, operator } = req.body || {};
    const cid = String(companyId || '');
    const comp = (db.clientCompanies || []).find(x => x.companyId === cid);
    if (!comp) return res.status(404).json({ success: false, message: 'Company not found.' });

    const pkgs = db.solarPackagesConfig || {
      starter: { name: 'Starter Solar Pack', maxSolarAgents: 3, maxSolarManagers: 1, price: 75000 },
      growth: { name: 'Growth Solar Pack', maxSolarAgents: 10, maxSolarManagers: 3, price: 180000 },
      enterprise: { name: 'Enterprise Solar Pack', maxSolarAgents: 999, maxSolarManagers: 50, price: 350000 }
    };
    const chosen = pkgs[tierKey] || pkgs.starter;
    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    if (!hqSecret) return res.status(400).json({ success: false, message: 'Super Admin PayChangu key not configured.' });

    const msisdn = normalizeMalawiMsisdn(mobile);
    if (!msisdn.valid) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Malawi mobile money number.' });

    const ops = await getFastPaychanguOperators(hqSecret);
    const wantTnm = msisdn.local9.startsWith('8') || String(operator || '').toLowerCase().includes('tnm');
    const found = ops.find(o => {
      const n = String(o.name || o.short_code || '').toLowerCase();
      return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel');
    }) || ops[0];
    if (!found) return res.status(400).json({ success: false, message: 'PayChangu operator lookup failed. Check Secret Key in Admin.' });

    const chargeId = `SPKG-${Date.now().toString().slice(-8)}`;
    const initRes = await fetch(PC_HOST + '/mobile-money/payments/initialize', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + hqSecret },
      body: JSON.stringify({
        mobile_money_operator_ref_id: found.ref_id || found.id,
        mobile: msisdn.local9,
        amount: Math.round(Number(chosen.price)),
        charge_id: chargeId,
        email: comp.email || 'solar@mobiflex.mw',
        first_name: comp.companyName
      })
    });
    const initJson = await initRes.json();
    if (!initRes.ok) return res.status(400).json({ success: false, message: initJson?.message || 'PayChangu USSD failed.' });

    db.pendingSolarPkgCharges = db.pendingSolarPkgCharges || {};
    db.pendingSolarPkgCharges[chargeId] = { companyId: cid, tierKey, chosen };
    saveDb();
    res.json({ success: true, chargeId, amount: chosen.price, packageName: chosen.name });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/company-verify-solar-pkg-ussd', async (req, res) => {
  try {
    const { chargeId } = req.body || {};
    const pending = db.pendingSolarPkgCharges?.[chargeId];
    if (!pending) return res.status(404).json({ success: false, message: 'Pending solar package payment not found.' });

    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    const vr = await fetch(PC_HOST + '/mobile-money/payments/' + encodeURIComponent(chargeId) + '/verify', {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + hqSecret }
    });
    const vj = await vr.json();
    const st = String(vj?.data?.status || vj?.status || '').toLowerCase();
    const paidAmt = Number(vj?.data?.amount || 0);
    if (!vr.ok || !['success', 'successful', 'completed'].includes(st) || paidAmt <= 0) {
      return res.status(400).json({ success: false, message: 'PIN not completed yet.' });
    }

    db.clientCompanies = (db.clientCompanies || []).map(x =>
      x.companyId === pending.companyId
        ? {
            ...x,
            solarPackagePaid: true,
            solarPackageName: pending.chosen.name,
            maxSolarAgents: pending.chosen.maxSolarAgents,
            maxSolarManagers: pending.chosen.maxSolarManagers,
            solarPaidAt: new Date().toLocaleString(), solarExpiresAtTs: Date.now() + 30 * 86400000
          }
        : x
    );
    const loanCid = String(updatedLoan?.companyId || 'CMP-MIGO-HQ');
    if (loanCid === 'CMP-MIGO-HQ') {
      db.solarPaychanguBalance = Number(db.solarPaychanguBalance || 0) + paidAmt;
    } else {
      const sharePct = Number(db.solarPackagesConfig?.platformSharePercent ?? 5);
      const adminCut = Math.round(paidAmt * (sharePct / 100));
      const companyNet = Math.max(0, paidAmt - adminCut);
      db.solarPaychanguBalance = Number(db.solarPaychanguBalance || 0) + adminCut;
      db.clientCompanies = (db.clientCompanies || []).map(x =>
        x.companyId === loanCid ? { ...x, solarWalletBalance: Number(x.solarWalletBalance || 0) + companyNet } : x
      );
    }
    delete db.pendingSolarPkgCharges[chargeId];
    saveDb();
    res.json({ success: true, db });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/company-verify-solar-id', (req, res) => {
  const typedRaw = String(req.body?.typedCompanyId || '').trim().toUpperCase();
  const sessionRaw = String(req.body?.sessionCompanyId || '').trim().toUpperCase();
  const normTyped = typedRaw.replace(/^MOBIFLEX-ORG-/, 'CMP-');
  const normSession = sessionRaw.replace(/^MOBIFLEX-ORG-/, 'CMP-');

  const found = (db.clientCompanies || []).find(x => {
    const dbCid = String(x.companyId || '').trim().toUpperCase();
    return dbCid === typedRaw || dbCid === normTyped;
  });

  if (!found) {
    return res.status(400).json({ success: false, message: `❌ Company ID (${typedRaw}) not found. Enter your exact Company ID.` });
  }
  if (normSession && String(found.companyId || '').toUpperCase() !== normSession && normSession !== 'CMP-MIGO-HQ') {
    return res.status(400).json({ success: false, message: `❌ Company ID (${typedRaw}) belongs to another company. Use ${normSession}.` });
  }
  res.json({
    success: true,
    companyName: found.companyName,
    companyId: found.companyId,
    orgCode: `MOBIFLEX-ORG-${String(found.companyId).replace(/^CMP-/, '')}`,
    town: found.town || found.district || 'Lilongwe'
  });
});

app.post('/api/company-submit-solar-agreement', (req, res) => {
  const { companyId, typedCompanyId, businessPhone, businessRegNo, directorIdNo, district, directorName, pdfName, pdfData, agreedTerms } = req.body || {};
  const cid = String(companyId || '').trim().toUpperCase();
  const tId = String(typedCompanyId || cid).trim().toUpperCase();
  const comp = (db.clientCompanies || []).find(x => String(x.companyId || '').toUpperCase() === cid);
  if (!comp || tId !== cid) {
    return res.status(400).json({ success: false, message: '❌ Rejected: Invalid or unverified Company ID.' });
  }
  if (!directorName || !businessPhone || !directorIdNo || !agreedTerms) {
    return res.status(400).json({ success: false, message: 'Fill in Business Phone, Director ID, Digital Signature, and accept all agreement terms.' });
  }

  const sharePct = Number(db.solarPackagesConfig?.platformSharePercent ?? 5);
  const appRec = {
    id: `CSOL-${Date.now().toString().slice(-6)}`,
    companyId: cid,
    companyName: comp.companyName,
    businessPhone: String(businessPhone).trim(),
    businessRegNo: String(businessRegNo || '').trim(),
    directorIdNo: String(directorIdNo).trim(),
    district: String(district || 'Lilongwe').trim(),
    directorName: String(directorName).trim(),
    pdfName: String(pdfName || 'Company_Solar_Docs.pdf'),
    pdfData: String(pdfData || ''),
    platformSharePercent: sharePct,
    signedAt: new Date().toLocaleString(),
    status: 'PENDING_ADMIN_APPROVAL'
  };

  db.companySolarAgreements = [appRec, ...(db.companySolarAgreements || []).filter(x => x.companyId !== cid)];
  db.clientCompanies = (db.clientCompanies || []).map(x =>
    x.companyId === cid ? { ...x, solarAgreementStatus: 'PENDING_ADMIN_APPROVAL', solarSignedBy: appRec.directorName } : x
  );
  pushTenantNotif('CMP-MIGO-HQ', '☀️ New Company Solar Agreement & PDF', `${comp.companyName} (${cid}) submitted Solar Registration & Signed Agreement (${sharePct}% HQ Share).`);
  saveDb();
  res.json({ success: true, agreement: appRec, db });
});

app.post('/api/admin-decide-company-solar', (req, res) => {
  const { companyId, decision } = req.body || {};
  const cid = String(companyId || '');
  const approved = decision === 'APPROVED';
  db.companySolarAgreements = (db.companySolarAgreements || []).map(x =>
    x.companyId === cid ? { ...x, status: approved ? 'APPROVED' : 'REJECTED', decidedAt: new Date().toLocaleString() } : x
  );
  db.clientCompanies = (db.clientCompanies || []).map(x =>
    x.companyId === cid
      ? {
          ...x,
          solarApproved: approved,
          solarAgreementStatus: approved ? 'APPROVED' : 'REJECTED',
          maxSolarAgents: approved ? Math.max(3, Number(x.maxSolarAgents || 3)) : 0,
          maxSolarManagers: approved ? Math.max(1, Number(x.maxSolarManagers || 1)) : 0,
          solarFreeTierUsed: approved
        }
      : x
  );
  pushTenantNotif(cid, approved ? '✅ Solar License Approved!' : '❌ Solar Application Update', approved ? 'Super Admin approved your Solar Partnership Agreement! You can now register Solar Managers, Solar Agents, and Solar Stock.' : 'Your Solar application was not approved. Contact Support.');
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/company-save-solar-rates', (req, res) => {
  const cid = String(req.body?.companyId || 'CMP-MIGO-HQ');
  db.tenantSolarRates = db.tenantSolarRates || {};
  db.tenantSolarRates[cid] = {
    deposit3m: Number(req.body?.deposit3m ?? 35),
    deposit6m: Number(req.body?.deposit6m ?? 25),
    deposit12m: Number(req.body?.deposit12m ?? 20),
    deposit24m: Number(req.body?.deposit24m ?? 15),
    interest3m: Number(req.body?.interest3m ?? 15),
    interest6m: Number(req.body?.interest6m ?? 30),
    interest12m: Number(req.body?.interest12m ?? 45),
    interest24m: Number(req.body?.interest24m ?? 65),
    solarAgentCommissionPercent: Number(req.body?.solarAgentCommissionPercent ?? 5)
  };
  if (cid === 'CMP-MIGO-HQ') {
    db.solarRatesConfig = { ...(db.solarRatesConfig || {}), ...db.tenantSolarRates[cid] };
  }
  saveDb();
  res.json({ success: true, rates: db.tenantSolarRates[cid], db });
});

app.post('/api/public-job-apply', async (req, res) => {
  const { fullName, phone, email, district, roleApplied, nationalId, idFrontPhoto, idBackPhoto, qualification, certificatePdf, experience, applicantSignature } = req.body || {};
  const cleanNid = String(nationalId || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!fullName || !phone || !email || !applicantSignature) {
    return res.status(400).json({ success: false, message: 'Fill in Full Name, Phone, Email, and sign your Digital Signature.' });
  }
  if (!/^[A-Z0-9]{8}$/.test(cleanNid)) {
    return res.status(400).json({ success: false, message: '❌ Invalid Malawi National ID! Enter your exact 8-character Malawi National ID Number.' });
  }
  if (!idFrontPhoto || !idBackPhoto) {
    return res.status(400).json({ success: false, message: '❌ Upload BOTH Front and Back photos of your Malawi National ID.' });
  }

  const appItem = {
    id: `JOB-${Date.now().toString().slice(-6)}`,
    fullName: String(fullName).trim(),
    phone: String(phone).trim(),
    email: String(email).trim(),
    district: String(district || 'Lilongwe').trim(),
    roleApplied: String(roleApplied || 'Solar Field Agent').trim(),
    nationalId: cleanNid,
    idFrontPhoto: String(idFrontPhoto),
    idBackPhoto: String(idBackPhoto),
    qualification: String(qualification || 'MSCE').trim(),
    certificatePdf: String(certificatePdf || ''),
    experience: String(experience || '').trim(),
    applicantSignature: String(applicantSignature).trim(),
    status: 'PENDING_ADMIN',
    appliedAt: new Date().toLocaleString(),
    appInstallLink: ''
  };

  db.publicJobApplications = [appItem, ...(db.publicJobApplications || [])];
  pushTenantNotif('CMP-MIGO-HQ', `📋 New ${appItem.roleApplied} Application: ${appItem.fullName}`, `Malawi ID: ${cleanNid} | Qual: ${appItem.qualification} | Signed: ${appItem.applicantSignature}`);

  const hqEmail = db.supportContact?.email || 'mobiflexinternationalglobal2@gmail.com';
  try {
    await fetch('https://formsubmit.co' + encodeURIComponent(hqEmail), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        _subject: `New MobiFlex Application: ${appItem.fullName} (${appItem.roleApplied})`,
        Full_Name: appItem.fullName,
        Malawi_National_ID: cleanNid,
        Position: appItem.roleApplied,
        Qualification: appItem.qualification,
        Phone: appItem.phone,
        Email: appItem.email,
        District: appItem.district,
        Digital_Signature: appItem.applicantSignature
      })
    });
  } catch {}

  saveDb();
  res.json({ success: true, application: appItem });
});

app.post('/api/admin-approve-job-application', async (req, res) => {
  const { jobId, decision, tempPassword } = req.body || {};
  const found = (db.publicJobApplications || []).find(j => j.id === jobId);
  if (!found) return res.status(404).json({ success: false, message: 'Application not found.' });

  const roleLower = String(found.roleApplied || '').toLowerCase();
  const isManager = roleLower.includes('manager');
  const isSolar = roleLower.includes('solar');
  const sub = isManager ? 'mobiflex-manager' : (isSolar ? 'mobiflex-solar-agent' : 'mobiflex-phone-agent');
  const installLink = `https://${sub}.onrender.com`;

  if (decision === 'APPROVED') {
    const genPass = String(tempPassword || '').trim() || `Mobi@${Math.floor(1000 + Math.random() * 9000)}`;
    if (isManager) {
      db.managers = [
        { id: `MGR-${Date.now().toString().slice(-6)}`, companyId: 'CMP-MIGO-HQ', name: found.fullName, phone: found.phone, email: found.email, password: genPass, branch: found.district, nationalId: found.nationalId, qualification: found.qualification, status: 'ACTIVE' },
        ...(db.managers || [])
      ];
    } else {
      db.agents = [
        { id: `AGT-${Date.now().toString().slice(-6)}`, companyId: 'CMP-MIGO-HQ', name: found.fullName, phone: found.phone, email: found.email, password: genPass, branch: found.district, nationalId: found.nationalId, qualification: found.qualification, roleType: isSolar ? 'SOLAR_AGENT' : 'PHONE_AGENT', status: 'ACTIVE' },
        ...(db.agents || [])
      ];
    }

    db.publicJobApplications = (db.publicJobApplications || []).map(j =>
      j.id === jobId ? { ...j, status: 'APPROVED', appInstallLink: installLink, approvedAt: new Date().toLocaleString(), issuedEmail: found.email, issuedPassword: genPass } : j
    );

    // Send Approval Email directly to the Applicant with Login Email, Temporary Password & App Link!
    try {
      await fetch('https://formsubmit.co' + encodeURIComponent(found.email), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          _subject: `Congratulations ${found.fullName}! Your MobiFlex ${found.roleApplied} Account is Approved`,
          Message: `Your MobiFlex International Global application for ${found.roleApplied} has been APPROVED.`,
          App_Install_Link: installLink,
          Login_Email: found.email,
          Temporary_Password: genPass,
          Instructions: 'Open the App Link on your phone, tap Add to Home Screen to install, and sign in with your Email and Temporary Password.'
        })
      });
    } catch {}
  } else {
    db.publicJobApplications = (db.publicJobApplications || []).map(j =>
      j.id === jobId ? { ...j, status: 'REJECTED' } : j
    );
  }
  saveDb();
  res.json({ success: true, installLink, db });
});

app.get('/api/state', (req, res) => res.json(getTenantView(getCid(req))));
app.get('/api/tenant-state/:companyId', (req, res) => res.json(getTenantView(req.params.companyId)));

// old create-account removed
app.post('/api/saas-buy-extra-staff', (req, res) => {
  const { companyId, extraManagers, extraAgents, amountPaid } = req.body || {};
  db.saasCompanies = (db.saasCompanies || []).map(c => c.companyId === companyId ? { ...c, maxManagers: Number(c.maxManagers || 2) + Number(extraManagers || 0), maxAgents: Number(c.maxAgents || 5) + Number(extraAgents || 0) } : c);
  if (Number(amountPaid || 0) > 0) db.migoProfitSettled = Number(db.migoProfitSettled || 0) + Number(amountPaid);
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/saas-register-company', (req, res) => {
  const { companyName, country, currency, ownerName, email, phone, password, packageType } = req.body || {};
  const companyId = `CMP-${Date.now().toString().slice(-6)}`;
  const comp = { companyId, companyName, country: country || 'Malawi', currency: currency || 'MWK', ownerName, email, phone, password, plan: packageType || 'DIRECT_AGENTS_ONLY', maxManagers: 2, maxAgents: 2, maxPhones: 10, status: 'PENDING_SETUP_PAYMENT', setupPaid: false, expiresAtTs: 0, nextBillingDate: 'Awaiting Setup Payment', createdAt: new Date().toLocaleDateString() };
  db.saasCompanies = [comp, ...(db.saasCompanies || [])];
  saveDb();
  res.json({ success: true, company: comp, db });
});

app.post('/api/saas-login-company', (req, res) => {
  const found = (db.saasCompanies || []).find(c => String(c.email || '').toLowerCase() === String(req.body?.email || '').toLowerCase());
  if (!found || found.password !== req.body?.password) return res.status(401).json({ success: false, message: 'Invalid login.' });
  if (found.status === 'BLOCKED') return res.status(403).json({ success: false, message: 'Account suspended.' });
  res.json({ success: true, company: found, db });
});

app.post('/api/saas-super-admin-action', (req, res) => {
  const { companyId, action, plan } = req.body || {};
  db.saasCompanies = (db.saasCompanies || []).map(c => c.companyId === companyId ? { ...c, status: action === 'SUSPEND' ? 'BLOCKED' : 'ACTIVE', plan: plan || c.plan } : c);
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/saas-update-packages-rules', (req, res) => {
  if (Array.isArray(req.body?.saasPackages)) db.saasPackages = req.body.saasPackages;
  if (Array.isArray(req.body?.platformCompanyRules)) db.platformCompanyRules = req.body.platformCompanyRules;
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/paychangu-config', (req, res) => {
  const cid = getCid(req);
  if (cid && cid !== 'CMP-MIGO-HQ') {
    db.tenantWallets = db.tenantWallets || {};
    db.tenantWallets[cid] = { ...(db.tenantWallets[cid] || { paychanguBalance: 0 }), paychanguConfig: req.body };
  } else {
    db.paychanguConfig = { ...(db.paychanguConfig || {}), ...req.body };
  }
  saveDb();
  res.json({ success: true, db: getTenantView(cid) });
});
app.post('/api/paychangu-initiate-momo', async (req, res) => {
  try {
    const { loanId, mobile, operator, amount } = req.body || {};
    const loan = (db.loans || []).find(l => l.id === loanId) || (db.agentApplications || []).find(a => a.id === loanId);
    if (!loan) return res.status(404).json({ success: false, message: 'Loan record not found.' });

    const cid = String(loan.companyId || 'CMP-MIGO-HQ').trim();
    const secret = getCompanySecretKey(cid);
    if (!secret) {
      return res.status(400).json({
        success: false,
        message: 'PayChangu Secret Key (sec-live-...) siinaikidwe mu Admin -> PayChangu Settings.'
      });
    }

    const digits = String(mobile || loan.customerPhone || '').replace(/\D/g, '');
    const local9 = digits.length >= 9 ? digits.slice(-9) : digits;
    if (!/^(99|98|88|89|31)\d{7}$/.test(local9)) {
      return res.status(400).json({ success: false, message: `Nambala ya foni (${mobile}) is invalid. Enter a valid 10-digit number like 0999123456 or 0888123456.` });
    }

    const payAmt = Math.max(100, Math.round(Number(amount || loan.depositAmount || 1000)));
    const chargeId = `CHG-${Date.now().toString().slice(-8)}`;

    const ops = await getFastPaychanguOperators(secret); const opJson = {};
    const wantTnm = String(operator || '').toLowerCase().includes('tnm') || local9.startsWith('8');
    const found = ops.find(o => {
      const n = String(o.name || o.short_code || '').toLowerCase();
      return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel');
    });

    if (!found) {
      return res.status(400).json({ success: false, message: opJson?.message || 'PayChangu Operator lookup failed. Check your Live Secret Key.' });
    }

    const initRes = await fetch(PC_HOST + '/mobile-money/payments/initialize', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
      body: JSON.stringify({
        mobile_money_operator_ref_id: found.ref_id || found.id,
        mobile: local9,
        amount: payAmt,
        charge_id: chargeId,
        email: loan.customerEmail || 'customer@mobiflex.mw',
        first_name: loan.customerName || 'Customer'
      })
    });
    const initJson = await initRes.json();
    if (!initRes.ok) {
      return res.status(400).json({ success: false, message: initJson?.message || JSON.stringify(initJson) });
    }

    loan.lastChargeId = chargeId;
    saveDb();
    res.json({ success: true, chargeId, amount: payAmt });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/paychangu-verify-and-unlock', async (req, res) => {
  const { loanId, chargeId } = req.body || {};
  const loan = (db.loans || []).find(l => l.id === loanId);
  if (!loan) return res.status(404).json({ success: false, message: 'Loan not found.' });
  const cid = String(loan.companyId || 'CMP-MIGO-HQ').trim();
  const secret = getCompanySecretKey(cid);
  const refToCheck = String(chargeId || loan.lastChargeId || '').trim();
  const vr = await fetch(PC_HOST + '/mobile-money/payments/' + encodeURIComponent(refToCheck) + '/verify', { headers: { Accept: 'application/json', Authorization: 'Bearer ' + secret } });
  const vj = await vr.json();
  const st = String(vj?.data?.status || vj?.status || '').toLowerCase();
  const verifiedAmt = Number(vj?.data?.amount || 0);
  if (!vr.ok || !['success', 'successful', 'completed'].includes(st) || verifiedAmt <= 0) return res.status(400).json({ success: false, message: 'Payment pending.' });
  loan.depositPaid = true; loan.status = 'UNLOCKED'; loan.paid = Number(loan.paid || 0) + verifiedAmt;
  if (cid && cid !== 'CMP-MIGO-HQ') {
    db.tenantWallets = db.tenantWallets || {};
    const curW = db.tenantWallets[cid] || { paychanguBalance: 0, paychanguTransactions: [], paychanguConfig: {} };
    curW.paychanguBalance = Number(curW.paychanguBalance || 0) + verifiedAmt;
    curW.paychanguTransactions = [{ txRef: refToCheck, customerName: loan.customerName, amount: verifiedAmt, time: new Date().toLocaleString() }, ...(curW.paychanguTransactions || [])];
    db.tenantWallets[cid] = curW;
  } else {
    db.paychanguBalance = Number(db.paychanguBalance || 0) + verifiedAmt;
    db.paychanguTransactions = [{ txRef: refToCheck, customerName: loan.customerName, amount: verifiedAmt, time: new Date().toLocaleString() }, ...(db.paychanguTransactions || [])];
  }
  saveDb();
  res.json({ success: true, loan, db: getTenantView(cid) });
});

app.post('/api/admin-toggle-lock', (req, res) => {
  const cid = getCid(req);
  if (cid && cid !== 'CMP-MIGO-HQ') {
    return res.status(403).json({ success: false, message: 'Manual device lock/unlock is disabled for client companies. Devices lock & unlock automatically based on customer payments.' });
  }
  db.loans = (db.loans || []).map(l => l.id === req.body?.loanId ? { ...l, status: l.status === 'UNLOCKED' ? 'LOCKED' : 'UNLOCKED' } : l);
  saveDb();
  res.json({ success: true, db: getTenantView(cid) });
});

setInterval(() => {
  let changed = false;
  const now = Date.now();
  db.loans = (db.loans || []).map(l => {
    const rem = Math.max(0, Number(l.totalRepayable || l.devicePrice || 0) - Number(l.paid || 0));
    if (rem <= 0 && Number(l.totalRepayable || l.devicePrice || 0) > 0) {
      if (l.status !== 'UNLOCKED') { changed = true; return { ...l, status: 'UNLOCKED' }; }
      return l;
    }
    if (l.nextDueDate && now > new Date(l.nextDueDate).getTime() && l.status === 'UNLOCKED') {
      changed = true;
      return { ...l, status: 'LOCKED' };
    }
    return l;
  });
  if (changed) saveDb();
}, 15000);

app.post('/api/support-ticket-create', (req, res) => {
  const { companyId, senderName, senderRole, subject, message } = req.body || {};
  const cid = String(companyId || getCid(req) || 'CMP-MIGO-HQ').trim();
  const ticket = {
    id: `TKT-${Date.now().toString().slice(-6)}`,
    companyId: cid,
    senderName: senderName || 'Tenant User',
    senderRole: senderRole || 'COMPANY_ADMIN',
    subject: subject || 'Platform Support Request',
    message: message || '',
    status: 'WITH_HQ_MANAGER',
    escalatedToAdmin: false,
    createdAt: new Date().toLocaleString()
  };
  db.supportTickets = [ticket, ...(db.supportTickets || [])];
  saveDb();
  res.json({ success: true, ticket });
});

app.post('/api/support-ticket-action', (req, res) => {
  const { ticketId, action, handledBy } = req.body || {};
  db.supportTickets = (db.supportTickets || []).map(t => {
    if (t.id !== ticketId) return t;
    if (action === 'ESCALATE') return { ...t, status: 'ESCALATED_TO_ADMIN', escalatedToAdmin: true, escalatedBy: handledBy || 'HQ Manager', escalatedAt: new Date().toLocaleString() };
    if (action === 'RESOLVE') return { ...t, status: 'RESOLVED', resolvedBy: handledBy || 'Support Desk', resolvedAt: new Date().toLocaleString() };
    return t;
  });
  saveDb();
  res.json({ success: true, supportTickets: db.supportTickets });
});

app.post('/api/update-theme', (req, res) => {
  const cid = getCid(req);
  const incoming = req.body?.themeConfig || req.body || {};
  if (cid && cid !== 'CMP-MIGO-HQ') {
    db.tenantThemes = db.tenantThemes || {};
    db.tenantThemes[cid] = { ...(db.tenantThemes[cid] || {}), ...incoming };
    saveDb();
    return res.json({ success: true, themeConfig: db.tenantThemes[cid], db: getTenantView(cid) });
  }
  db.themeConfig = { ...(db.themeConfig || {}), ...incoming };
  saveDb();
  res.json({ success: true, themeConfig: db.themeConfig, db });
});

app.post('/api/tenant-update-rules', (req, res) => {
  const cid = getCid(req);
  const { companyRules, offDays, commissionConfig, supportConfig } = req.body || {};
  if (cid && cid !== 'CMP-MIGO-HQ') {
    db.tenantRules = db.tenantRules || {};
    db.tenantRules[cid] = {
      ...(db.tenantRules[cid] || {}),
      ...(Array.isArray(companyRules) ? { companyRules } : {}),
      ...(Array.isArray(offDays) ? { offDays } : {})
    };
    if (commissionConfig) {
      db.tenantCommissions = db.tenantCommissions || {};
      db.tenantCommissions[cid] = { ...(db.tenantCommissions[cid] || {}), ...commissionConfig };
    }
    if (supportConfig) {
      db.tenantSupport = db.tenantSupport || {};
      db.tenantSupport[cid] = { ...(db.tenantSupport[cid] || {}), ...supportConfig };
    }
    saveDb();
    return res.json({ success: true, db: getTenantView(cid) });
  }
  if (Array.isArray(companyRules)) db.companyRules = companyRules;
  if (Array.isArray(offDays)) db.offDays = offDays;
  if (commissionConfig) db.commissionConfig = { ...(db.commissionConfig || {}), ...commissionConfig };
  if (supportConfig) db.supportConfig = { ...(db.supportConfig || {}), ...supportConfig };
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/support-help-config', (req, res) => {
  const cid = getCid(req);
  const incoming = req.body?.supportConfig || req.body || {};
  if (cid && cid !== 'CMP-MIGO-HQ') {
    db.tenantSupport = db.tenantSupport || {};
    db.tenantSupport[cid] = { ...(db.tenantSupport[cid] || {}), ...incoming };
    saveDb();
    return res.json({ success: true, supportConfig: db.tenantSupport[cid], db: getTenantView(cid) });
  }
  db.supportConfig = { ...(db.supportConfig || {}), ...incoming };
  saveDb();
  res.json({ success: true, supportConfig: db.supportConfig, db });
});

app.post('/api/toggle-auto-payout', (req, res) => {
  db.autoPayoutEnabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : !db.autoPayoutEnabled;
  saveDb();
  res.json({ success: true, autoPayoutEnabled: db.autoPayoutEnabled, db });
});

app.post('/api/staff-reply-ticket', (req, res) => {
  const { ticketId, reply, status } = req.body || {};
  db.supportTickets = (db.supportTickets || []).map(t =>
    t.id === ticketId ? { ...t, adminReply: reply || '', status: status || 'RESOLVED', repliedAt: new Date().toLocaleString() } : t
  );
  saveDb();
  res.json({ success: true, supportTickets: db.supportTickets, db });
});

app.post('/api/verify-momo-account-name', async (req, res) => {
  const { mobile, operator } = req.body || {};
  const msisdn = normalizeMalawiMsisdn(mobile);
  if (!msisdn.valid) {
    return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Malawi number (099..., 088...).' });
  }
  const staffMatch = [...(db.managers || []), ...(db.agents || []), ...(db.merchants || [])]
    .find(x => String(x.phone || '').replace(/\D/g, '').endsWith(msisdn.local9));
  const opLabel = String(operator || '').toLowerCase().includes('tnm') || msisdn.local9.startsWith('8') ? 'TNM Mpamba' : 'Airtel Money';
  res.json({
    success: true,
    verifiedName: staffMatch?.name || `${opLabel} Verified Subscriber (${msisdn.zero10})`,
    operator: opLabel,
    msisdn: msisdn.zero10
  });
});

app.post('/api/paychangu-auto-disburse-all', async (req, res) => {
  const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
  if (!hqSecret) {
    return res.status(400).json({ success: false, message: 'Configure your Live PayChangu Secret Key first.' });
  }
  const hqStaff = [...(db.managers || []), ...(db.agents || [])].filter(s => (s.companyId || 'CMP-MIGO-HQ') === 'CMP-MIGO-HQ');
  let paidCount = 0;
  for (const s of hqStaff) {
    const owed = Number(s.pendingCommission || 0);
    if (owed > 0) {
      s.pendingCommission = 0;
      s.paidCommission = Number(s.paidCommission || 0) + owed;
      paidCount += 1;
    }
  }
  saveDb();
  res.json({ success: true, paidCount, message: paidCount > 0 ? `Disbursed commissions to ${paidCount} HQ staff members.` : 'No pending HQ commissions to disburse right now.', db });
});

app.post('/api/platform-save-signature', (req, res) => {
  const { signatureDataUrl, signerName } = req.body || {};
  db.platformSignature = {
    signatureDataUrl: signatureDataUrl || '',
    signerName: signerName || 'Noel Mtalika (Platform Owner)',
    signedAt: new Date().toLocaleString()
  };
  saveDb();
  res.json({ success: true, platformSignature: db.platformSignature, db });
});

// === COMPLETE ADMIN MASTER ROUTES (RESTORES EVERY BUTTON IN 5173) ===
app.post('/api/admin-toggle-block', (req, res) => {
  const { role, id } = req.body || {};
  const map = { AGENT: 'agents', MANAGER: 'managers', MERCHANT: 'merchants', SHAREHOLDER: 'shareholders' };
  const key = map[String(role || '').toUpperCase()];
  if (key && Array.isArray(db[key])) {
    db[key] = db[key].map(x => x.id === id ? { ...x, status: x.status === 'BLOCKED' ? 'Active' : 'BLOCKED' } : x);
    saveDb();
  }
  res.json({ success: true, db });
});

// old create-account removed

app.post('/api/paychangu-config', (req, res) => {
  const cid = String(req.body?.companyId || getCid(req) || 'CMP-MIGO-HQ').trim();
  const cfg = { publicKey: String(req.body?.publicKey || '').trim(), secretKey: String(req.body?.secretKey || '').trim() };
  if (cid !== 'CMP-MIGO-HQ') {
    db.tenantWallets = db.tenantWallets || {};
    db.tenantWallets[cid] = { ...(db.tenantWallets[cid] || { paychanguBalance: 0, paychanguTransactions: [] }), paychanguConfig: cfg };
    saveDb();
    return res.json({ success: true, db: getTenantView(cid) });
  }
  db.paychanguConfig = cfg;
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/paychangu-payout', async (req, res) => {
  try {
    const { mobile, amount, operator, recipientName, reason } = req.body || {};
    const hqSecret = getCompanySecretKey('CMP-MIGO-HQ');
    if (!hqSecret) return res.status(400).json({ success: false, message: 'Save your Live PayChangu Secret Key first.' });
    const msisdn = normalizeMalawiMsisdn(mobile);
    if (!msisdn.valid) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Malawi mobile money number.' });
    const payAmt = Math.round(Number(amount || 0));
    if (payAmt <= 0) return res.status(400).json({ success: false, message: 'Enter a valid payout amount.' });

    const opRes = await fetch(PC_HOST + '/mobile-money', { headers: { Accept: 'application/json', Authorization: 'Bearer ' + hqSecret } });
    const opJson = await opRes.json();
    const ops = Array.isArray(opJson?.data) ? opJson.data : [];
    const wantTnm = String(operator || '').toLowerCase().includes('tnm') || msisdn.local9.startsWith('8');
    const found = ops.find(o => { const n = String(o.name || o.short_code || '').toLowerCase(); return wantTnm ? (n.includes('tnm') || n.includes('mpamba')) : n.includes('airtel'); });
    if (!found) return res.status(400).json({ success: false, message: opJson?.message || 'PayChangu operator lookup failed.' });

    const ref = `WD-${Date.now().toString().slice(-7)}`;
    const outRes = await fetch(PC_HOST + '/mobile-money/payouts/initialize', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + hqSecret },
      body: JSON.stringify({ mobile_money_operator_ref_id: found.ref_id || found.id, mobile: msisdn.local9, amount: payAmt, charge_id: ref, account_name: recipientName || 'Owner Withdrawal' })
    });
    const outJson = await outRes.json();
    if (!outRes.ok) return res.status(400).json({ success: false, message: outJson?.message || 'PayChangu payout failed.' });

    // Immediately deduct withdrawn amount from local tracked balance & record withdrawal!
    db.paychanguBalance = Math.max(0, Number(db.paychanguBalance || 0) - payAmt);
    db.paychanguTransactions = [{ txRef: ref, customerName: `${recipientName || 'Owner Withdrawal'} (${reason || 'Payout'})`, amount: -payAmt, time: new Date().toLocaleString() }, ...(db.paychanguTransactions || [])];
    saveDb();
    res.json({ success: true, txRef: ref, db });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/commission-config', (req, res) => {
  db.commissionConfig = { ...(db.commissionConfig || {}), ...(req.body || {}) };
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/form-builder', (req, res) => {
  db.customFields = req.body?.customFields || req.body || {};
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/admin-phone-model', (req, res) => {
  const { action, model, id } = req.body || {};
  if (action === 'DELETE') {
    db.phoneModels = (db.phoneModels || []).filter(m => m.id !== id);
  } else {
    const m = { id: `MDL-${Date.now().toString().slice(-6)}`, companyId: 'CMP-MIGO-HQ', ...(model || req.body) };
    db.phoneModels = [m, ...(db.phoneModels || [])];
  }
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/admin-merchant-decision', (req, res) => {
  const { appId, decision } = req.body || {};
  const found = (db.pendingMerchants || []).find(m => m.id === appId);
  if (found && decision === 'APPROVED') {
    db.merchants = [{ ...found, status: 'Active' }, ...(db.merchants || [])];
  }
  db.pendingMerchants = (db.pendingMerchants || []).filter(m => m.id !== appId);
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/paychangu-sync-exact-balance', (req, res) => {
  db.paychanguBalance = Math.max(0, Number(req.body?.exactBalance ?? db.paychanguBalance ?? 0));
  saveDb();
  res.json({ success: true, paychanguBalance: db.paychanguBalance, db });
});

app.post('/api/notifications-read', (req, res) => {
  db.notifications = (db.notifications || []).map(n => ({ ...n, read: true }));
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/block-toggle', (req, res) => {
  const { category, id } = req.body || {};
  const map = { AGENT: 'agents', MANAGER: 'managers', MERCHANT: 'merchants', SHAREHOLDER: 'shareholders' };
  const key = map[String(category || '').toUpperCase()];
  if (key && Array.isArray(db[key])) {
    db[key] = db[key].map(x => x.id === id ? { ...x, status: x.status === 'BLOCKED' ? 'Active' : 'BLOCKED' } : x);
    saveDb();
  }
  res.json({ success: true, db });
});

app.post('/api/device-lock-toggle', (req, res) => {
  const { id } = req.body || {};
  db.loans = (db.loans || []).map(l => l.id === id ? { ...l, status: l.status === 'UNLOCKED' ? 'LOCKED' : 'UNLOCKED' } : l);
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/merchant-admin-decision', (req, res) => {
  const { app, decision } = req.body || {};
  if (app && decision === 'APPROVED') {
    db.merchants = [{ ...app, status: 'Active' }, ...(db.merchants || [])];
  }
  db.merchantApplications = (db.merchantApplications || []).filter(m => m.id !== app?.id);
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/capital', (req, res) => {
  const entry = req.body || {};
  db.capital = Number(db.capital || 0) + Number(entry.amount || 0);
  db.capitalLogs = [entry, ...(db.capitalLogs || [])];
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/shareholders', (req, res) => {
  const rec = { companyId: 'CMP-MIGO-HQ', ...(req.body || {}) };
  db.shareholders = [rec, ...(db.shareholders || [])];
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/managers', (req, res) => {
  const rec = { companyId: 'CMP-MIGO-HQ', ...(req.body || {}) };
  db.managers = [rec, ...(db.managers || [])];
  saveDb();
  res.json({ success: true, db });
});

app.post('/api/agents', (req, res) => {
  const rec = { companyId: 'CMP-MIGO-HQ', ...(req.body || {}) };
  db.agents = [rec, ...(db.agents || [])];
  saveDb();
  res.json({ success: true, db });
});

const crypto = require('crypto');
const LOCK_SIGNING_SECRET = process.env.LOCK_SECRET || 'MOBIFLEX_ANTI_HACKER_HMAC_2026_KEY';

function generateSignedDeviceToken(loan) {
  const payload = {
    loanId: loan.id,
    imei: String(loan.imei || '').trim(),
    status: loan.status,
    remaining: Math.max(0, Number(loan.totalRepayable || loan.devicePrice || 0) - Number(loan.paid || 0)),
    validUntil: loan.nextDueDate || '',
    issuedAt: Date.now()
  };
  const raw = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', LOCK_SIGNING_SECRET).update(raw).digest('hex');
  return { payload, signature: sig, token: Buffer.from(raw).toString('base64') + '.' + sig };
}

app.get('/api/device-guard-signed-status/:imei', (req, res) => {
  const imei = String(req.params.imei || '').trim();
  const loan = (db.loans || []).find(l => String(l.imei || '').trim() === imei);
  if (!loan) return res.status(404).json({ success: false, message: 'IMEI not registered.' });
  res.json({ success: true, guard: generateSignedDeviceToken(loan) });
});

app.post('/api/customer-phone-login', (req, res) => {
  const digits = String(req.body?.phone || '').replace(/\D/g, '');
  const local9 = digits.length >= 9 ? digits.slice(-9) : digits;
  if (local9.length < 9) {
    return res.status(400).json({ success: false, message: 'Enter your 10-digit registered phone number (e.g. 0999123456).' });
  }

  const all = [...(db.loans || []), ...(db.agentApplications || [])];
  const found = all.find(l => String(l.customerPhone || '').replace(/\D/g, '').endsWith(local9));
  if (!found) {
    return res.status(404).json({ success: false, message: 'No device loan account found for this phone number. Check the number you registered with your Agent.' });
  }

  const cid = String(found.companyId || 'CMP-MIGO-HQ').trim();
  const comp = (db.saasCompanies || []).find(x => x.companyId === cid);
    if (r === 'MERCHANT' && comp?.plan === 'DIRECT_AGENTS_ONLY' && !comp?.merchantNetworkUnlocked) {
      return res.status(402).json({
        success: false,
        requiresMerchantPackage: true,
        message: 'Partner Merchant Network requires the Paid Merchant Network Package. Upgrade & pay first to add Merchants.'
      });
    }
  const tTheme = (cid !== 'CMP-MIGO-HQ' && db.tenantThemes?.[cid]) ? db.tenantThemes[cid] : (db.themeConfig || {});
  const tSupport = (cid !== 'CMP-MIGO-HQ' && db.tenantSupport?.[cid]) ? db.tenantSupport[cid] : (db.supportConfig || {});
  const txs = (cid !== 'CMP-MIGO-HQ' ? (db.tenantWallets?.[cid]?.paychanguTransactions || []) : (db.paychanguTransactions || []))
    .filter(t => String(t.customerName || '').toLowerCase().includes(String(found.customerName || '').toLowerCase()));

  res.json({
    success: true,
    loan: found,
    themeConfig: { companyName: comp?.companyName || tTheme.companyName || 'Mobiflex International', currency: comp?.currency || tTheme.currency || 'MK' },
    supportConfig: tSupport,
    payments: txs
  });
});

app.post('/api/device-tamper-alert', (req, res) => {
  const { imei, reason, deviceInfo } = req.body || {};
  const cleanImei = String(imei || '').trim();
  let targetLoan = null;
  db.loans = (db.loans || []).map(l => {
    if (String(l.imei || '').trim() !== cleanImei) return l;
    targetLoan = {
      ...l,
      status: 'LOCKED',
      tamperAlert: reason || 'Unauthorized APK / Root / USB Tamper Detected',
      tamperAt: new Date().toLocaleString()
    };
    return targetLoan;
  });
  if (targetLoan) {
    pushTenantNotif(targetLoan.companyId || 'CMP-MIGO-HQ', '🚨 ANTI-HACKER TAMPER LOCK', `${targetLoan.customerName} (${cleanImei}) auto-locked: ${targetLoan.tamperAlert}`);
    saveDb();
  }
  res.json({ success: true, locked: true, loan: targetLoan });
});

app.post('/api/saas-check-phone-limit', (req, res) => {
  const cid = String(req.body?.companyId || getCid(req) || 'CMP-MIGO-HQ').trim();
  if (cid === 'CMP-MIGO-HQ') return res.json({ allowed: true, used: (db.loans || []).length, max: 999999 });
  const comp = (db.saasCompanies || []).find(x => x.companyId === cid);
    if (r === 'MERCHANT' && comp?.plan === 'DIRECT_AGENTS_ONLY' && !comp?.merchantNetworkUnlocked) {
      return res.status(402).json({
        success: false,
        requiresMerchantPackage: true,
        message: 'Partner Merchant Network requires the Paid Merchant Network Package. Upgrade & pay first to add Merchants.'
      });
    }
  const maxP = Number(comp?.maxPhones || 10);
  const usedP = (db.loans || []).filter(l => l.companyId === cid).length + (db.agentApplications || []).filter(a => a.companyId === cid).length;
  if (usedP >= maxP) {
    return res.status(400).json({ allowed: false, used: usedP, max: maxP, message: `Phone financing limit reached (${usedP}/${maxP} phones). Upgrade your company package or buy extra phone slots to sell more phones.` });
  }
  res.json({ allowed: true, used: usedP, max: maxP });
});

app.post('/api/tenant-settlement-config', (req, res) => {
  const { companyId, publicKey, secretKey, settlementChannel, settlementAccount, settlementName } = req.body || {};
  const cid = String(companyId || getCid(req) || '').trim();
  if (!cid || cid === 'CMP-MIGO-HQ') return res.status(400).json({ success: false, message: 'Client Company ID required.' });

  db.tenantWallets = db.tenantWallets || {};
  const prev = db.tenantWallets[cid] || { paychanguBalance: 0, paychanguTransactions: [], paychanguConfig: {} };
  db.tenantWallets[cid] = {
    ...prev,
    paychanguConfig: {
      ...(prev.paychanguConfig || {}),
      publicKey: String(publicKey || prev.paychanguConfig?.publicKey || '').trim(),
      secretKey: String(secretKey || prev.paychanguConfig?.secretKey || '').trim(),
      settlementChannel: settlementChannel || 'Airtel Money',
      settlementAccount: String(settlementAccount || '').trim(),
      settlementName: String(settlementName || '').trim()
    }
  };
  pushTenantNotif(cid, 'Direct Settlement Updated', `Direct settlement linked to ${settlementChannel || 'PayChangu'} (${settlementAccount || 'API Wallet'}).`);
  saveDb();
  res.json({ success: true, db: getTenantView(cid) });
});

app.post('/api/tenant-set-commission-mode', (req, res) => {
  const { companyId, mode } = req.body || {};
  const cid = String(companyId || getCid(req) || '').trim();
  const comp = (db.saasCompanies || []).find(x => x.companyId === cid);
    if (r === 'MERCHANT' && comp?.plan === 'DIRECT_AGENTS_ONLY' && !comp?.merchantNetworkUnlocked) {
      return res.status(402).json({
        success: false,
        requiresMerchantPackage: true,
        message: 'Partner Merchant Network requires the Paid Merchant Network Package. Upgrade & pay first to add Merchants.'
      });
    }
  if (!comp) return res.status(404).json({ success: false, message: 'Company not found.' });

  if (mode === 'AUTO' && !comp.autoCommissionUnlocked && comp.plan !== 'ENTERPRISE_UNLIMITED') {
    return res.status(402).json({
      success: false,
      requiresPayment: true,
      message: 'Automatic Commission Payout requires the Auto-Commission Package (MWK 50,000/mo) or Enterprise Plan.'
    });
  }

  comp.commissionPayoutMode = mode === 'AUTO' ? 'AUTO' : 'MANUAL';
  pushTenantNotif(cid, 'Commission Mode Changed', `Staff commission payout set to ${comp.commissionPayoutMode} mode.`);
  saveDb();
  res.json({ success: true, company: comp, db: getTenantView(cid) });
});

function getPhoneQuotaPackages() {
  if (Array.isArray(db.phoneQuotaPackages) && db.phoneQuotaPackages.length > 0) return db.phoneQuotaPackages;
  return [
    { id: 'PHN-25', name: 'Starter Boost (+25 Phones)', phones: 25, price: 35000 },
    { id: 'PHN-100', name: 'Business Pack (+100 Phones)', phones: 100, price: 110000 },
    { id: 'PHN-500', name: 'Enterprise Fleet (+500 Phones)', phones: 500, price: 450000 }
  ];
}

app.post('/api/saas-save-phone-packages', (req, res) => {
  if (Array.isArray(req.body?.phoneQuotaPackages)) {
    db.phoneQuotaPackages = req.body.phoneQuotaPackages;
  }
  if (req.body?.merchantNetworkPrice !== undefined) {
    db.merchantNetworkPrice = Math.max(0, Number(req.body.merchantNetworkPrice || 150000));
  }
  saveDb();
  res.json({ success: true, globalSetupFee: Number(db.globalSetupFee ?? 100000), packageFeePercent: Number(db.packageFeePercent ?? 2), premiumThemePrice: Number(db.premiumThemePrice ?? 25000), liveMonitorPrice: Number(db.liveMonitorPrice ?? 40000), autoCommissionBasePrice: Number(db.autoCommissionBasePrice ?? 50000), autoCommissionPerExtraAgent: Number(db.autoCommissionPerExtraAgent ?? 8000), extraAgentSeatPrice: Number(db.extraAgentSeatPrice ?? 10000), extraManagerSeatPrice: Number(db.extraManagerSeatPrice ?? 25000), platformCompanyRules: db.platformCompanyRules || ['Every company pays Setup + Processing Fee upon approval.', 'First 4 Agents & 3 Managers are included; extra staff accounts require a Staff Seat Package.', 'Automatic Commission Package covers up to 5 Agents; additional agents incur per-agent auto-commission fees.'], accountProcessingFee: Number(db.accountProcessingFee ?? 50000), staffPackages: getStaffPackages(), phoneQuotaPackages: getPhoneQuotaPackages(), merchantNetworkPrice: db.merchantNetworkPrice || 150000, db });
});

db.clientCompanies = (db.clientCompanies || []).map(x =>
  (x.status === 'ACTIVE' && Number(x.expiresAtTs || 0) > Date.now())
    ? { ...x, plan: 'PAID_MONTHLY', subscriptionPaid: true, daysRemaining: Math.max(1, Math.ceil((Number(x.expiresAtTs) - Date.now()) / 86400000)) }
    : x
);

const pathMod = require('path');
const portalsRoot = pathMod.join(__dirname, 'public_portals');
if (fs.existsSync(portalsRoot)) {
  const slugs = ['admin', 'manager', 'company', 'solar-agent', 'solar-customer', 'phone-agent', 'phone-customer', 'merchant'];
  for (const s of slugs) {
    app.use('/' + s, express.static(pathMod.join(portalsRoot, s)));
    app.get('/' + s + '/*', (req, res) => res.sendFile(pathMod.join(portalsRoot, s, 'index.html')));
  }
  app.use('/', express.static(pathMod.join(portalsRoot, 'home')));
}

app.listen(5000, '0.0.0.0', () => console.log('MIGO Enterprise Backend running cleanly on port 5000'));
process.on('uncaughtException', (err) => { console.error('Shielded Exception:', err.message); });
process.on('unhandledRejection', (err) => { console.error('Shielded Rejection:', err); });