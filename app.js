// =========================================================
// Coup de cœur — Logique de l'application
// =========================================================

let contacts = [];
let statutHistorique = [];
let adhesions = [];
let suiviHistorique = [];
let periodMode = 'week'; // 'week' | 'month' | 'custom'
let periodOffset = 0;
let customStart = null;
let customEnd = null;
let currentDetailContact = null;
let editingSuiviId = null;
let birthdayPopupShown = false;
let dashboardFilter = null; // null | 'nouveaux' | 'decouverte' | 'rdv' | 'signatures' | 'ca'

const FILTER_LABELS = {
  nouveaux: 'Nouveaux contacts', decouverte: 'Appels découverte', rdv: 'RDV physiques',
  signatures: 'Signatures', ca: "Chiffre d'affaires",
};

let contactsSort = { field: 'date_maj', dir: 'desc' };
let adherentsSort = { field: 'date_maj', dir: 'desc' };

// Seuls vrais statuts proposés dans les listes déroulantes
const STATUTS = ['Prospect', 'Adhérent', 'Non qualifié'];

// Durée par défaut d'un appel découverte dans Google Agenda (en minutes)
const APPEL_DECOUVERTE_DUREE_MIN = 30;
// Durée par défaut d'un RDV physique dans Google Agenda (en minutes)
const RDV_PHYSIQUE_DUREE_MIN = 60;

// ---------------------------------------------------------
// Popups déplaçables : glisser depuis l'en-tête
// ---------------------------------------------------------
function initDraggableModals() {
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    const box = overlay.querySelector('.modal-box');
    const header = overlay.querySelector('.modal-header');
    if (!box || !header) return;
    let dragging = false, offsetX = 0, offsetY = 0;

    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true;
      const rect = box.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      box.style.position = 'fixed';
      box.style.margin = '0';
      box.style.left = rect.left + 'px';
      box.style.top = rect.top + 'px';
      document.body.style.userSelect = 'none';
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      box.style.left = Math.max(0, e.clientX - offsetX) + 'px';
      box.style.top = Math.max(0, e.clientY - offsetY) + 'px';
    });
    document.addEventListener('mouseup', () => {
      dragging = false;
      document.body.style.userSelect = '';
    });
  });
}
document.addEventListener('DOMContentLoaded', initDraggableModals);

function resetModalPosition(overlayId) {
  const overlay = document.getElementById(overlayId);
  const box = overlay ? overlay.querySelector('.modal-box') : null;
  if (box) { box.style.position = ''; box.style.left = ''; box.style.top = ''; box.style.margin = ''; }
}

// ---------------------------------------------------------
// Authentification
// ---------------------------------------------------------
document.addEventListener('DOMContentLoaded', async () => {
  const { data } = await supabaseClient.auth.getSession();
  if (data.session) {
    showApp();
  } else {
    showLogin();
  }
});

function showLogin() {
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
}

function showApp() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  loadColumnWidthsFromAccount();
  loadAllData().then(showBirthdayPopupOnce);
  checkBackupReminder();
}

async function handleLogin() {
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const errorEl = document.getElementById('login-error');
  errorEl.classList.add('hidden');

  const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) {
    errorEl.textContent = "Connexion impossible : email ou mot de passe incorrect.";
    errorEl.classList.remove('hidden');
    return;
  }
  showApp();
}

async function handleLogout() {
  birthdayPopupShown = false;
  await supabaseClient.auth.signOut();
  showLogin();
}

// ---------------------------------------------------------
// Chargement des données
// ---------------------------------------------------------
async function loadAllData() {
  const [contactsRes, historiqueRes, adhesionsRes, suiviRes] = await Promise.all([
    supabaseClient.from('contacts').select('*').order('created_at', { ascending: false }),
    supabaseClient.from('statut').select('*').order('date_changement', { ascending: true }),
    supabaseClient.from('adhesions').select('*'),
    supabaseClient.from('suivi_historique').select('*').order('date_commentaire', { ascending: true }),
  ]);

  if (contactsRes.error) { alert("Erreur de chargement des contacts : " + contactsRes.error.message); return; }
  contacts = contactsRes.data || [];
  statutHistorique = historiqueRes.data || [];
  adhesions = adhesionsRes.data || [];
  suiviHistorique = suiviRes.data || [];

  renderDashboard();
  renderContactsTable();
  renderAdherentsTable();
}

function getAdhesion(contactId) {
  return adhesions.find(a => a.contact_id === contactId) || null;
}

function getHistoryFor(contactId) {
  return statutHistorique
    .filter(h => h.contact_id === contactId)
    .sort((a, b) => new Date(b.date_changement) - new Date(a.date_changement));
}

// Ligne de statut la plus récente = état courant du contact (statut + rendez-vous)
function getCurrentStatutRow(contactId) {
  const h = getHistoryFor(contactId);
  return h.length > 0 ? h[0] : null;
}
function getStatut(contactId) {
  const r = getCurrentStatutRow(contactId);
  return r ? r.statut : 'Prospect';
}
function getSchedule(contactId) {
  const r = getCurrentStatutRow(contactId) || {};
  return {
    appel_decouverte_date: r.appel_decouverte_date || null,
    appel_decouverte_heure: r.appel_decouverte_heure || null,
    rdv_physique_date: r.rdv_physique_date || null,
    rdv_physique_heure: r.rdv_physique_heure || null,
  };
}

function getLastHistoryDate(contactId) {
  const h = getHistoryFor(contactId);
  if (h.length > 0) return h[0].date_changement;
  const c = contacts.find(x => x.id === contactId);
  return c ? c.created_at : null;
}

function getSuiviFor(contactId) {
  return suiviHistorique
    .filter(s => s.contact_id === contactId)
    .sort((a, b) => new Date(a.date_commentaire) - new Date(b.date_commentaire));
}

function formatDateShort(dateStr) {
  return new Date(dateStr).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' }).replace(/\//g, '.');
}

// Le dernier commentaire "utile" pour un contact, en comparant la source
// changement de statut et le suivi adhérent, pour toujours afficher le plus récent.
function getLatestComment(contactId) {
  const candidates = [];
  const c = contacts.find(x => x.id === contactId);
  if (c && c.commentaire_general) {
    const h = getHistoryFor(contactId).find(h => h.commentaire === c.commentaire_general);
    candidates.push({ date: h ? h.date_changement : c.created_at, text: c.commentaire_general });
  }
  const suivi = getSuiviFor(contactId);
  if (suivi.length > 0) {
    const last = suivi[suivi.length - 1];
    candidates.push({ date: last.date_commentaire, text: last.commentaire });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => new Date(b.date) - new Date(a.date));
  return candidates[0].text;
}

function getLastActivityDate(contactId) {
  const c = contacts.find(x => x.id === contactId);
  let latest = c ? new Date(c.updated_at || c.created_at) : new Date(0);
  const h = getHistoryFor(contactId);
  if (h.length > 0) { const d = new Date(h[0].date_changement); if (d > latest) latest = d; }
  const s = getSuiviFor(contactId);
  if (s.length > 0) { const d = new Date(s[s.length - 1].date_commentaire); if (d > latest) latest = d; }
  return latest.toISOString();
}

function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}

// ---------------------------------------------------------
// Éditeur de texte riche (gras / italique / couleur)
// ---------------------------------------------------------
function richExec(id, cmd) {
  document.getElementById(id).focus();
  document.execCommand(cmd, false, null);
}

let savedRichRange = null;

function openColorPicker(editorId) {
  const editor = document.getElementById(editorId);
  const sel = window.getSelection();
  if (sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
    savedRichRange = sel.getRangeAt(0).cloneRange();
  } else {
    savedRichRange = null;
  }
  document.getElementById(editorId + '-color-input').click();
}

function applyColorFromPicker(editorId, color) {
  const editor = document.getElementById(editorId);
  editor.focus();
  const sel = window.getSelection();
  sel.removeAllRanges();
  if (savedRichRange) sel.addRange(savedRichRange);
  document.execCommand('foreColor', false, color);
}
function getRichHTML(id) {
  const el = document.getElementById(id);
  if (!el) return '';
  return el.innerHTML.replace(/<script[\s\S]*?<\/script>/gi, '').trim();
}
function setRichHTML(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html || '';
}
function stripHTML(html) {
  if (!html) return '';
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  return tmp.textContent || tmp.innerText || '';
}

// ---------------------------------------------------------
// Notification discrète de confirmation
// ---------------------------------------------------------
function showToast(message) {
  let toast = document.getElementById('app-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'app-toast';
    toast.className = 'app-toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toast._hideTimeout);
  toast._hideTimeout = setTimeout(() => toast.classList.remove('show'), 2200);
}

// ---------------------------------------------------------
// Sélecteur de colonnes (onglet Contacts)
// ---------------------------------------------------------
const CONTACT_COLUMNS = [
  { key: 'date', label: 'Date' },
  { key: 'prenom', label: 'Prénom' },
  { key: 'nom', label: 'Nom' },
  { key: 'age', label: 'Âge' },
  { key: 'email', label: 'Email' },
  { key: 'telephone', label: 'Téléphone' },
  { key: 'deptcp', label: 'Dept / CP' },
  { key: 'ville', label: 'Ville' },
  { key: 'pays', label: 'Pays' },
  { key: 'typecontact', label: 'Type de contact' },
  { key: 'commentaire', label: 'Commentaire' },
  { key: 'statut', label: 'Statut' },
  { key: 'formule', label: 'Formule' },
  { key: 'datemaj', label: 'Dernière modification' },
  { key: 'brevo', label: 'Brevo' },
];

function getVisibleColumns() {
  try {
    const saved = JSON.parse(localStorage.getItem('contactsVisibleColumns'));
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch (e) { /* ignore */ }
  return CONTACT_COLUMNS.map(c => c.key);
}

function toggleColumnPicker() {
  const panel = document.getElementById('column-picker-panel');
  if (panel.classList.contains('hidden')) {
    const visible = getVisibleColumns();
    panel.innerHTML = CONTACT_COLUMNS.map(c => `
      <label class="column-picker-item">
        <input type="checkbox" value="${c.key}" ${visible.includes(c.key) ? 'checked' : ''} onchange="onColumnToggle()">
        ${c.label}
      </label>
    `).join('');
  }
  panel.classList.toggle('hidden');
}

function onColumnToggle() {
  const checked = Array.from(document.querySelectorAll('#column-picker-panel input:checked')).map(cb => cb.value);
  localStorage.setItem('contactsVisibleColumns', JSON.stringify(checked));
  applyColumnVisibility();
}

const COL_WIDTHS_KEY = 'contactsColumnWidths';
const DEFAULT_COL_WIDTHS = {
  date: 110, prenom: 100, nom: 110, age: 55, email: 220, telephone: 120, deptcp: 80, ville: 120,
  pays: 80, typecontact: 130, commentaire: 220, statut: 100, formule: 80, datemaj: 150, brevo: 80,
};
let contactColWidths = null;

function getColumnWidths() {
  if (!contactColWidths) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(COL_WIDTHS_KEY)) || {}; } catch (e) { /* ignore */ }
    contactColWidths = Object.assign({}, DEFAULT_COL_WIDTHS, saved);
  }
  return contactColWidths;
}

// Mémorisation : dans le navigateur (immédiat) ET dans le compte de connexion (retrouvé
// sur un autre ordinateur ou après un nettoyage du navigateur).
let colWidthsSaveTimer = null;
function saveColumnWidths() {
  const widths = getColumnWidths();
  try { localStorage.setItem(COL_WIDTHS_KEY, JSON.stringify(widths)); } catch (e) { /* ignore */ }
  clearTimeout(colWidthsSaveTimer);
  colWidthsSaveTimer = setTimeout(() => {
    supabaseClient.auth.updateUser({ data: { contactsColumnWidths: widths } })
      .then(({ error }) => { if (error) console.warn('Largeurs de colonnes non synchronisées :', error.message); });
  }, 600);
}

async function loadColumnWidthsFromAccount() {
  try {
    const { data } = await supabaseClient.auth.getUser();
    const saved = data && data.user && data.user.user_metadata && data.user.user_metadata.contactsColumnWidths;
    if (saved && typeof saved === 'object') {
      contactColWidths = Object.assign({}, DEFAULT_COL_WIDTHS, saved);
      try { localStorage.setItem(COL_WIDTHS_KEY, JSON.stringify(contactColWidths)); } catch (e) { /* ignore */ }
      applyColumnWidths();
    }
  } catch (e) { /* on garde les largeurs du navigateur */ }
}

function applyColumnWidths() {
  const table = document.getElementById('contacts-table');
  if (!table) return;
  const widths = getColumnWidths();
  let total = 0;
  table.querySelectorAll('thead th[data-col]').forEach(th => {
    const key = th.dataset.col;
    if (!th.querySelector('.col-resizer')) {
      const h = document.createElement('span');
      h.className = 'col-resizer';
      h.title = 'Glisser pour changer la largeur (double-clic : réinitialiser)';
      h.addEventListener('click', ev => ev.stopPropagation());
      h.addEventListener('dblclick', ev => {
        ev.stopPropagation();
        widths[key] = DEFAULT_COL_WIDTHS[key];
        applyColumnWidths();
        saveColumnWidths();
      });
      h.addEventListener('pointerdown', ev => startColumnResize(ev, th, h));
      th.appendChild(h);
    }
    th.style.width = widths[key] + 'px';
    if (!th.classList.contains('hidden')) total += widths[key];
  });
  table.style.width = total + 'px';
}

function startColumnResize(ev, th, handle) {
  ev.preventDefault();
  ev.stopPropagation();
  const key = th.dataset.col;
  const startX = ev.clientX;
  const startW = widthsOf(key);
  handle.setPointerCapture(ev.pointerId);
  const onMove = (m) => {
    getColumnWidths()[key] = Math.max(40, Math.round(startW + m.clientX - startX));
    applyColumnWidths();
  };
  const onUp = () => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onUp);
    saveColumnWidths();
  };
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onUp);
}
function widthsOf(key) { return getColumnWidths()[key]; }

function applyColumnVisibility() {
  const visible = getVisibleColumns();
  CONTACT_COLUMNS.forEach(c => {
    document.querySelectorAll(`#contacts-table [data-col="${c.key}"]`).forEach(el => {
      el.classList.toggle('hidden', !visible.includes(c.key));
    });
  });
  applyColumnWidths();
}

document.addEventListener('click', (e) => {
  const wrap = document.querySelector('.column-picker-wrap');
  const panel = document.getElementById('column-picker-panel');
  if (wrap && panel && !wrap.contains(e.target)) panel.classList.add('hidden');
});

// ---------------------------------------------------------
// Navigation
// ---------------------------------------------------------
function switchTab(tab) {
  document.getElementById('tab-dashboard').classList.toggle('active', tab === 'dashboard');
  document.getElementById('tab-contacts').classList.toggle('active', tab === 'contacts');
  document.getElementById('tab-adherents').classList.toggle('active', tab === 'adherents');
  document.getElementById('view-dashboard').classList.toggle('hidden', tab !== 'dashboard');
  document.getElementById('view-contacts').classList.toggle('hidden', tab !== 'contacts');
  document.getElementById('view-adherents').classList.toggle('hidden', tab !== 'adherents');
}

// ---------------------------------------------------------
// Dates : semaine (lundi-dimanche) et mois complets
// ---------------------------------------------------------
function startOfWeek(d) {
  const date = new Date(d);
  const day = date.getDay();
  const diff = (day === 0 ? -6 : 1) - day;
  date.setDate(date.getDate() + diff);
  date.setHours(0, 0, 0, 0);
  return date;
}
function endOfWeek(d) {
  const s = startOfWeek(d);
  const e = new Date(s);
  e.setDate(s.getDate() + 6);
  e.setHours(23, 59, 59, 999);
  return e;
}
function startOfMonth(d) {
  const date = new Date(d.getFullYear(), d.getMonth(), 1);
  date.setHours(0, 0, 0, 0);
  return date;
}
function endOfMonth(d) {
  const date = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  date.setHours(23, 59, 59, 999);
  return date;
}
function inRange(dateStr, start, end) {
  const t = new Date(dateStr).getTime();
  return t >= start.getTime() && t <= end.getTime();
}
function formatDateFR(dateStr, withWeekday) {
  const d = new Date(dateStr);
  const opts = withWeekday
    ? { weekday: 'short', day: 'numeric', month: 'short' }
    : { day: '2-digit', month: '2-digit', year: '2-digit' };
  return d.toLocaleDateString('fr-FR', opts);
}
function formatDateTimeFR(dateStr) {
  const d = new Date(dateStr);
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) +
    ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

// ---------------------------------------------------------
// Tableau de bord — période (semaine / mois / personnalisé)
// ---------------------------------------------------------
function setPeriodMode(mode) {
  periodMode = mode;
  periodOffset = 0;
  document.getElementById('mode-week').classList.toggle('active', mode === 'week');
  document.getElementById('mode-month').classList.toggle('active', mode === 'month');
  document.getElementById('mode-custom').classList.toggle('active', mode === 'custom');
  document.getElementById('period-custom-fields').classList.toggle('hidden', mode !== 'custom');

  if (mode === 'custom' && !customStart) {
    const now = new Date();
    customStart = startOfWeek(now).toISOString().slice(0, 10);
    customEnd = endOfWeek(now).toISOString().slice(0, 10);
    document.getElementById('custom-start').value = customStart;
    document.getElementById('custom-end').value = customEnd;
  }
  renderDashboard();
}

function shiftPeriod(dir) {
  if (periodMode === 'custom') return;
  periodOffset += dir;
  renderDashboard();
}

function applyCustomPeriod() {
  customStart = document.getElementById('custom-start').value;
  customEnd = document.getElementById('custom-end').value;
  renderDashboard();
}

function applyShortcut(days) {
  const end = new Date();
  const start = new Date();
  start.setDate(end.getDate() - (days - 1));
  customStart = start.toISOString().slice(0, 10);
  customEnd = end.toISOString().slice(0, 10);
  document.getElementById('custom-start').value = customStart;
  document.getElementById('custom-end').value = customEnd;
  renderDashboard();
}

function getPeriodRange() {
  const now = new Date();
  if (periodMode === 'week') {
    const ref = new Date(now);
    ref.setDate(ref.getDate() + periodOffset * 7);
    return { start: startOfWeek(ref), end: endOfWeek(ref) };
  }
  if (periodMode === 'month') {
    const ref = new Date(now);
    ref.setMonth(ref.getMonth() + periodOffset);
    return { start: startOfMonth(ref), end: endOfMonth(ref) };
  }
  const s = customStart ? new Date(customStart + 'T00:00:00') : startOfWeek(now);
  const e = customEnd ? new Date(customEnd + 'T23:59:59') : endOfWeek(now);
  return { start: s, end: e };
}

// Adhésions dont le contrat commence dans la période (à défaut de date de début : date d'adhésion)
function adhesionsStartingIn(start, end) {
  return adhesions.filter(a => {
    const d = a.date_debut_contrat || a.date_adhesion;
    return d && inRange(d + 'T12:00:00', start, end);
  });
}

function computeStats() {
  const { start, end } = getPeriodRange();

  const nouveaux = contacts.filter(c => inRange(c.created_at, start, end)).length;
  const decouverteIds = new Set();
  const rdvIds = new Set();
  const signatureIds = new Set();

  statutHistorique.forEach(h => {
    if (!inRange(h.date_changement, start, end)) return;
    if (h.statut === 'Appel découverte programmé') decouverteIds.add(h.contact_id); // anciennes lignes d'historique
    if (h.statut === 'RDV physique programmé') rdvIds.add(h.contact_id); // anciennes lignes d'historique
    if (h.statut === 'Adhérent') signatureIds.add(h.contact_id);
  });
  // Appels découverte dont le jour tombe dans la période
  contacts.forEach(c => {
    const d = getSchedule(c.id).appel_decouverte_date;
    if (d && inRange(d + 'T12:00:00', start, end)) decouverteIds.add(c.id);
    const r = getSchedule(c.id).rdv_physique_date;
    if (r && inRange(r + 'T12:00:00', start, end)) rdvIds.add(c.id);
  });

  // Chiffre d'affaires : selon la date de DÉBUT DE CONTRAT (et non la date de signature)
  let ca = 0;
  adhesionsStartingIn(start, end).forEach(adh => { ca += Number(adh.montant) || 0; });

  return { nouveaux, decouverte: decouverteIds.size, rdv: rdvIds.size, signatures: signatureIds.size, ca, start, end };
}

function getDashboardFilterContacts(type, start, end) {
  if (type === 'nouveaux') {
    return contacts.filter(c => inRange(c.created_at, start, end));
  }
  if (type === 'decouverte') {
    const ids = new Set(statutHistorique
      .filter(h => h.statut === 'Appel découverte programmé' && inRange(h.date_changement, start, end))
      .map(h => h.contact_id));
    contacts.forEach(c => {
      const d = getSchedule(c.id).appel_decouverte_date;
      if (d && inRange(d + 'T12:00:00', start, end)) ids.add(c.id);
    });
    return contacts.filter(c => ids.has(c.id));
  }
  if (type === 'rdv') {
    const ids = new Set(statutHistorique
      .filter(h => h.statut === 'RDV physique programmé' && inRange(h.date_changement, start, end))
      .map(h => h.contact_id));
    contacts.forEach(c => {
      const d = getSchedule(c.id).rdv_physique_date;
      if (d && inRange(d + 'T12:00:00', start, end)) ids.add(c.id);
    });
    return contacts.filter(c => ids.has(c.id));
  }
  if (type === 'ca') {
    const ids = new Set(adhesionsStartingIn(start, end).map(a => a.contact_id));
    return contacts.filter(c => ids.has(c.id));
  }
  if (type === 'signatures') {
    const ids = new Set(statutHistorique
      .filter(h => h.statut === 'Adhérent' && inRange(h.date_changement, start, end))
      .map(h => h.contact_id));
    return contacts.filter(c => ids.has(c.id));
  }
  return [];
}

function selectDashboardFilter(type) {
  dashboardFilter = dashboardFilter === type ? null : type;
  renderDashboard();
}
function clearDashboardFilter() {
  dashboardFilter = null;
  renderDashboard();
}

function periodLabel(mode, start, end) {
  if (mode === 'week') return `Semaine complète : ${formatDateFR(start, true)} — ${formatDateFR(end, true)}`;
  if (mode === 'month') return `Mois complet : ${start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`;
  return `Période personnalisée : ${formatDateFR(start, true)} — ${formatDateFR(end, true)}`;
}

function renderDashboard() {
  renderBirthdays();
  const stats = computeStats();

  document.getElementById('stat-nouveaux').textContent = stats.nouveaux;
  document.getElementById('stat-decouverte').textContent = stats.decouverte;
  document.getElementById('stat-rdv').textContent = stats.rdv;
  document.getElementById('stat-signatures').textContent = stats.signatures;
  document.getElementById('stat-ca').textContent = stats.ca.toLocaleString('fr-FR', { minimumFractionDigits: 0 }) + ' €';

  const label = periodLabel(periodMode, stats.start, stats.end);
  document.getElementById('dash-period-label').textContent = label;
  document.getElementById('period-arrow-prev').classList.toggle('hidden-arrow', periodMode === 'custom');
  document.getElementById('period-arrow-next').classList.toggle('hidden-arrow', periodMode === 'custom');

  ['nouveaux', 'decouverte', 'rdv', 'signatures', 'ca'].forEach(type => {
    document.getElementById(`stat-card-${type}`).classList.toggle('active-filter', dashboardFilter === type);
  });

  const recentEl = document.getElementById('recent-contacts-list');
  const titleEl = document.getElementById('recent-list-title');
  const clearBtn = document.getElementById('clear-dashboard-filter');

  const periodWord = periodMode === 'week' ? 'cette semaine' : periodMode === 'month' ? 'ce mois' : 'cette période';

  let list;
  if (dashboardFilter) {
    list = getDashboardFilterContacts(dashboardFilter, stats.start, stats.end);
    titleEl.textContent = `${FILTER_LABELS[dashboardFilter]} (${periodWord})`;
    clearBtn.classList.remove('hidden');
  } else if (periodMode === 'custom') {
    list = getDashboardFilterContacts('nouveaux', stats.start, stats.end);
    titleEl.textContent = 'Nouveaux contacts (période personnalisée)';
    clearBtn.classList.add('hidden');
  } else {
    list = [...contacts].slice(0, 5);
    titleEl.textContent = 'Derniers contacts';
    clearBtn.classList.add('hidden');
  }

  if (list.length === 0) {
    recentEl.innerHTML = '<div class="empty-state">Aucun contact ne correspond</div>';
    return;
  }
  recentEl.innerHTML = list.map(c => `
    <div class="recent-row" onclick="openContactDetail('${c.id}')">
      <div class="recent-left">
        <div class="avatar" style="background:${getAvatarColor(getStatut(c.id))}">${initials(c)}</div>
        <div>
          <div class="recent-name">${escapeHtml(c.prenom)} ${escapeHtml(c.nom)}</div>
          <div class="recent-meta">${escapeHtml(c.connu_par || '—')} · ${c.age || '?'} ans · ${formatDateFR(c.created_at, true)}</div>
        </div>
      </div>
      <span class="badge ${badgeClass(getStatut(c.id))}">${getStatut(c.id)}</span>
    </div>
  `).join('');
}

// ---------------------------------------------------------
// Anniversaires (30 jours glissants + popup à l'ouverture)
// ---------------------------------------------------------
const MOIS_FR = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];

function parseBirthDate(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str || '');
  return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
}
function formatBirthDateFR(str) {
  const b = parseBirthDate(str);
  return b ? `${b.d} ${MOIS_FR[b.m - 1]} ${b.y}` : '';
}
function ageFromBirthDate(str, ref) {
  const b = parseBirthDate(str);
  if (!b) return null;
  const t = ref || new Date();
  let age = t.getFullYear() - b.y;
  if (t.getMonth() + 1 < b.m || (t.getMonth() + 1 === b.m && t.getDate() < b.d)) age--;
  return age >= 0 ? age : null;
}

// Liste des anniversaires des `days` prochains jours (aujourd'hui inclus), triés par date.
// Un anniversaire du 29 février est fêté le 28 février les années non bissextiles.
function getUpcomingBirthdays(days, ref) {
  const today = ref ? new Date(ref) : new Date();
  today.setHours(0, 0, 0, 0);
  const out = [];
  contacts.forEach(c => {
    const b = parseBirthDate(c.date_naissance);
    if (!b) return;
    let year = today.getFullYear();
    for (let i = 0; i < 2; i++, year++) {
      let day = b.d;
      if (b.m === 2 && b.d === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) day = 28;
      const next = new Date(year, b.m - 1, day);
      const diff = Math.round((next - today) / 86400000);
      if (diff >= 0) {
        if (diff <= days) out.push({ contact: c, date: next, daysUntil: diff, turning: year - b.y });
        break;
      }
    }
  });
  return out.sort((x, y) => x.daysUntil - y.daysUntil
    || (x.contact.nom || '').localeCompare(y.contact.nom || '', 'fr'));
}

function birthdayWhenLabel(daysUntil, date) {
  if (daysUntil === 0) return "Aujourd'hui";
  if (daysUntil === 1) return 'Demain';
  const jour = date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return `${jour} (dans ${daysUntil} jours)`;
}

function birthdayRowHTML(it, withWhen) {
  const c = it.contact;
  return `
    <div class="recent-row" onclick="openContactDetail('${c.id}'); closeBirthdayPopup();">
      <div class="recent-left">
        <div class="avatar" style="background:${getAvatarColor(getStatut(c.id))}">${initials(c)}</div>
        <div>
          <div class="recent-name">${escapeHtml(c.prenom)} ${escapeHtml(c.nom)}</div>
          <div class="recent-meta">${it.turning} ans${withWhen ? ' · ' + birthdayWhenLabel(it.daysUntil, it.date) : ''}</div>
        </div>
      </div>
      <span class="birthday-icon">🎂</span>
    </div>`;
}

function renderBirthdays() {
  const el = document.getElementById('birthdays-list');
  if (!el) return;
  const list = getUpcomingBirthdays(30);
  const noDate = contacts.filter(c => !c.date_naissance).length;
  document.getElementById('birthdays-count').textContent = list.length ? `(${list.length})` : '';
  el.innerHTML = list.length
    ? list.map(it => birthdayRowHTML(it, true)).join('')
    : '<div class="empty-state">Aucun anniversaire dans les 30 prochains jours</div>';
  const hint = document.getElementById('birthdays-hint');
  hint.textContent = noDate > 0
    ? `${noDate} contact${noDate > 1 ? 's' : ''} sans date de naissance (non pris en compte).` : '';
}

function showBirthdayPopupOnce() {
  if (birthdayPopupShown) return;
  birthdayPopupShown = true;
  const week = getUpcomingBirthdays(7);
  if (week.length === 0) return;
  const today = week.filter(it => it.daysUntil === 0);
  const later = week.filter(it => it.daysUntil > 0);
  let html = '';
  if (today.length) {
    html += `<div class="detail-section-title">Aujourd'hui</div>` + today.map(it => birthdayRowHTML(it, false)).join('');
  }
  if (later.length) {
    html += `<div class="detail-section-title">Dans les 7 prochains jours</div>` + later.map(it => birthdayRowHTML(it, true)).join('');
  }
  document.getElementById('birthday-popup-body').innerHTML = html;
  resetModalPosition('modal-birthdays');
  document.getElementById('modal-birthdays').classList.remove('hidden');
}
function closeBirthdayPopup() {
  document.getElementById('modal-birthdays').classList.add('hidden');
}

// ---------------------------------------------------------
// Aides visuelles (couleurs, initiales, échappement HTML)
// ---------------------------------------------------------
function badgeClass(statut) {
  switch (statut) {
    case 'Appel découverte programmé': return 'badge-decouverte';
    case 'RDV physique programmé': return 'badge-rdv';
    case 'Prospect': return 'badge-prospect';
    case 'Adhérent': return 'badge-adherent';
    case 'Non qualifié': return 'badge-nonqualifie';
    default: return 'badge-entrant';
  }
}
function getAvatarColor(statut) {
  switch (statut) {
    case 'Appel découverte programmé': return '#9C7526';
    case 'RDV physique programmé': return '#6B4FA0';
    case 'Prospect': return '#1C87A0';
    case 'Adhérent': return '#C44434';
    case 'Non qualifié': return '#54514D';
    default: return '#8C7A78';
  }
}
function initials(c) {
  return ((c.prenom ? c.prenom[0] : '') + (c.nom ? c.nom[0] : '')).toUpperCase() || '?';
}
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
}

// ---------------------------------------------------------
// Tri générique des tableaux
// ---------------------------------------------------------
function sortTable(table, field) {
  const state = table === 'contacts' ? contactsSort : adherentsSort;
  if (state.field === field) {
    state.dir = state.dir === 'asc' ? 'desc' : 'asc';
  } else {
    state.field = field;
    state.dir = 'asc';
  }
  if (table === 'contacts') renderContactsTable(); else renderAdherentsTable();
}

function compareRows(a, b, field) {
  if (field === 'age') {
    return (Number(a.age) || 0) - (Number(b.age) || 0);
  }
  if (field === 'created_at' || field === 'date_maj') {
    return new Date(a[field] || 0) - new Date(b[field] || 0);
  }
  const va = (a[field] || '').toString().toLowerCase();
  const vb = (b[field] || '').toString().toLowerCase();
  return va.localeCompare(vb, 'fr');
}

function updateSortArrows(tableId, state) {
  document.querySelectorAll(`#${tableId} thead [data-field]`).forEach(el => {
    if (el.dataset.field === state.field) {
      el.textContent = state.dir === 'asc' ? '▲' : '▼';
    } else {
      el.textContent = '';
    }
  });
}

// ---------------------------------------------------------
// Filtres
// ---------------------------------------------------------
function resetAdvancedFilters() {
  ['filter-ville', 'filter-deptcp', 'filter-age-min', 'filter-age-max'].forEach(id => document.getElementById(id).value = '');
  ['filter-connu-par', 'filter-type-contact', 'filter-statut'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('filter-pays').value = '';
  document.getElementById('search-input').value = '';
  renderContactsTable();
}

function getAdvancedFilters() {
  return {
    ville: (document.getElementById('filter-ville').value || '').trim().toLowerCase(),
    pays: document.getElementById('filter-pays').value,
    deptCp: (document.getElementById('filter-deptcp').value || '').trim().toLowerCase(),
    connuPar: document.getElementById('filter-connu-par').value,
    typeContact: document.getElementById('filter-type-contact').value,
    ageMin: document.getElementById('filter-age-min').value,
    ageMax: document.getElementById('filter-age-max').value,
  };
}

function matchesAdvanced(row, f) {
  if (f.ville && !(row.ville || '').toLowerCase().includes(f.ville)) return false;
  if (f.pays && row.pays !== f.pays) return false;
  if (f.deptCp && !(row.dept_cp || '').toLowerCase().includes(f.deptCp)) return false;
  if (f.connuPar && row.connu_par !== f.connuPar) return false;
  if (f.typeContact && row.type_contact !== f.typeContact) return false;
  if (f.ageMin && (!row.age || Number(row.age) < Number(f.ageMin))) return false;
  if (f.ageMax && (!row.age || Number(row.age) > Number(f.ageMax))) return false;
  return true;
}

function matchesSearch(row, search) {
  if (!search) return true;
  const hay = [
    row.prenom, row.nom, row.email, row.telephone, row.adresse,
    row.dept_cp, row.ville, row.connu_par, row.type_contact, stripHTML(row.commentaire), row.statut,
  ].join(' ').toLowerCase();
  return hay.includes(search);
}

// ---------------------------------------------------------
// Liste des contacts
// ---------------------------------------------------------
function buildContactRows() {
  return contacts.map(c => {
    const adh = getAdhesion(c.id);
    return {
      id: c.id, created_at: c.created_at, prenom: c.prenom, nom: c.nom, age: c.age,
      email: c.email, telephone: c.telephone, adresse: c.adresse, dept_cp: c.dept_cp, ville: c.ville, pays: c.pays,
      connu_par: c.connu_par, type_contact: c.type_contact, commentaire: getLatestComment(c.id),
      statut: getStatut(c.id), formule: adh ? adh.type_formule : null,
      date_maj: getLastActivityDate(c.id), brevo_synced_at: c.brevo_synced_at, brevo_liste: c.brevo_liste,
    };
  });
}

function renderContactsTable() {
  const search = document.getElementById('search-input').value.trim().toLowerCase();
  const statutFilter = document.getElementById('filter-statut').value;
  const adv = getAdvancedFilters();

  let rows = buildContactRows().filter(r =>
    matchesSearch(r, search) &&
    (!statutFilter || r.statut === statutFilter) &&
    matchesAdvanced(r, adv)
  );

  rows.sort((a, b) => {
    const res = compareRows(a, b, contactsSort.field);
    return contactsSort.dir === 'asc' ? res : -res;
  });

  const tbody = document.getElementById('contacts-table-body');
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="15" class="empty-state">Aucun contact ne correspond à cette recherche</td></tr>`;
  } else {
    tbody.innerHTML = rows.map(r => {
      return `
      <tr onclick="openContactDetail('${r.id}')">
        <td data-col="date">${formatDateFR(r.created_at)}</td>
        <td data-col="prenom">${escapeHtml(r.prenom)}</td>
        <td data-col="nom">${escapeHtml(r.nom)}</td>
        <td data-col="age">${r.age || '—'}</td>
        <td data-col="email" class="cell-muted">${escapeHtml(r.email || '—')}</td>
        <td data-col="telephone">${escapeHtml(r.telephone || '—')}</td>
        <td data-col="deptcp">${escapeHtml(r.dept_cp || '—')}</td>
        <td data-col="ville">${escapeHtml(r.ville || '—')}</td>
        <td data-col="pays">${escapeHtml(r.pays || 'France')}</td>
        <td data-col="typecontact">${escapeHtml(r.type_contact || '—')}</td>
        <td data-col="commentaire" class="cell-muted"><div class="cell-clamp">${r.commentaire || '—'}</div></td>
        <td data-col="statut"><span class="badge ${badgeClass(r.statut)}">${r.statut}</span></td>
        <td data-col="formule">${r.formule ? escapeHtml(r.formule) : '<span class="cell-muted">—</span>'}</td>
        <td data-col="datemaj" class="cell-muted">${formatDateTimeFR(r.date_maj)}</td>
        <td data-col="brevo">${brevoCellHTML(r)}</td>
      </tr>`;
    }).join('');
  }

  document.getElementById('contacts-count').textContent =
    `${rows.length} contact${rows.length > 1 ? 's' : ''} affiché${rows.length > 1 ? 's' : ''} sur ${contacts.length}`;

  updateSortArrows('contacts-table', contactsSort);
  applyColumnVisibility();
}

// ---------------------------------------------------------
// Liste des adhérents
// ---------------------------------------------------------
function buildAdherentRows() {
  return contacts
    .filter(c => getStatut(c.id) === 'Adhérent')
    .map(c => {
      const adh = getAdhesion(c.id);
      return {
        id: c.id, statut: getStatut(c.id), prenom: c.prenom, nom: c.nom,
        commentaire: getLatestComment(c.id), date_maj: getLastActivityDate(c.id),
        formule: adh ? adh.type_formule : null,
        date_debut_contrat: adh ? adh.date_debut_contrat : null,
      };
    });
}

function resetAdherentsFilters() {
  document.getElementById('adherents-search-input').value = '';
  document.getElementById('filter-formule').value = '';
  document.getElementById('filter-maj-depuis').value = '';
  document.getElementById('filter-maj-jusqua').value = '';
  renderAdherentsTable();
}

function renderAdherentsTable() {
  const search = document.getElementById('adherents-search-input').value.trim().toLowerCase();
  const formuleFilter = document.getElementById('filter-formule').value;
  const majDepuis = document.getElementById('filter-maj-depuis').value;
  const majJusqua = document.getElementById('filter-maj-jusqua').value;

  let rows = buildAdherentRows().filter(r => {
    if (search) {
      const hay = [r.prenom, r.nom, stripHTML(r.commentaire)].join(' ').toLowerCase();
      if (!hay.includes(search)) return false;
    }
    if (formuleFilter && r.formule !== formuleFilter) return false;
    if (majDepuis && new Date(r.date_maj) < new Date(majDepuis + 'T00:00:00')) return false;
    if (majJusqua && new Date(r.date_maj) > new Date(majJusqua + 'T23:59:59')) return false;
    return true;
  });

  rows.sort((a, b) => {
    const res = compareRows(a, b, adherentsSort.field);
    return adherentsSort.dir === 'asc' ? res : -res;
  });

  const tbody = document.getElementById('adherents-table-body');
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state">Aucun adhérent ne correspond</td></tr>`;
  } else {
    tbody.innerHTML = rows.map(r => `
      <tr onclick="openAdherentDetail('${r.id}')">
        <td><span class="badge ${badgeClass(r.statut)}">${r.statut}</span></td>
        <td>${escapeHtml(r.prenom)}</td>
        <td>${escapeHtml(r.nom)}</td>
        <td>${r.formule ? escapeHtml(r.formule) : '<span class="cell-muted">—</span>'}</td>
        <td class="cell-muted">${r.date_debut_contrat ? formatDateFR(r.date_debut_contrat) : '—'}</td>
        <td class="cell-ellipsis cell-muted">${r.commentaire || '—'}</td>
        <td>${formatDateTimeFR(r.date_maj)}</td>
      </tr>`
    ).join('');
  }

  document.getElementById('adherents-count').textContent =
    `${rows.length} adhérent${rows.length > 1 ? 's' : ''}`;

  updateSortArrows('adherents-table', adherentsSort);
}

// ---------------------------------------------------------
// Formulaire d'ajout d'un contact
// ---------------------------------------------------------
function openContactForm() {
  document.getElementById('form-title').textContent = 'Nouveau contact';
  document.getElementById('form-contact-id').value = '';
  document.getElementById('f-date').value = new Date().toISOString().slice(0, 10);
  ['f-nom', 'f-prenom', 'f-age', 'f-naissance', 'f-email', 'f-telephone', 'f-adresse', 'f-deptcp', 'f-ville']
    .forEach(id => document.getElementById(id).value = '');
  setRichHTML('f-commentaire', '');
  document.getElementById('f-pays').value = 'France';
  document.getElementById('f-connu-par').selectedIndex = 0;
  document.getElementById('f-type-contact').selectedIndex = 0;
  document.getElementById('f-scheduling').innerHTML = schedulingBlocksHTML('f', 'form', {});
  updateAgendaTargetLabel();
  resetModalPosition('modal-contact-form');
  document.getElementById('modal-contact-form').classList.remove('hidden');
}
function closeContactForm() {
  document.getElementById('modal-contact-form').classList.add('hidden');
}

async function saveContactForm() {
  const nom = document.getElementById('f-nom').value.trim();
  const prenom = document.getElementById('f-prenom').value.trim();

  const dateVal = document.getElementById('f-date').value;
  const payload = {
    created_at: dateVal ? new Date(dateVal).toISOString() : new Date().toISOString(),
    nom, prenom,
    date_naissance: document.getElementById('f-naissance').value || null,
    age: document.getElementById('f-age').value ? Number(document.getElementById('f-age').value)
      : ageFromBirthDate(document.getElementById('f-naissance').value),
    email: document.getElementById('f-email').value.trim() || null,
    telephone: document.getElementById('f-telephone').value.trim() || null,
    adresse: document.getElementById('f-adresse').value.trim() || null,
    dept_cp: document.getElementById('f-deptcp').value.trim() || null,
    ville: document.getElementById('f-ville').value.trim() || null,
    pays: document.getElementById('f-pays').value,
    connu_par: document.getElementById('f-connu-par').value,
    type_contact: document.getElementById('f-type-contact').value,
    commentaire_general: getRichHTML('f-commentaire') || null,
  };

  const { data, error } = await supabaseClient.from('contacts').insert(payload).select().single();
  if (error) { alert("Erreur à l'enregistrement : " + error.message); return; }

  // Premier statut du contact + ses éventuels rendez-vous
  const { error: statutError } = await supabaseClient.from('statut').insert({
    contact_id: data.id, statut: 'Prospect', date_changement: payload.created_at,
    commentaire: payload.commentaire_general,
    appel_decouverte_date: document.getElementById('f-appel-date').value || null,
    appel_decouverte_heure: document.getElementById('f-appel-heure').value || null,
    rdv_physique_date: document.getElementById('f-rdv-date').value || null,
    rdv_physique_heure: document.getElementById('f-rdv-heure').value || null,
  });
  if (statutError) { alert("Contact créé, mais erreur à l'enregistrement du statut : " + statutError.message); }

  closeContactForm();
  await loadAllData();
  switchTab('contacts');
  showToast('Enregistrement effectué');
}

// ---------------------------------------------------------
// Fiche détail d'un contact
// ---------------------------------------------------------
function openContactDetail(id, opts = {}) {
  const c = contacts.find(x => x.id === id);
  if (!c) return;
  currentDetailContact = c;

  document.getElementById('detail-avatar').textContent = initials(c);
  const statutCourant = getStatut(c.id);
  document.getElementById('detail-avatar').style.background = getAvatarColor(statutCourant);
  document.getElementById('detail-name').textContent = `${c.prenom} ${c.nom}`;
  document.getElementById('detail-current-badge').textContent = statutCourant;
  document.getElementById('detail-current-badge').className = 'badge ' + badgeClass(statutCourant);
  // Un ancien statut (ex. « Contact entrant ») n'est plus proposé : on demande d'en choisir un
  document.getElementById('detail-new-status').value = STATUTS.includes(statutCourant) ? statutCourant : '';
  setRichHTML('detail-status-note', '');
  setRichHTML('detail-notes-appel', c.notes_appel || '');
  setRichHTML('detail-notes-rdv', c.notes_rdv_physique || '');

  const sch = getSchedule(c.id);
  document.getElementById('detail-appel-date').value = sch.appel_decouverte_date || '';
  document.getElementById('detail-appel-heure').value = (sch.appel_decouverte_heure || '').slice(0, 5);
  document.getElementById('detail-rdv-date').value = sch.rdv_physique_date || '';
  document.getElementById('detail-rdv-heure').value = (sch.rdv_physique_heure || '').slice(0, 5);
  updateAgendaTargetLabel();

  renderDetailViewFields(c);
  document.getElementById('detail-view-fields').classList.remove('hidden');
  document.getElementById('detail-edit-fields').classList.add('hidden');
  document.getElementById('detail-edit-btn').textContent = 'Modifier';

  onDetailStatusChange();
  const adh = getAdhesion(c.id);
  if (adh) {
    document.getElementById('detail-formule').value = adh.type_formule || '';
    document.getElementById('detail-montant').value = adh.montant || '';
    document.getElementById('detail-mode-reglement').value = adh.mode_reglement || 'Carte bancaire';
    document.getElementById('detail-nb-fois').value = adh.nombre_fois || 1;
    document.getElementById('detail-date-debut').value = adh.date_debut_contrat || adh.date_adhesion || '';
  } else {
    document.getElementById('detail-formule').value = '';
    document.getElementById('detail-montant').value = '';
    document.getElementById('detail-nb-fois').value = 1;
    document.getElementById('detail-date-debut').value = new Date().toISOString().slice(0, 10);
  }

  renderHistory(c.id);
  // Après un enregistrement de statut, l'historique reste déplié pour voir le commentaire saisi
  const histEl = document.getElementById('detail-history-list');
  histEl.classList.toggle('hidden', !opts.showHistory);
  document.getElementById('history-toggle-btn').textContent = opts.showHistory ? "Masquer l'historique" : "Afficher l'historique";
  resetModalPosition('modal-contact-detail');
  document.getElementById('modal-contact-detail').classList.remove('hidden');
}

function toggleHistoryVisibility() {
  const el = document.getElementById('detail-history-list');
  const btn = document.getElementById('history-toggle-btn');
  const nowHidden = el.classList.toggle('hidden');
  btn.textContent = nowHidden ? "Afficher l'historique" : "Masquer l'historique";
}

function closeContactDetail() {
  document.getElementById('modal-contact-detail').classList.add('hidden');
  currentDetailContact = null;
}

function field(label, value) {
  return `<div class="detail-field"><div class="label">${label}</div><div class="value">${escapeHtml(value || '—')}</div></div>`;
}

function fieldEmail(label, value) {
  if (!value) return field(label, value);
  return `<div class="detail-field"><div class="label">${label}</div><div class="value" style="display:flex;align-items:center;gap:6px;"><span id="detail-email-value">${escapeHtml(value)}</span><button class="copy-btn" onclick="copyFieldText('detail-email-value', this)" title="Copier l'email">⧉</button></div></div>`;
}

function fieldHTML(label, value) {
  return `<div class="detail-field"><div class="label">${label}</div><div class="value">${value || '—'}</div></div>`;
}

function copyFieldText(elementId, btnEl) {
  const el = document.getElementById(elementId);
  const text = (el.textContent || '').trim();
  if (!text || text === '—') return;
  navigator.clipboard.writeText(text).then(() => {
    const original = btnEl.textContent;
    btnEl.textContent = '✓';
    btnEl.classList.add('copied');
    setTimeout(() => { btnEl.textContent = original; btnEl.classList.remove('copied'); }, 1200);
  });
}

function renderDetailViewFields(c) {
  const row = (cls, items) => `<div class="form-grid ${cls}">${items.join('')}</div>`;
  document.getElementById('detail-view-fields').innerHTML = [
    row('fg-ident', [
      field('Date', formatDateFR(c.created_at, true)),
      field('Prénom', c.prenom),
      field('Nom', c.nom),
    ]),
    row('fg-contact', [
      field('Âge', c.age),
      field('Date de naissance', c.date_naissance ? formatBirthDateFR(c.date_naissance) : null),
      fieldEmail('Email', c.email),
      field('Téléphone', c.telephone),
    ]),
    row('fg-address', [
      field('Adresse', c.adresse),
      field('Dept / CP', c.dept_cp),
      field('Ville', c.ville),
      field('Pays', c.pays || 'France'),
    ]),
    row('grid-2', [
      field('Connu par', c.connu_par),
      field('Type de contact', c.type_contact),
    ]),
    c.connu_par === 'Recommandation' ? row('grid-2', [field('Recommandé par', c.recommande_par), '<div></div>']) : '',
    row('', [fieldHTML('Commentaire général', getLatestComment(c.id))]),
  ].join('');
}

function renderDetailEditFields(c) {
  const d0 = c.created_at ? new Date(c.created_at) : new Date();
  const dateVal = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  document.getElementById('detail-edit-fields').dataset.initialDate = dateVal;
  document.getElementById('detail-edit-fields').innerHTML = `
    <div class="form-grid fg-ident">
      <div class="field"><label>Date</label><input type="date" id="e-date" value="${dateVal}"></div>
      <div class="field"><label>Prénom</label><input id="e-prenom" value="${escapeHtml(c.prenom)}"></div>
      <div class="field"><label>Nom</label><input id="e-nom" value="${escapeHtml(c.nom)}"></div>
    </div>
    <div class="form-grid fg-contact">
      <div class="field"><label>Âge</label><input type="number" id="e-age" value="${c.age || ''}"></div>
      <div class="field"><label>Date de naissance</label><input type="date" id="e-naissance" value="${c.date_naissance || ''}"></div>
      <div class="field"><label>Email</label><input type="email" id="e-email" value="${escapeHtml(c.email || '')}"></div>
      <div class="field"><label>Téléphone</label><input id="e-telephone" value="${escapeHtml(c.telephone || '')}"></div>
    </div>
    <div class="form-grid fg-address">
      <div class="field"><label>Adresse</label><input id="e-adresse" value="${escapeHtml(c.adresse || '')}"></div>
      <div class="field"><label>Dept / CP</label><input id="e-deptcp" value="${escapeHtml(c.dept_cp || '')}"></div>
      <div class="field"><label>Ville</label><input id="e-ville" value="${escapeHtml(c.ville || '')}"></div>
      <div class="field">
        <label>Pays</label>
        <select id="e-pays">
          <option value="France" ${(c.pays || 'France') === 'France' ? 'selected' : ''}>France</option>
          <option value="Suisse" ${c.pays === 'Suisse' ? 'selected' : ''}>Suisse</option>
        </select>
      </div>
    </div>
    <div class="form-grid grid-2">
      <div class="field">
        <label>Connu par</label>
        <select id="e-connu-par" onchange="document.getElementById('e-recommande-par-wrap').classList.toggle('hidden', this.value !== 'Recommandation')">
          ${['Recherche Google', 'Pub Google', 'Pub Facebook', 'Réseaux sociaux', 'Journal', 'Radio', 'Recommandation', 'Autre']
            .map(o => `<option ${c.connu_par === o ? 'selected' : ''}>${o}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>Type de contact</label>
        <select id="e-type-contact">
          ${['Appel découverte', 'Appel entrant', 'Mail', 'Whatsapp', 'SMS', 'Facebook', 'Événement', 'Autre']
            .map(o => `<option ${c.type_contact === o ? 'selected' : ''}>${o}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="field ${c.connu_par === 'Recommandation' ? '' : 'hidden'}" id="e-recommande-par-wrap" style="margin-bottom:12px;">
      <label>Recommandé par</label>
      <input type="text" id="e-recommande-par" placeholder="Nom de la personne" value="${escapeHtml(c.recommande_par || '')}">
    </div>
    <div class="field" style="margin-bottom:12px;">
      <label>Commentaire général</label>
      <div class="rich-toolbar">
        <button type="button" onmousedown="event.preventDefault(); richExec('e-commentaire','bold')"><b>G</b></button>
        <button type="button" onmousedown="event.preventDefault(); richExec('e-commentaire','italic')"><i>I</i></button>
        <button type="button" class="rich-color-btn" onmousedown="event.preventDefault(); openColorPicker('e-commentaire')" title="Couleur du texte">A</button>
        <input type="color" id="e-commentaire-color-input" class="rich-color-hidden" onchange="applyColorFromPicker('e-commentaire', this.value)">
      </div>
      <div class="rich-editable" id="e-commentaire" contenteditable="true">${c.commentaire_general || ''}</div>
    </div>
    <div class="form-actions" style="margin-bottom:8px;">
      <button class="btn-secondary" onclick="toggleEditMode()">Annuler</button>
      <button class="btn-primary" onclick="saveEditedFields()">✓ Enregistrer les modifications</button>
    </div>
  `;
}

function toggleEditMode() {
  const editing = !document.getElementById('detail-edit-fields').classList.contains('hidden');
  if (editing) {
    document.getElementById('detail-view-fields').classList.remove('hidden');
    document.getElementById('detail-edit-fields').classList.add('hidden');
    document.getElementById('detail-edit-btn').textContent = 'Modifier';
  } else {
    renderDetailEditFields(currentDetailContact);
    updateAgendaTargetLabel();
    document.getElementById('detail-view-fields').classList.add('hidden');
    document.getElementById('detail-edit-fields').classList.remove('hidden');
    document.getElementById('detail-edit-btn').textContent = 'Annuler la modification';
  }
}

async function saveEditedFields() {
  const c = currentDetailContact;
  const payload = {
    nom: document.getElementById('e-nom').value.trim(),
    prenom: document.getElementById('e-prenom').value.trim(),
    date_naissance: document.getElementById('e-naissance').value || null,
    age: document.getElementById('e-age').value ? Number(document.getElementById('e-age').value)
      : ageFromBirthDate(document.getElementById('e-naissance').value),
    email: document.getElementById('e-email').value.trim() || null,
    telephone: document.getElementById('e-telephone').value.trim() || null,
    ville: document.getElementById('e-ville').value.trim() || null,
    pays: document.getElementById('e-pays').value,
    adresse: document.getElementById('e-adresse').value.trim() || null,
    dept_cp: document.getElementById('e-deptcp').value.trim() || null,
    connu_par: document.getElementById('e-connu-par').value,
    type_contact: document.getElementById('e-type-contact').value,
    recommande_par: document.getElementById('e-recommande-par').value.trim() || null,
    commentaire_general: getRichHTML('e-commentaire') || null,
  };
  const newDate = document.getElementById('e-date').value;
  if (newDate && newDate !== document.getElementById('detail-edit-fields').dataset.initialDate) {
    payload.created_at = new Date(newDate + 'T12:00:00').toISOString();
  }
  const { error } = await supabaseClient.from('contacts').update(payload).eq('id', c.id);
  if (error) { alert("Erreur à la modification : " + error.message); return; }
  await loadAllData();
  openContactDetail(c.id);
  showToast('Enregistrement effectué');
}

// ---------------------------------------------------------
// Statut & adhésion
// ---------------------------------------------------------
function onDetailStatusChange() {
  const newStatus = document.getElementById('detail-new-status').value;
  document.getElementById('detail-adhesion-fields').classList.toggle('hidden', newStatus !== 'Adhérent');
}

// ---------------------------------------------------------
// Jour / heure / Google Agenda (appel découverte et RDV physique)
// ---------------------------------------------------------
function formatSchedule(date, heure) {
  if (!date) return '';
  const d = new Date(date + 'T00:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const h = (heure || '').slice(0, 5);
  return d + (h ? ' à ' + h : '');
}

// Bloc « jour + heure + Google Agenda » pour un type de RDV.
// prefix : 'f' (nouveau contact) ou 'e' (modification) ; kind : 'appel' ou 'rdv'
function schedulingBlockHTML(prefix, source, kind, date, heure) {
  const titre = kind === 'appel' ? 'Appel découverte programmé' : 'RDV physique programmé';
  const dId = `${prefix}-${kind}-date`, hId = `${prefix}-${kind}-heure`;
  return `
    <div class="scheduling-block">
      <div class="scheduling-title">${titre}</div>
      <div class="form-grid grid-2" style="margin-bottom:8px;">
        <div class="field"><label>Jour</label><input type="date" id="${dId}" value="${escapeHtml(date || '')}"></div>
        <div class="field"><label>Heure</label><input type="time" id="${hId}" value="${escapeHtml((heure || '').slice(0, 5))}"></div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn-secondary" onclick="addSchedulingToCalendar('${kind}', '${dId}', '${hId}', '${source}')">📅 Ajouter à Google Agenda</button>
        <button type="button" class="btn-secondary" onclick="openAgendaSettings()" title="Choisir l'agenda de destination">⚙ Choisir l'agenda</button>
      </div>
      <div class="agenda-target-label"></div>
    </div>`;
}

function schedulingBlocksHTML(prefix, source, c) {
  return schedulingBlockHTML(prefix, source, 'appel', c.appel_decouverte_date, c.appel_decouverte_heure)
       + schedulingBlockHTML(prefix, source, 'rdv', c.rdv_physique_date, c.rdv_physique_heure);
}

// Infos du contact utilisées pour remplir l'événement Google Agenda
function getContactInfoForCalendar(source) {
  const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  if (source === 'form') {
    return { prenom: val('f-prenom'), nom: val('f-nom'), telephone: val('f-telephone'), email: val('f-email') };
  }
  if (source === 'edit' && document.getElementById('e-prenom')) {
    return { prenom: val('e-prenom'), nom: val('e-nom'), telephone: val('e-telephone'), email: val('e-email') };
  }
  return currentDetailContact || {};
}

// Ouvre Google Agenda avec l'événement déjà rempli (il reste à cliquer sur « Enregistrer » côté Google)
function addSchedulingToCalendar(kind, dateId, heureId, source) {
  const c = getContactInfoForCalendar(source);
  const date = document.getElementById(dateId).value;   // AAAA-MM-JJ
  const heure = document.getElementById(heureId).value; // HH:MM
  if (!date || !heure) {
    alert(kind === 'appel'
      ? "Renseignez d'abord le jour et l'heure de l'appel."
      : "Renseignez d'abord le jour et l'heure du rendez-vous.");
    return;
  }

  const pad = n => String(n).padStart(2, '0');
  const fmt = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  const duree = kind === 'appel' ? APPEL_DECOUVERTE_DUREE_MIN : RDV_PHYSIQUE_DUREE_MIN;
  const start = new Date(`${date}T${heure}:00`);
  const end = new Date(start.getTime() + duree * 60000);

  const nom = `${c.prenom || ''} ${c.nom || ''}`.trim();
  const details = [
    c.telephone ? `Téléphone : ${c.telephone}` : '',
    c.email ? `Email : ${c.email}` : '',
  ].filter(Boolean).join('\n');
  const titre = kind === 'appel' ? 'Appel découverte' : 'RDV physique';

  const url = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
    + '&text=' + encodeURIComponent(`${titre}${nom ? ' — ' + nom : ''}`)
    + '&dates=' + fmt(start) + '/' + fmt(end)
    + '&details=' + encodeURIComponent(details)
    + '&ctz=' + encodeURIComponent('Europe/Paris')
    + (getAgendaId() ? '&src=' + encodeURIComponent(getAgendaId()) : '');
  window.open(url, '_blank');
}

// Boutons de la section « Statut » de la fiche contact
function addAppelToGoogleCalendar() {
  addSchedulingToCalendar('appel', 'detail-appel-date', 'detail-appel-heure', 'detail');
}
function addRdvToGoogleCalendar() {
  addSchedulingToCalendar('rdv', 'detail-rdv-date', 'detail-rdv-heure', 'detail');
}

// ---------------------------------------------------------
// Agenda Google de destination (mémorisé dans ce navigateur)
// ---------------------------------------------------------
function getAgendaId() {
  return (localStorage.getItem('googleAgendaId') || '').trim();
}
function updateAgendaTargetLabel() {
  const id = getAgendaId();
  const txt = id ? `Agenda de destination : ${id}` : 'Agenda de destination : agenda par défaut du compte Google connecté';
  document.querySelectorAll('.agenda-target-label').forEach(el => { el.textContent = txt; });
}
function openAgendaSettings() {
  document.getElementById('settings-agenda-id').value = getAgendaId();
  resetModalPosition('modal-agenda-settings');
  document.getElementById('modal-agenda-settings').classList.remove('hidden');
}
function closeAgendaSettings() {
  document.getElementById('modal-agenda-settings').classList.add('hidden');
}
function saveAgendaSettings() {
  const id = document.getElementById('settings-agenda-id').value.trim();
  if (id) localStorage.setItem('googleAgendaId', id); else localStorage.removeItem('googleAgendaId');
  updateAgendaTargetLabel();
  closeAgendaSettings();
  showToast('Enregistrement effectué');
}

// Les rendez-vous sont portés par la ligne de statut la plus récente du contact
async function updateSchedule(contactId, fields) {
  const row = getCurrentStatutRow(contactId);
  if (row) {
    const { error } = await supabaseClient.from('statut').update(fields).eq('id', row.id);
    return error;
  }
  const { error } = await supabaseClient.from('statut').insert({ contact_id: contactId, statut: 'Prospect', ...fields });
  return error;
}

async function saveAppelDecouverte() {
  const c = currentDetailContact;
  const notes = getRichHTML('detail-notes-appel');
  const { error } = await supabaseClient.from('contacts').update({ notes_appel: notes || null }).eq('id', c.id);
  if (error) { alert("Erreur à l'enregistrement : " + error.message); return; }
  const schError = await updateSchedule(c.id, {
    appel_decouverte_date: document.getElementById('detail-appel-date').value || null,
    appel_decouverte_heure: document.getElementById('detail-appel-heure').value || null,
  });
  if (schError) { alert("Erreur à l'enregistrement du jour/heure : " + schError.message); return; }
  await loadAllData();
  openContactDetail(c.id);
  showToast('Enregistrement effectué');
}

async function saveRdvPhysique() {
  const c = currentDetailContact;
  const notes = getRichHTML('detail-notes-rdv');
  const { error } = await supabaseClient.from('contacts').update({ notes_rdv_physique: notes || null }).eq('id', c.id);
  if (error) { alert("Erreur à l'enregistrement : " + error.message); return; }
  const schError = await updateSchedule(c.id, {
    rdv_physique_date: document.getElementById('detail-rdv-date').value || null,
    rdv_physique_heure: document.getElementById('detail-rdv-heure').value || null,
  });
  if (schError) { alert("Erreur à l'enregistrement du jour/heure : " + schError.message); return; }
  await loadAllData();
  openContactDetail(c.id);
  showToast('Enregistrement effectué');
}

async function saveStatusChange() {
  const c = currentDetailContact;
  const newStatus = document.getElementById('detail-new-status').value;
  if (!newStatus) { alert('Merci de choisir un statut.'); return; }
  const commentaireHTML = getRichHTML('detail-status-note');
  const commentaire = stripHTML(commentaireHTML).trim() ? commentaireHTML : null;

  if (newStatus === 'Adhérent') {
    const montant = document.getElementById('detail-montant').value;
    if (!montant) {
      alert("Merci de renseigner le montant de l'adhésion.");
      return;
    }
    const adhPayload = {
      contact_id: c.id,
      type_formule: document.getElementById('detail-formule').value.trim() || null,
      montant: Number(montant),
      mode_reglement: document.getElementById('detail-mode-reglement').value,
      nombre_fois: Number(document.getElementById('detail-nb-fois').value) || 1,
      date_adhesion: new Date().toISOString().slice(0, 10),
      date_debut_contrat: document.getElementById('detail-date-debut').value || null,
    };
    const { error: adhError } = await supabaseClient.from('adhesions').upsert(adhPayload, { onConflict: 'contact_id' });
    if (adhError) { alert("Erreur à l'enregistrement de l'adhésion : " + adhError.message); return; }
  }

  if (newStatus !== getStatut(c.id) || commentaire) {
    // La nouvelle ligne reprend les rendez-vous en cours
    const { error: histError } = await supabaseClient.from('statut').insert({
      contact_id: c.id, statut: newStatus, commentaire, ...getSchedule(c.id),
    });
    if (histError) { alert("Erreur à l'enregistrement du statut : " + histError.message); return; }
  }

  // Le dernier commentaire saisi devient le commentaire général affiché dans les listes
  if (commentaire) {
    const { error: updError } = await supabaseClient.from('contacts').update({ commentaire_general: commentaire }).eq('id', c.id);
    if (updError) { alert("Erreur à la mise à jour : " + updError.message); return; }
  }

  await loadAllData();
  openContactDetail(c.id, { showHistory: true });
  showToast('Statut enregistré');
}

function renderHistory(contactId) {
  const history = getHistoryFor(contactId);
  const el = document.getElementById('detail-history-list');
  if (history.length === 0) {
    el.innerHTML = '<div class="empty-state">Aucun historique</div>';
    return;
  }
  el.innerHTML = history.map(h => `
    <div class="timeline-item">
      <div>
        <span class="badge ${badgeClass(h.statut)}">${h.statut}</span>
        ${h.commentaire ? `<span style="margin-left:8px;color:var(--ink-soft);">${h.commentaire}</span>` : ''}
      </div>
      <span class="timeline-date">${formatDateTimeFR(h.date_changement)}</span>
    </div>
  `).join('');
}

// ---------------------------------------------------------
// Popup de suivi d'un adhérent
// ---------------------------------------------------------
function openAdherentDetail(id) {
  const c = contacts.find(x => x.id === id);
  if (!c) return;
  currentDetailContact = c;

  document.getElementById('adh-avatar').textContent = initials(c);
  document.getElementById('adh-avatar').style.background = getAvatarColor(getStatut(c.id));
  document.getElementById('adh-name').textContent = `${c.prenom} ${c.nom}`;
  document.getElementById('adh-email').textContent = c.email || '—';
  document.getElementById('adh-age').textContent = c.age || '—';
  document.getElementById('adh-telephone').textContent = c.telephone || '—';
  setRichHTML('adh-new-comment', '');

  renderCommentLog(id);
  resetModalPosition('modal-adherent-detail');
  document.getElementById('modal-adherent-detail').classList.remove('hidden');
}

function closeAdherentDetail() {
  document.getElementById('modal-adherent-detail').classList.add('hidden');
  currentDetailContact = null;
}

function renderCommentLog(contactId) {
  const el = document.getElementById('adh-comment-log');
  const entries = getSuiviFor(contactId);

  if (entries.length === 0) {
    el.innerHTML = '<div class="empty-state">Aucun commentaire pour le moment.</div>';
    return;
  }

  el.innerHTML = entries.map(e => {
    if (editingSuiviId === e.id) {
      return `
        <div class="suivi-entry suivi-entry-edit-row">
          <span class="suivi-entry-date">${formatDateShort(e.date_commentaire)}</span>
          <div style="flex:1;">
            <div class="rich-toolbar">
              <button type="button" onmousedown="event.preventDefault(); richExec('edit-suivi-${e.id}','bold')"><b>G</b></button>
              <button type="button" onmousedown="event.preventDefault(); richExec('edit-suivi-${e.id}','italic')"><i>I</i></button>
              <button type="button" class="rich-color-btn" onmousedown="event.preventDefault(); openColorPicker('edit-suivi-${e.id}')" title="Couleur du texte">A</button>
              <input type="color" id="edit-suivi-${e.id}-color-input" class="rich-color-hidden" onchange="applyColorFromPicker('edit-suivi-${e.id}', this.value)">
            </div>
            <div class="rich-editable" id="edit-suivi-${e.id}" contenteditable="true">${e.commentaire}</div>
            <div class="form-actions">
              <button class="btn-secondary" onclick="cancelEditSuivi()">Annuler</button>
              <button class="btn-primary" onclick="saveEditSuivi('${e.id}')">Enregistrer</button>
            </div>
          </div>
        </div>`;
    }
    return `
      <div class="suivi-entry">
        <span class="suivi-entry-date">${formatDateShort(e.date_commentaire)}</span>
        <span class="suivi-entry-text">${e.commentaire}</span>
        <span class="suivi-entry-actions">
          <button onclick="startEditSuivi('${e.id}')" title="Modifier">✎</button>
          <button onclick="deleteSuiviEntry('${e.id}')" title="Supprimer">🗑</button>
        </span>
      </div>`;
  }).join('');

  el.scrollTop = el.scrollHeight;
}

function startEditSuivi(id) {
  editingSuiviId = id;
  renderCommentLog(currentDetailContact.id);
}
function cancelEditSuivi() {
  editingSuiviId = null;
  renderCommentLog(currentDetailContact.id);
}
async function saveEditSuivi(id) {
  const html = getRichHTML(`edit-suivi-${id}`);
  if (!stripHTML(html).trim()) { alert('Le commentaire ne peut pas être vide.'); return; }
  const { error } = await supabaseClient.from('suivi_historique').update({ commentaire: html }).eq('id', id);
  if (error) { alert("Erreur à la modification : " + error.message); return; }
  editingSuiviId = null;
  await loadAllData();
  openAdherentDetail(currentDetailContact.id);
  showToast('Enregistrement effectué');
}
async function deleteSuiviEntry(id) {
  if (!confirm('Supprimer ce commentaire ?')) return;
  const { error } = await supabaseClient.from('suivi_historique').delete().eq('id', id);
  if (error) { alert("Erreur à la suppression : " + error.message); return; }
  await loadAllData();
  openAdherentDetail(currentDetailContact.id);
}

async function saveAdherentComment() {
  const c = currentDetailContact;
  const html = getRichHTML('adh-new-comment');
  if (!stripHTML(html).trim()) { alert('Merci de saisir un commentaire avant d\'enregistrer.'); return; }

  const { error } = await supabaseClient.from('suivi_historique').insert({
    contact_id: c.id, commentaire: html,
  });
  if (error) { alert("Erreur à l'enregistrement du commentaire : " + error.message); return; }

  await loadAllData();
  openAdherentDetail(c.id);
  showToast('Enregistrement effectué');
}

async function deleteCurrentContact() {
  const c = currentDetailContact;
  if (!confirm(`Supprimer définitivement ${c.prenom} ${c.nom} ainsi que tout son historique ?`)) return;
  const { error } = await supabaseClient.from('contacts').delete().eq('id', c.id);
  if (error) { alert("Erreur à la suppression : " + error.message); return; }
  closeContactDetail();
  await loadAllData();
}

// ---------------------------------------------------------
// Export vers Brevo
// ---------------------------------------------------------
function formatPhoneForBrevo(tel) {
  if (!tel) return '';
  let digits = tel.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  if (digits.startsWith('0')) return '33' + digits.slice(1);
  return digits;
}

function brevoCsvRow(fields) {
  return fields.map(f => `"${String(f == null ? '' : f).replace(/"/g, '""')}"`).join(',');
}

// Cellule « Brevo » : deux boutons, Prospect et Adhérent.
// Une fois l'un cliqué, il devient « Envoyé » et l'autre est verrouillé.
function brevoCellHTML(r) {
  // Déjà envoyé (liste choisie, ou ancien envoi sans liste enregistrée) : seul « Envoyé » reste.
  if (r.brevo_liste || r.brevo_synced_at) {
    const title = r.brevo_liste === 'prospect' ? 'Envoyé dans la liste Prospect'
      : r.brevo_liste === 'adherent' ? 'Envoyé dans la liste Adhérent'
      : 'Envoyé vers Brevo';
    return `<span class="brevo-sent" title="${title}">Envoyé</span>`;
  }
  return `<div class="brevo-btns" onclick="event.stopPropagation()">
    <button class="row-action-btn brevo-mini" onclick="sendToBrevo('${r.id}', 'prospect', this)" title="Envoyer dans la liste Brevo « Prospect »">P</button>
    <button class="row-action-btn brevo-mini" onclick="sendToBrevo('${r.id}', 'adherent', this)" title="Envoyer dans la liste Brevo « Adhérent »">A</button>
  </div>`;
}

async function sendToBrevo(id, liste, btnEl) {
  const c = contacts.find(x => x.id === id);
  if (!c || c.brevo_liste || c.brevo_synced_at) return;
  if (liste !== 'prospect' && liste !== 'adherent') return;
  if (!c.email || !c.email.trim()) {
    alert("Ce contact n'a pas d'adresse email, impossible de l'envoyer à Brevo.");
    return;
  }

  const cell = btnEl ? btnEl.closest('td') : null;
  const buttons = cell ? cell.querySelectorAll('button') : [];
  const original = btnEl ? btnEl.textContent : null;
  buttons.forEach(b => { b.disabled = true; });
  if (btnEl) btnEl.textContent = '...';
  let done = false;

  try {
    const { data: sessionData } = await supabaseClient.auth.getSession();
    const token = sessionData.session ? sessionData.session.access_token : null;
    if (!token) { alert('Session expirée, reconnectez-vous.'); return; }

    const phone = formatPhoneForBrevo(c.telephone);
    const res = await fetch(`${SUPABASE_URL}/functions/v1/brevo-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({
        email: c.email.trim(), firstname: c.prenom || '', lastname: c.nom || '',
        sms: phone, landline: phone, whatsapp: phone, liste,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert("Erreur lors de l'envoi vers Brevo : " + (data.error || res.status));
      return;
    }

    const now = new Date().toISOString();
    const { error: updError } = await supabaseClient.from('contacts')
      .update({ brevo_synced_at: now, brevo_liste: liste }).eq('id', c.id);
    if (updError) { alert("Envoyé à Brevo, mais l'état n'a pas pu être enregistré : " + updError.message); return; }
    c.brevo_synced_at = now;
    c.brevo_liste = liste;
    done = true;
    if (cell) cell.innerHTML = brevoCellHTML(c);
  } catch (e) {
    alert("Impossible de contacter Brevo : " + e.message);
  } finally {
    if (!done) {
      buttons.forEach(b => { b.disabled = false; });
      if (btnEl) btnEl.textContent = original;
    }
  }
}

function exportBrevoSingle(id) {
  const c = contacts.find(x => x.id === id);
  if (!c) return;
  if (!c.email || !c.email.trim()) {
    alert("Ce contact n'a pas d'adresse email, impossible de l'exporter vers Brevo.");
    return;
  }
  const header = ['EMAIL', 'FIRSTNAME', 'LASTNAME', 'SMS', 'LANDLINE_NUMBER', 'WHATSAPP', 'INTERESTS'];
  const phone = formatPhoneForBrevo(c.telephone);
  const rows = [
    brevoCsvRow(header),
    brevoCsvRow([c.email.trim(), c.prenom || '', c.nom || '', phone, phone, phone, '[]']),
  ];
  const dateStr = new Date().toISOString().slice(0, 10);
  const safeName = `${c.prenom || ''}-${c.nom || ''}`.trim().replace(/\s+/g, '-') || 'contact';
  triggerDownload(`brevo-${safeName}-${dateStr}.csv`, rows.join('\n'), 'text/csv');
}

function exportBrevoCSV() {
  const eligible = contacts.filter(c => c.email && c.email.trim());
  if (eligible.length === 0) {
    alert("Aucun contact avec une adresse email à exporter.");
    return;
  }

  const header = ['EMAIL', 'FIRSTNAME', 'LASTNAME', 'SMS', 'LANDLINE_NUMBER', 'WHATSAPP', 'INTERESTS'];
  const rows = [brevoCsvRow(header)];

  eligible.forEach(c => {
    const phone = formatPhoneForBrevo(c.telephone);
    rows.push(brevoCsvRow([c.email.trim(), c.prenom || '', c.nom || '', phone, phone, phone, '[]']));
  });

  const dateStr = new Date().toISOString().slice(0, 10);
  triggerDownload(`export-brevo-coup-de-coeur-${dateStr}.csv`, rows.join('\n'), 'text/csv');
}

// ---------------------------------------------------------
// Sauvegarde : export, dossier persistant, rappel, snooze
// ---------------------------------------------------------
function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('coeur-crm-backup', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readonly');
    const r = tx.objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result || null);
    r.onerror = () => reject(r.error);
  });
}
async function idbSet(key, value) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function toCSV(rows) {
  if (!rows || rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [headers.join(',')];
  rows.forEach(r => lines.push(headers.map(h => esc(r[h])).join(',')));
  return lines.join('\n');
}

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function writeFile(filename, content, mime, dateStr) {
  try {
    const handle = await idbGet('backupFolderHandle');
    if (handle) {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm === 'prompt') perm = await handle.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        const targetDir = dateStr ? await handle.getDirectoryHandle(dateStr, { create: true }) : handle;
        const fileHandle = await targetDir.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(content);
        await writable.close();
        return;
      }
    }
  } catch (e) {
    console.warn('Écriture dans le dossier choisi impossible, téléchargement classique utilisé.', e);
  }
  triggerDownload(filename, content, mime);
}

async function chooseBackupFolder() {
  if (!window.showDirectoryPicker) {
    alert('Votre navigateur ne permet pas de choisir un dossier fixe. Les sauvegardes utiliseront la fenêtre de téléchargement classique.');
    return;
  }
  try {
    const handle = await window.showDirectoryPicker();
    await idbSet('backupFolderHandle', handle);
    document.getElementById('backup-folder-label').textContent = handle.name;
  } catch (e) { /* annulé par l'utilisateur */ }
}

async function performBackup() {
  const dateStr = new Date().toISOString().slice(0, 10);
  const formats = getSavedFormats();

  if (formats.includes('json')) {
    const payload = JSON.stringify({
      contacts, statut: statutHistorique, adhesions, suivi_historique: suiviHistorique,
    }, null, 2);
    await writeFile(`sauvegarde-coup-de-coeur-${dateStr}.json`, payload, 'application/json', dateStr);
  }
  if (formats.includes('csv')) {
    await writeFile(`contacts-${dateStr}.csv`, toCSV(contacts), 'text/csv', dateStr);
    await writeFile(`statut-${dateStr}.csv`, toCSV(statutHistorique), 'text/csv', dateStr);
    await writeFile(`adhesions-${dateStr}.csv`, toCSV(adhesions), 'text/csv', dateStr);
    await writeFile(`suivi_historique-${dateStr}.csv`, toCSV(suiviHistorique), 'text/csv', dateStr);
  }

  const now = new Date();
  localStorage.setItem('lastBackupDate', now.toISOString());
  const reminderDays = Number(localStorage.getItem('backupReminderDays') || 7);
  const next = new Date(now);
  next.setDate(next.getDate() + reminderDays);
  localStorage.setItem('nextReminderDate', next.toISOString());
  localStorage.removeItem('snoozeUntil');

  updateBackupBadge();
  closeBackupModal();
  alert('Sauvegarde effectuée.');
}

function snoozeBackup() {
  const snoozeDays = Number(localStorage.getItem('backupSnoozeDays') || 1);
  const next = new Date();
  next.setDate(next.getDate() + snoozeDays);
  localStorage.setItem('snoozeUntil', next.toISOString());
  updateBackupBadge();
  closeBackupModal();
}

function isBackupDue() {
  const snoozeUntil = localStorage.getItem('snoozeUntil');
  const nextReminder = localStorage.getItem('nextReminderDate');
  const dueDate = snoozeUntil ? new Date(snoozeUntil) : (nextReminder ? new Date(nextReminder) : null);
  if (!dueDate) return false; // pas de sauvegarde configurée/faite pour l'instant : pas de rappel intempestif
  return new Date() >= dueDate;
}

function updateBackupBadge() {
  document.getElementById('backup-badge-dot').classList.toggle('hidden', !isBackupDue());
}

function checkBackupReminder() {
  // Première utilisation : on amorce le cycle sans notifier tout de suite.
  if (!localStorage.getItem('nextReminderDate') && !localStorage.getItem('lastBackupDate')) {
    const reminderDays = Number(localStorage.getItem('backupReminderDays') || 7);
    const next = new Date();
    next.setDate(next.getDate() + reminderDays);
    localStorage.setItem('nextReminderDate', next.toISOString());
    return;
  }
  updateBackupBadge();
  if (isBackupDue()) openBackupModal();
}

function openBackupModal() {
  const last = localStorage.getItem('lastBackupDate');
  const lastEl = document.getElementById('backup-last-info');
  if (last) {
    const days = Math.floor((new Date() - new Date(last)) / 86400000);
    lastEl.textContent = days === 0 ? "Dernière sauvegarde : aujourd'hui." : `Dernière sauvegarde : il y a ${days} jour${days > 1 ? 's' : ''}.`;
  } else {
    lastEl.textContent = "Aucune sauvegarde n'a encore été faite.";
  }
  const reminderDays = localStorage.getItem('backupReminderDays') || 7;
  document.getElementById('backup-reminder-info').textContent = `Rappel configuré tous les ${reminderDays} jour${reminderDays > 1 ? 's' : ''}.`;
  resetModalPosition('modal-backup');
  document.getElementById('modal-backup').classList.remove('hidden');
}
function closeBackupModal() {
  document.getElementById('modal-backup').classList.add('hidden');
}

function toggleFormat(fmt) {
  const btn = document.getElementById(`format-${fmt}`);
  const other = fmt === 'csv' ? 'json' : 'csv';
  const otherActive = document.getElementById(`format-${other}`).classList.contains('format-active');
  const active = btn.classList.contains('format-active');
  if (active && !otherActive) return; // toujours garder au moins un format sélectionné
  btn.classList.toggle('format-active');
}

function getSelectedFormats() {
  const formats = [];
  if (document.getElementById('format-csv').classList.contains('format-active')) formats.push('csv');
  if (document.getElementById('format-json').classList.contains('format-active')) formats.push('json');
  return formats;
}

function setActiveFormats(formats) {
  document.getElementById('format-csv').classList.toggle('format-active', formats.includes('csv'));
  document.getElementById('format-json').classList.toggle('format-active', formats.includes('json'));
}

function getSavedFormats() {
  try {
    const saved = JSON.parse(localStorage.getItem('backupFormats'));
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch (e) { /* ancien format éventuel, on retombe sur le défaut */ }
  return ['csv'];
}

async function openBackupSettings() {
  document.getElementById('settings-reminder-days').value = localStorage.getItem('backupReminderDays') || 7;
  document.getElementById('settings-snooze-days').value = localStorage.getItem('backupSnoozeDays') || 1;
  const formats = getSavedFormats();
  setActiveFormats(formats);

  try {
    const handle = await idbGet('backupFolderHandle');
    document.getElementById('backup-folder-label').textContent = handle ? handle.name : 'Aucun dossier choisi';
  } catch (e) {
    document.getElementById('backup-folder-label').textContent = 'Aucun dossier choisi';
  }

  closeBackupModal();
  resetModalPosition('modal-backup-settings');
  document.getElementById('modal-backup-settings').classList.remove('hidden');
}
function closeBackupSettings() {
  document.getElementById('modal-backup-settings').classList.add('hidden');
}

function saveBackupSettings() {
  const reminderDays = Math.max(1, Number(document.getElementById('settings-reminder-days').value) || 7);
  const snoozeDays = Math.max(1, Number(document.getElementById('settings-snooze-days').value) || 1);
  const formats = getSelectedFormats();

  localStorage.setItem('backupReminderDays', reminderDays);
  localStorage.setItem('backupSnoozeDays', snoozeDays);
  localStorage.setItem('backupFormats', JSON.stringify(formats));

  const last = localStorage.getItem('lastBackupDate');
  const base = last ? new Date(last) : new Date();
  const next = new Date(base);
  next.setDate(next.getDate() + reminderDays);
  localStorage.setItem('nextReminderDate', next.toISOString());
  localStorage.removeItem('snoozeUntil');

  updateBackupBadge();
  closeBackupSettings();
  showToast('Enregistrement effectué');
}
