/* NF Performance — gestión de usuarios, sesiones, citas, bonos y noticias.
 * Los datos viven en Supabase. Las reglas (cupos, plazas, bonos, lista de espera, horarios)
 * se comprueban en el servidor (supabase/migrations/002_logic.sql); aquí solo se muestran. */
'use strict';

/* =========================================================================
 * UTILIDADES
 * ========================================================================= */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = (arr, id) => arr.find(x => x.id === id);
const pad = n => String(n).padStart(2, '0');
const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = fromISO(s); d.setDate(d.getDate() + n); return toISO(d); };
const weekday = s => { const w = fromISO(s).getDay(); return w === 0 ? 7 : w; };
const mondayOf = s => addDays(s, 1 - weekday(s));
const todayISO = () => toISO(new Date());
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fromMin = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const startsAt = (date, time) => { const d = fromISO(date); const m = toMin(time); d.setHours(Math.floor(m / 60), m % 60, 0, 0); return d; };
const isPast = (date, time) => startsAt(date, time) < new Date();
const overlaps = (a1, d1, a2, d2) => a1 < a2 + d2 && a2 < a1 + d1;
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const DAYS_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const fmtDate = s => fromISO(s).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtLong = s => fromISO(s).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtStamp = s => new Date(s).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const money = n => Number(n || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const num = (v, def = 0) => { const n = Number(v); return Number.isFinite(n) ? n : def; };
const camel = s => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const cam = row => Object.fromEntries(Object.entries(row).map(([k, v]) => [camel(k), v]));

/* =========================================================================
 * SERVIDOR
 * ========================================================================= */
const sb = window.supabase.createClient(window.NF_CONFIG.supabaseUrl, window.NF_CONFIG.supabaseKey);
let authUser = null;

const ERRORS = {
  COMPLETA: 'La sesión está completa',
  NEEDS_BONO: 'Ya has usado las sesiones de tu plan esa semana',
  'Invalid login credentials': 'Email o contraseña incorrectos',
  'Failed to fetch': 'No hay conexión con el servidor',
};
const errMsg = e => { const m = String(e?.message || e || 'Error'); return ERRORS[m] || m; };
const must = ({ data, error }) => { if (error) throw error; return data; };
async function rpc(name, args = {}) { return must(await sb.rpc(name, args)); }
async function fn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); msg = j.error || msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

/* =========================================================================
 * ESTADO
 * ========================================================================= */
let S = {
  settings: { centerName: 'NF Performance', openHour: 7, closeHour: 22, openDays: [1, 2, 3, 4, 5, 6], cancelHours: 2, onlinePayments: false },
  plans: [], services: [], monitors: [], templates: [], bonoTypes: [], news: [], generatedWeeks: [], sessions: [],
  bookings: [], userBonos: [], appointments: [], busy: [], users: [], waitlist: [], notifications: [],
};
const ui = {
  view: null, week: mondayOf(todayISO()), svcId: null, svcDate: todayISO(), personalDate: todayISO(),
  apptFilter: 'proximas', auth: 'login', hasAdmin: true, ready: false, noAccess: false, bookDay: null,
};

/* Móvil: menú en una barra inferior (más cómodo con una mano). Ordenador: pestañas arriba. */
const MOBILE = matchMedia('(max-width: 760px)');
const isMobile = () => MOBILE.matches;
const TYPING = 'input:not([type=checkbox]):not([type=radio]):not([type=button]), select, textarea';
MOBILE.addEventListener?.('change', () => { if (ui.ready) render(); });

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  book: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M12 13.5v5M9.5 16h5"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6"/>',
  agenda: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 2h6v4H9z"/><path d="m9 13 2 2 4-4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  panel: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 3.5a4 4 0 0 1 0 7.5"/><path d="M22 21a7 7 0 0 0-4.5-6.5"/>',
  dots: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  card: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M2 10h20M6 14h4"/>',
  news: '<path d="M4 22h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8M15 18h-5M10 6h8v4h-8z"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 8v6M9.5 11.5 12 14l2.5-2.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  coach: '<circle cx="10" cy="8" r="4"/><path d="M3 21a7 7 0 0 1 14 0"/><path d="m16 11 2 2 4-4"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
};
const icon = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;

/** Carga desde el servidor todo lo que el usuario puede ver (las reglas RLS filtran lo ajeno). */
async function refresh() {
  const today = todayISO();
  const weeks = [mondayOf(today), ui.week, mondayOf(ui.personalDate)].sort();
  const from = addDays(weeks[0], -28), to = addDays(weeks[weeks.length - 1], 13);
  const q = p => p.then(must);
  const [settings, plans, services, monitors, templates, bonoTypes, news, gw, sessions, bookings, userBonos, appts, busy, profiles, fixed, waitlist, notifs] = await Promise.all([
    q(sb.from('settings').select('*').eq('id', 1).single()),
    q(sb.from('plans').select('*').order('sort').order('name')),
    q(sb.from('services').select('*').order('name')),
    q(sb.from('monitors').select('*').order('name')),
    q(sb.from('templates').select('*')),
    q(sb.from('bono_types').select('*').order('name')),
    q(sb.from('news').select('*').order('pinned', { ascending: false }).order('date', { ascending: false }).limit(40)),
    q(sb.from('generated_weeks').select('monday').gte('monday', from)),
    q(sb.from('sessions').select('*').gte('date', from).lte('date', to)),
    q(sb.from('bookings').select('*, sessions!inner(date)').gte('sessions.date', from).lte('sessions.date', to)),
    q(sb.from('user_bonos').select('*').order('purchased_at', { ascending: false })),
    q(sb.from('appointments').select('*').or(`date.gte.${addDays(today, -60)},paid.eq.false`).order('date')),
    q(sb.rpc('service_busy', { p_from: today, p_to: addDays(today, 120) })),
    q(sb.from('profiles').select('*').order('name')),
    q(sb.from('fixed_slots').select('*').order('weekday').order('time')),
    q(sb.from('waitlist').select('*').order('created_at')),
    q(sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(30)),
  ]);
  S.settings = cam(settings);
  S.plans = plans.map(cam); S.services = services.map(cam); S.monitors = monitors.map(cam);
  S.templates = templates.map(cam); S.bonoTypes = bonoTypes.map(cam); S.news = news.map(cam);
  S.generatedWeeks = gw.map(r => r.monday);
  S.sessions = sessions.map(cam);
  S.bookings = bookings.map(b => { const x = cam(b); delete x.sessions; return x; });
  S.userBonos = userBonos.map(cam); S.appointments = appts.map(cam);
  S.busy = busy.map(r => ({ serviceId: r.service_id, date: r.s_date, time: r.s_time, duration: r.s_duration }));
  const fx = fixed.map(cam);
  S.users = profiles.map(p => ({ ...cam(p), fixedSlots: fx.filter(f => f.userId === p.id) }));
  S.waitlist = waitlist.map(cam); S.notifications = notifs.map(cam);
}

/** Asegura que existen en el servidor las sesiones de las semanas que se van a ver. */
async function ensureWeeks() {
  const need = [...new Set([mondayOf(todayISO()), ui.week, mondayOf(ui.personalDate)])].filter(w => !S.generatedWeeks.includes(w));
  for (const w of need) await rpc('ensure_week', { p_monday: w });
  return need.length > 0;
}

/** Recarga datos y vuelve a pintar. */
async function go() {
  await refresh();
  if (await ensureWeeks()) await refresh();
  render();
}

let busy = false;
/** Ejecuta una acción con aviso de error y recarga. */
async function act(work, okMsg) {
  if (busy) return;
  busy = true; document.body.classList.add('busy');
  try {
    const r = await work();
    if (r !== false) { await go(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); }
  } catch (e) {
    console.error(e); toast(errMsg(e), 'error');
    try { await go(); } catch { /* sin conexión */ }
  } finally { busy = false; document.body.classList.remove('busy'); }
}

/** Intenta una reserva y, si hace falta bono, pregunta antes de gastarlo. */
async function withBonoConfirm(call) {
  try { return await call(false); } catch (e) {
    if (e?.message !== 'NEEDS_BONO') throw e;
    if (!await ask('Ya has usado las sesiones de tu plan esa semana. ¿Quieres gastar 1 uso de tu bono de sesiones?', { ok: 'Gastar 1 uso del bono', cancel: 'No reservar' })) return false;
    return await call(true);
  }
}

/* =========================================================================
 * CONSULTAS (para mostrar; el servidor vuelve a comprobarlo todo)
 * ========================================================================= */
const me = () => byId(S.users, authUser?.id);
const isAdmin = () => me()?.role === 'admin';
const planOf = u => byId(S.plans, u?.planId);
const monitorOf = id => byId(S.monitors, id);
const serviceOf = id => byId(S.services, id);
const userName = id => byId(S.users, id)?.name || '—';
const clients = () => S.users.filter(u => u.role === 'cliente');
const confirmedOf = s => S.bookings.filter(b => b.sessionId === s.id && b.status === 'confirmada');
const scopeLabel = scope => scope === 'entreno' ? 'Sesiones de entreno' : (serviceOf(scope)?.name || 'Servicio eliminado');
const weeklyLabel = p => !p ? 'Sin plan' : (p.weekly == null ? 'Ilimitado' : `${p.weekly} sesiones/semana`);
const unread = () => S.notifications.filter(n => !n.readAt).length;

function weekUsed(userId, monday) {
  const end = addDays(monday, 6);
  return S.bookings.filter(b => {
    if (b.userId !== userId || b.status !== 'confirmada' || b.userBonoId) return false;
    const s = byId(S.sessions, b.sessionId);
    return s && s.date >= monday && s.date <= end && s.status !== 'gratuita';
  }).length;
}
function activeBono(userId, scope, date) {
  return S.userBonos
    .filter(b => b.userId === userId && b.scope === scope && b.remaining > 0 && (!b.expiresAt || b.expiresAt >= date))
    .sort((a, b) => (a.expiresAt || '9999').localeCompare(b.expiresAt || '9999'))[0];
}
function canModify(date, time) {
  if (isAdmin()) return !isPast(date, time);
  return startsAt(date, time) - new Date() >= num(S.settings.cancelHours) * 3600e3;
}
function evalQuota(u, date) {
  const p = planOf(u);
  if (p && p.weekly == null) return { ok: true };
  if (p && weekUsed(u.id, mondayOf(date)) < p.weekly) return { ok: true };
  const bono = activeBono(u.id, 'entreno', date);
  if (bono) return { ok: true, bono };
  return { ok: false, reason: p ? 'Ya has usado las sesiones de tu plan esa semana' : 'Sin plan ni bono de sesiones' };
}
function evalBooking(u, s) {
  if (!u || !u.active) return { ok: false, reason: 'Usuario dado de baja' };
  if (s.status === 'cerrada') return { ok: false, reason: 'Hora cerrada' };
  if (s.kind === 'individual') return { ok: false, reason: 'Entreno individual' };
  if (isPast(s.date, s.time)) return { ok: false, reason: 'Ya ha empezado' };
  if (S.bookings.some(b => b.sessionId === s.id && b.userId === u.id && b.status === 'confirmada')) return { ok: false, reason: 'Ya reservada' };
  if (s.taken >= s.capacity) return { ok: false, reason: 'Completa', full: true };
  if (s.status === 'gratuita') return { ok: true };
  return evalQuota(u, s.date);
}
function freePersonalHours(date) {
  if (!S.settings.openDays.includes(weekday(date))) return [];
  const day = S.sessions.filter(s => s.date === date);
  const out = [];
  for (let m = S.settings.openHour * 60; m + 60 <= S.settings.closeHour * 60; m += 60) {
    if (isPast(date, fromMin(m))) continue;
    if (day.some(s => overlaps(m, 60, toMin(s.time), s.duration))) continue;
    out.push(fromMin(m));
  }
  return out;
}
function freeMonitors(date, time, duration) {
  return S.monitors.filter(mo => !S.sessions.some(s => s.date === date && s.monitorId === mo.id && s.status !== 'cerrada' &&
    overlaps(toMin(time), duration, toMin(s.time), s.duration)));
}
const serviceBusy = (serviceId, date, time, duration) =>
  S.busy.some(a => a.serviceId === serviceId && a.date === date && overlaps(toMin(time), duration, toMin(a.time), a.duration));
function freeServiceSlots(svc, date) {
  if (!svc || !S.settings.openDays.includes(weekday(date))) return [];
  const out = [];
  for (let m = S.settings.openHour * 60; m + svc.duration <= S.settings.closeHour * 60; m += 30) {
    if (isPast(date, fromMin(m)) || serviceBusy(svc.id, date, fromMin(m), svc.duration)) continue;
    out.push(fromMin(m));
  }
  return out;
}

/* =========================================================================
 * INTERFAZ: utilidades
 * ========================================================================= */
function toast(msg, type = '') {
  const el = document.createElement('div');
  el.textContent = msg; if (type) el.className = type;
  const box = $('#toast'), d = $('#modal');
  (d.open ? d : document.body).append(box);
  box.append(el);
  setTimeout(() => el.remove(), 4500);
}
function logoHTML(big = false) {
  return `<img src="assets/logo.png" alt="${esc(S.settings.centerName)}" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="logo-fallback" hidden>NF</span>${big ? '' : '<span class="wordmark"><b>NF</b><span>PERFORMANCE</span></span>'}`;
}
function avatar(m, size = 'md') {
  if (!m) return `<span class="av av-${size}">?</span>`;
  return m.photo ? `<img class="av av-${size}" src="${esc(m.photo)}" alt="${esc(m.name)}">` : `<span class="av av-${size}">${esc(initials(m.name))}</span>`;
}
function planChip(p) {
  return p ? `<span class="plan-chip"><i style="background:${esc(p.color)}"></i>${esc(p.name)}</span>` : '<span class="muted small">Sin plan</span>';
}
function statusBadge(s) {
  if (s.kind === 'individual') return '<span class="badge">Individual</span>';
  if (s.status === 'gratuita') return '<span class="badge free">Gratuita</span>';
  if (s.status === 'cerrada') return '<span class="badge closed">Cerrada</span>';
  return '';
}
function options(list, selected, { empty } = {}) {
  return (empty != null ? `<option value="">${esc(empty)}</option>` : '') +
    list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
}
// Enlaza cada texto con su campo (for/id): el lector de pantalla lo anuncia y pulsar el texto lleva al campo.
let fieldSeq = 0;
function field(label, input, cls = '') {
  const id = `f${++fieldSeq}`;
  return `<div class="field ${cls}"><label for="${id}">${esc(label)}</label>${input.replace(/^<(input|select|textarea)\b/, `<$1 id="${id}"`)}</div>`;
}
function modalHead(title) { return `<div class="modal-head"><h2>${esc(title)}</h2><button class="x" type="button" data-act="close-modal" aria-label="Cerrar">×</button></div>`; }
function openModal(html, cls = '') {
  const d = $('#modal');
  d.className = cls;
  if (!d.open) modalOpener = focusKey(document.activeElement);
  $('.modal-body', d).innerHTML = html; enhanceClickables(d);
  if (!d.open) d.showModal();
}
function closeModal() { const d = $('#modal'); if (d.open) d.close(); }

/** Confirmación propia (sustituye a confirm()): cada botón dice lo que hace y Escape no hace nada.
 *  Devuelve true (ok), 'extra' (tercera opción) o false (volver / Escape). */
function ask(message, { ok = 'Aceptar', cancel = 'Volver', danger = false, extra = null } = {}) {
  const d = $('#ask');
  d.innerHTML = `<form method="dialog" class="modal-body"><p id="ask-msg">${esc(message)}</p><div class="actions">
    <button value="no" class="btn ghost" autofocus>${esc(cancel)}</button>
    ${extra ? `<button value="extra" class="btn ghost">${esc(extra)}</button>` : ''}
    <button value="ok" class="btn ${danger ? 'danger' : ''}">${esc(ok)}</button></div></form>`;
  d.returnValue = '';
  return new Promise(res => {
    d.addEventListener('close', () => res(d.returnValue === 'ok' ? true : d.returnValue === 'extra' ? 'extra' : false), { once: true });
    d.showModal();
  });
}

/** Lo que se abre al pulsar sin ser un botón (tarjetas de sesión, filas): alcanzable con el tabulador y Enter. */
function enhanceClickables(root) {
  root.querySelectorAll('[data-act]:not(button):not(a):not(input):not(select):not(textarea)').forEach(el => {
    el.tabIndex = 0; el.setAttribute('role', 'button');
  });
}

/** Identifica un elemento para volver a enfocarlo después de repintar la pantalla. */
let modalOpener = null;
function focusKey(el) {
  if (!el || el === document.body || !$('#app')?.contains(el)) return null;
  const d = el.dataset || {};
  if (d.act) return ['act', 'id', 'view', 'd', 'v', 'f', 'time', 'kind'].filter(k => d[k] !== undefined).map(k => `[data-${k}="${CSS.escape(d[k])}"]`).join('');
  if (d.filter) return `[data-filter="${CSS.escape(d.filter)}"]`;
  if (el.name) return `[name="${CSS.escape(el.name)}"]`;
  return null;
}
function weekNav() {
  const f = s => fromISO(s).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  return `<div class="weeknav">
    <button class="btn ghost sm" data-act="week" data-d="-7" aria-label="Semana anterior">‹</button>
    <b>${f(ui.week)} – ${f(addDays(ui.week, 6))}</b>
    <button class="btn ghost sm" data-act="week" data-d="7" aria-label="Semana siguiente">›</button>
    <button class="btn ghost sm" data-act="week-today">Hoy</button></div>`;
}
function readImage(file, max = 600) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = reject; img.src = fr.result;
    };
    fr.onerror = reject; fr.readAsDataURL(file);
  });
}
const payable = () => !!S.settings.onlinePayments;

/* =========================================================================
 * INSTALAR LA APP (PWA)
 * ========================================================================= */
let installPrompt = null; // aviso de instalación de Chrome/Edge/Android, guardado para lanzarlo con nuestro botón
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const INSTALL_KEY = 'nf-install-dismissed';
function installDismissed() {
  try { return Date.now() - Number(localStorage.getItem(INSTALL_KEY) || 0) < 30 * 864e5; } catch { return false; }
}
const canInstall = () => !isStandalone() && (installPrompt || isIOS());
function installBanner() {
  if (!canInstall() || installDismissed()) return '';
  return `<div class="card install"><img src="assets/icon-192.png" alt="">
    <div class="grow"><b>Instala la app de NF</b><br><span class="small muted">Tenla en tu ${isIOS() ? 'iPhone' : 'pantalla de inicio'} como una app más, con el logo de NF.</span></div>
    <button class="btn sm" data-act="install">${installPrompt ? 'Instalar' : 'Cómo instalar'}</button>
    <button class="x" data-act="install-later" aria-label="Ahora no">×</button></div>`;
}
function modalInstallIOS() {
  const share = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px"><path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
  openModal(`${modalHead('Instalar en iPhone')}
    <ol class="steps">
      <li>Abre esta página en <b>Safari</b> (no funciona desde Chrome ni desde Instagram).</li>
      <li>Pulsa el botón <b>Compartir</b> ${share} (abajo en el centro de la pantalla).</li>
      <li>Baja y pulsa <b>«Añadir a pantalla de inicio»</b>.</li>
      <li>Pulsa <b>«Añadir»</b>. Ya tienes el icono de NF en tu iPhone.</li>
    </ol>`);
}

/* =========================================================================
 * PANTALLAS DE ACCESO
 * ========================================================================= */
function renderAuth() {
  const box = (title, body) => `<main class="login"><div class="logo-big">${logoHTML(true)}<h1 style="margin-top:.75rem">${esc(S.settings.centerName)}</h1></div>
    <div class="card"><h2>${title}</h2>${body}</div></main>`;
  let html;
  if (!ui.hasAdmin) {
    html = box('Puesta en marcha', `<p class="small muted">Todavía no hay cuenta de administración. Crea la tuya con el código de puesta en marcha que te ha dado quien instaló la app. Solo sirve una vez.</p>
      <form data-form="bootstrap">
        ${field('Código de puesta en marcha', '<input name="code" required autocomplete="off" placeholder="NF-…">')}
        ${field('Tu nombre', '<input name="name" required autocomplete="name">')}
        ${field('Email', '<input name="email" type="email" required autocomplete="email">')}
        ${field('Contraseña (mínimo 8 caracteres)', '<input name="password" type="password" minlength="8" required autocomplete="new-password">')}
        ${field('Repite la contraseña', '<input name="password2" type="password" minlength="8" required autocomplete="new-password">')}
        <div class="actions"><button class="btn">Crear cuenta de administración</button></div></form>`);
  } else if (ui.auth === 'forgot') {
    html = box('Recuperar contraseña', `<p class="small muted">Te enviaremos un email con un enlace para poner una contraseña nueva. Si no te llega, pide a recepción que te la cambien.</p>
      <form data-form="forgot">${field('Email', '<input name="email" type="email" required autocomplete="email">')}
      <div class="actions"><button type="button" class="btn ghost" data-act="auth-view" data-v="login">Volver</button><button class="btn">Enviar enlace</button></div></form>`);
  } else {
    html = box('Entrar', `<form data-form="login">
        ${field('Email', '<input name="email" type="email" required autocomplete="email">')}
        ${field('Contraseña', '<input name="password" type="password" required autocomplete="current-password">')}
        <div class="actions" style="justify-content:space-between"><button type="button" class="linkbtn small" data-act="auth-view" data-v="forgot">He olvidado mi contraseña</button><button class="btn">Entrar</button></div>
      </form><p class="small muted" style="margin-top:1rem">¿No tienes cuenta? Las da de alta el centro.</p>`);
  }
  $('#app').innerHTML = html;
}

function renderNoAccess() {
  $('#app').innerHTML = `<main class="login"><div class="logo-big">${logoHTML(true)}</div><div class="card"><h2>Cuenta no activa</h2>
    <p>Tu cuenta no está dada de alta o está desactivada. Habla con el centro.</p><div class="actions"><button class="btn" data-act="logout">Salir</button></div></div></main>`;
}

/* =========================================================================
 * VISTAS
 * ========================================================================= */
const NAV_ADMIN = [['admin-home', 'Panel'], ['admin-schedule', 'Horario'], ['admin-users', 'Clientes'], ['admin-monitors', 'Monitores'],
  ['admin-appointments', 'Citas'], ['admin-bonos', 'Bonos'], ['admin-news', 'Noticias'], ['admin-settings', 'Ajustes']];
function navClient() {
  const nav = [['home', 'Inicio'], ['book', 'Reservar'], ['services', 'Citas'], ['mine', 'Mi agenda']];
  if (planOf(me())?.individual) nav.push(['personal', 'Entreno personal']);
  nav.push(['bonos', 'Mis bonos'], ['news', 'Noticias']);
  return nav;
}

// Barra inferior del móvil: 5 botones como máximo. Lo que no cabe va en Perfil (clientes) o en «Más» (administración).
const BAR_CLIENT = [['home', 'Inicio', 'home'], ['book', 'Reservar', 'book'], ['services', 'Citas', 'leaf'], ['mine', 'Mi agenda', 'agenda'], ['profile', 'Perfil', 'user']];
const BAR_ADMIN = [['admin-home', 'Panel', 'panel'], ['admin-schedule', 'Horario', 'cal'], ['admin-users', 'Clientes', 'users'], ['admin-appointments', 'Citas', 'leaf'], ['more', 'Más', 'dots']];
// Botón de la barra que se ilumina en cada pantalla
const BAR_OWNER = { personal: 'profile', bonos: 'profile', news: 'profile', 'admin-template': 'admin-schedule',
  'admin-monitors': 'more', 'admin-bonos': 'more', 'admin-news': 'more', 'admin-settings': 'more' };
function bottomBar(admin) {
  const cur = BAR_OWNER[ui.view] || ui.view;
  return `<nav class="bottom-nav" aria-label="Menú principal">${(admin ? BAR_ADMIN : BAR_CLIENT).map(([id, label, ic]) =>
    `<button class="bn" ${id === 'more' ? 'data-act="more"' : `data-act="nav" data-view="${id}"`} ${id === cur ? 'aria-current="page"' : ''}><span class="bn-ic">${icon(ic)}</span><span>${label}</span></button>`).join('')}</nav>`;
}
/** En el móvil, las pantallas que cuelgan de Perfil o de «Más» llevan un botón para volver. */
function backLink() {
  if (!isMobile()) return '';
  if (['bonos', 'news', 'personal'].includes(ui.view)) return `<button class="back" data-act="nav" data-view="profile">${icon('back')}Perfil</button>`;
  if (['admin-monitors', 'admin-bonos', 'admin-news', 'admin-settings'].includes(ui.view)) return `<button class="back" data-act="more">${icon('back')}Más secciones</button>`;
  return '';
}
/** Campanita de avisos dentro de la pantalla (en el móvil no hay cabecera). */
function bellInline() {
  const n = unread();
  return `<button class="bell-m m-only" data-act="notifs" aria-label="Avisos${n ? `: ${n} sin leer` : ''}">${icon('bell')}${n ? `<b>${n}</b>` : ''}</button>`;
}

function render() {
  // Repintar no debe mandar al usuario al principio de la página: se vuelve a enfocar lo que tenía enfocado.
  const key = focusKey(document.activeElement);
  paint();
  enhanceClickables($('#app'));
  if (key && !$('#modal').open && !$('#ask').open) $('#app').querySelector(key)?.focus({ preventScroll: true });
  syncTyping();
}

function paint() {
  if (!authUser) return renderAuth();
  if (ui.noAccess) return renderNoAccess();
  if (!ui.ready) { $('#app').innerHTML = '<div class="loading"><img src="assets/logo.png" alt="">Cargando</div>'; return; }
  const u = me();
  const nav = u.role === 'admin' ? NAV_ADMIN : navClient();
  const hidden = u.role === 'admin' ? ['admin-template'] : ['profile'];
  if (!nav.some(([id]) => id === ui.view) && !hidden.includes(ui.view)) ui.view = nav[0][0];
  const n = unread();
  $('#app').innerHTML = `
    <header class="top">
      <div class="top-inner">
        <div class="brand">${logoHTML()}</div>
        <div class="who">
          <button class="bell" data-act="notifs" aria-label="Avisos${n ? `: ${n} sin leer` : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>${n ? `<b>${n}</b>` : ''}</button>
          <button class="account" data-act="account" aria-label="Mi cuenta: ${esc(u.name)}" title="Mi cuenta"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg><span>${esc(u.name)}</span></button>
          <button class="btn ghost sm" data-act="logout">Salir</button>
        </div>
      </div>
      <nav class="tabs">${nav.map(([id, l]) => `<button class="tab" data-act="nav" data-view="${id}" ${id === ui.view || (id === 'admin-schedule' && ui.view === 'admin-template') ? 'aria-current="page"' : ''}>${esc(l)}</button>`).join('')}</nav>
    </header>
    <main>${backLink()}${VIEWS[ui.view]()}</main>
    ${bottomBar(u.role === 'admin')}`;
}

const VIEWS = {
  /* ---------------- CLIENTE ---------------- */
  home() {
    const u = me(); const p = planOf(u);
    const today = todayISO();
    const used = weekUsed(u.id, mondayOf(today));
    const upcoming = myUpcoming(u).slice(0, 3);
    const bonos = S.userBonos.filter(b => b.userId === u.id && b.remaining > 0 && (!b.expiresAt || b.expiresAt >= today));
    const left = p?.weekly ? Math.max(0, p.weekly - used) : 0;
    const notes = S.notifications.filter(x => !x.readAt).slice(0, 3);
    const tile = (view, ic, label) => `<button class="tile" data-act="nav" data-view="${view}"><span class="tile-ic">${icon(ic)}</span><span>${label}</span></button>`;
    return `${installBanner()}<div class="hello"><div><p class="eyebrow">${esc(fmtLong(today))}</p><h1>Hola, ${esc(u.name.split(' ')[0])}</h1></div>${bellInline()}</div>
    ${notes.length ? `<div class="card" style="margin-bottom:1rem;border-color:var(--brand)"><div class="row spread"><h2 class="h3" style="margin:0">Avisos nuevos</h2><button class="linkbtn small" data-act="notifs">Ver todos</button></div>
      <ul class="list">${notes.map(x => `<li><span class="grow"><b>${esc(x.title)}</b><br><span class="small">${esc(x.body)}</span></span></li>`).join('')}</ul></div>` : ''}
    <div class="grid">
      <div class="hero">
        <div class="row spread"><span class="eyebrow">${p ? `Tu plan · ${esc(p.name)}` : 'Sin plan'}</span><span class="small">Esta semana</span></div>
        <p class="hero-big">${p?.weekly ? `Te quedan <b>${left} de ${p.weekly}</b> sesiones` : p ? `Sesiones <b>sin límite</b>${used ? ` · llevas ${used}` : ''}` : 'Pide en recepción que te asignen un plan o un bono.'}</p>
        ${p?.weekly ? `<div class="bar"><i style="width:${left / p.weekly * 100}%"></i></div>` : ''}
        ${u.fixedSlots.length ? `<p class="small" style="margin:0">Horas fijas: ${u.fixedSlots.map(f => `${DAYS_SHORT[f.weekday - 1]} ${f.time}`).join(', ')}</p>` : ''}
        ${bonos.length ? `<p class="small" style="margin:0">Bonos: ${bonos.map(b => `${esc(b.name)} (${b.remaining})`).join(', ')}</p>` : ''}
        <button class="btn gold" data-act="nav" data-view="book">Reservar sesión ${icon('arrow')}</button>
      </div>
      <div class="card">
        <div class="row spread"><h2 class="h3" style="margin:0">${upcoming.length === 1 ? 'Tu próxima sesión' : 'Tus próximas sesiones'}</h2><button class="linkbtn" data-act="nav" data-view="mine">Ver todas</button></div>
        ${upcoming.length ? `<ul class="nextlist">${upcoming.map(x => { const d = fromISO(x.date); return `<li class="next"><span class="datebox"><span>${DAYS_SHORT[weekday(x.date) - 1]}</span><b>${d.getDate()}</b></span>
          <span class="grow"><b>${esc(x.title)}</b><br><span class="small muted">${x.time}${x.extra ? ' · ' + x.extra : ''}</span><br>${x.badge}</span></li>`; }).join('')}</ul>` : '<p class="muted" style="margin:.6rem 0 0">No tienes nada reservado.</p>'}
      </div>
    </div>
    <div class="tiles">${tile('services', 'leaf', 'Pedir cita de masaje o presoterapia')}${tile('bonos', 'card', 'Mis bonos')}${p?.individual ? tile('personal', 'user', 'Entreno personal') : ''}</div>
    <div class="section"><div class="section-head"><h2>Noticias del centro</h2></div>${newsList(3)}</div>`;
  },

  book() {
    const u = me(); const p = planOf(u);
    const used = weekUsed(u.id, ui.week);
    const today = todayISO();
    let html = `<h1>Reservar sesión</h1>${weekNav()}
      <p class="muted small">${p ? `Plan ${esc(p.name)}: ${p.weekly == null ? 'sin límite semanal' : `${used} de ${p.weekly} sesiones usadas esta semana`}.` : 'No tienes plan: necesitas un bono de sesiones.'}
      Las sesiones <span class="badge free">Gratuita</span> no gastan sesiones. Si una clase está completa, apúntate a la lista de espera: si se libera plaza, te apuntamos y te avisamos.</p>`;
    if (isMobile()) {
      // Móvil: se elige el día en una fila de 7 botones y se ven solo las clases de ese día
      const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(ui.week, i));
      if (!days.includes(ui.bookDay)) ui.bookDay = days.includes(today) ? today : days[0];
      const groupOn = d => S.sessions.filter(s => s.date === d && s.kind === 'grupo').sort((a, b) => a.time.localeCompare(b.time));
      const list = groupOn(ui.bookDay);
      return `${html}<div class="daychips" role="group" aria-label="Elige el día">${days.map((d, i) => `<button class="daychip" data-act="book-day" data-d="${d}" aria-pressed="${d === ui.bookDay}" aria-label="${esc(fmtLong(d))}${groupOn(d).length ? ', hay clases' : ', sin clases'}">
        <span>${DAYS_SHORT[i]}</span><b>${fromISO(d).getDate()}</b><i class="${groupOn(d).length ? 'dot' : ''}"></i></button>`).join('')}</div>
        <p class="small muted">El punto dorado indica que ese día hay clases.</p>
        <h2 class="h3 dayhead">${esc(fmtLong(ui.bookDay))}</h2>
        ${list.map(s => sessionCardClient(s, u)).join('') || '<p class="muted">No hay clases este día.</p>'}`;
    }
    html += '<div class="week">';
    for (let i = 0; i < 7; i++) {
      const date = addDays(ui.week, i);
      const list = S.sessions.filter(s => s.date === date && s.kind === 'grupo').sort((a, b) => a.time.localeCompare(b.time));
      html += `<section class="day ${date === today ? 'today' : ''}"><h2 class="h3">${fmtDate(date)}</h2>${list.map(s => sessionCardClient(s, u)).join('') || '<div class="empty">Sin sesiones</div>'}</section>`;
    }
    return html + '</div>';
  },

  mine() {
    const u = me();
    const items = myUpcoming(u, true);
    const waits = S.waitlist.filter(w => w.userId === u.id).map(w => byId(S.sessions, w.sessionId)).filter(s => s && !isPast(s.date, s.time));
    const now = new Date();
    const past = S.bookings.filter(b => b.userId === u.id && b.status === 'confirmada')
      .map(b => byId(S.sessions, b.sessionId)).filter(s => s && startsAt(s.date, s.time) < now)
      .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).slice(0, 10);
    return `<h1>Mi agenda</h1>
      <p class="muted small">Tus <b>horas fijas</b> se reservan solas cada semana. Si un día no puedes venir, <b>desbloquéala</b>: la plaza queda libre para otra persona y recuperas esa sesión para usarla otro día de la misma semana.
      ${num(S.settings.cancelHours) ? `Se puede cancelar o desbloquear hasta ${num(S.settings.cancelHours)} h antes.` : ''}</p>
      <div class="card">${items.length ? `<ul class="list">${items.map(x => `<li><span class="grow"><b>${esc(x.title)}</b> ${x.badge}<br><span class="small muted">${fmtLong(x.date)} · ${x.time}${x.extra ? ' · ' + x.extra : ''}</span></span>${x.actions}</li>`).join('')}</ul>` : '<p class="muted">No tienes reservas próximas.</p>'}</div>
      ${waits.length ? `<div class="section"><h2>En lista de espera</h2><div class="card"><ul class="list">${waits.map(s => `<li><span class="grow"><b>${esc(s.title)}</b><br><span class="small muted">${fmtLong(s.date)} · ${s.time}</span></span>
        <button class="btn ghost sm" data-act="leave-wait" data-id="${s.id}">Salir de la lista</button></li>`).join('')}</ul></div></div>` : ''}
      ${past.length ? `<div class="section"><h2>Historial reciente</h2><div class="card"><ul class="list">${past.map(s => `<li><span class="grow">${esc(s.title)}<br><span class="small muted">${fmtDate(s.date)} · ${s.time}</span></span></li>`).join('')}</ul></div></div>` : ''}`;
  },

  services() {
    const u = me();
    const svc = serviceOf(ui.svcId) || S.services[0];
    if (!svc) return '<h1>Citas</h1><p class="muted">No hay servicios configurados.</p>';
    ui.svcId = svc.id;
    if (ui.svcDate < todayISO()) ui.svcDate = todayISO();
    const slots = freeServiceSlots(svc, ui.svcDate);
    const bono = activeBono(u.id, svc.id, ui.svcDate);
    return `<h1>Pedir cita</h1>
      <div class="choice">${S.services.map(s => `<button class="card" data-act="svc-pick" data-id="${s.id}" aria-pressed="${s.id === svc.id}">
        <b>${esc(s.name)}</b><div class="price">${money(s.price)}</div><span class="small muted">${s.duration} min por sesión</span></button>`).join('')}</div>
      <div class="card">
        <div class="fields">${field('Día', `<input type="date" data-change="svc-date" min="${todayISO()}" value="${ui.svcDate}">`)}</div>
        ${bono ? `<p class="small"><span class="badge ok">Bono</span> Tienes ${bono.remaining} uso(s) en "${esc(bono.name)}".</p>` : ''}
        <h2 class="h3">Horas libres · ${fmtLong(ui.svcDate)}</h2>
        ${slots.length ? `<div class="slots">${slots.map(t => `<button class="btn ghost sm" data-act="svc-slot" data-time="${t}">${t}</button>`).join('')}</div>` : '<p class="muted">No quedan huecos este día (o el centro está cerrado).</p>'}
      </div>`;
  },

  personal() {
    const u = me(); const p = planOf(u);
    if (!p?.individual) return '<p>Tu plan no incluye entreno personal.</p>';
    if (ui.personalDate < todayISO()) ui.personalDate = todayISO();
    const hours = freePersonalHours(ui.personalDate);
    const q = evalQuota(u, ui.personalDate);
    return `<h1>Entreno personal</h1>
      <p class="muted small">Como cliente ${esc(p.name)} puedes reservar un entrenamiento individual en cualquier hora libre, fuera de las clases programadas.</p>
      <div class="card">
        <div class="fields">${field('Día', `<input type="date" data-change="personal-date" min="${todayISO()}" value="${ui.personalDate}">`)}</div>
        ${q.ok ? '' : `<p class="badge warn">${esc(q.reason)}</p>`}
        <h2 class="h3">Horas libres · ${fmtLong(ui.personalDate)}</h2>
        ${hours.length ? `<div class="slots">${hours.map(t => `<button class="btn ghost sm" data-act="personal-slot" data-time="${t}" ${q.ok ? '' : 'disabled'}>${t}</button>`).join('')}</div>` : '<p class="muted">No hay horas libres este día.</p>'}
      </div>`;
  },

  bonos() {
    const u = me();
    const mine = S.userBonos.filter(b => b.userId === u.id);
    return `<h1>Mis bonos</h1>
      ${mine.length ? `<div class="grid">${mine.map(b => bonoCard(b, true)).join('')}</div>` : '<p class="muted">No tienes bonos.</p>'}
      <div class="section"><h2>Bonos disponibles</h2><p class="muted small">${payable() ? 'Puedes comprarlos aquí con tarjeta o en recepción.' : 'Pídelos en recepción.'}</p>
      <div class="grid">${S.bonoTypes.map(t => `<div class="card"><b>${esc(t.name)}</b><div class="price">${money(t.price)}</div><span class="small muted">${t.uses} × ${esc(scopeLabel(t.scope))}${t.validityDays ? ` · válido ${t.validityDays} días` : ''}</span>
        ${payable() && t.price > 0 ? `<div class="row" style="margin-top:.6rem"><button class="btn sm" data-act="pay" data-kind="bono" data-id="${t.id}">Comprar online</button></div>` : ''}</div>`).join('') || '<p class="muted">El centro todavía no ha creado bonos.</p>'}</div></div>`;
  },

  news() { return `<h1>Mural de noticias</h1>${newsList()}`; },

  /** Perfil (móvil): lo que no cabe en la barra inferior. */
  profile() {
    const u = me(); const p = planOf(u); const n = unread();
    const active = S.userBonos.filter(b => b.userId === u.id && b.remaining > 0 && (!b.expiresAt || b.expiresAt >= todayISO()));
    const row = (attrs, ic, label, extra = '') => `<li><button class="prow" ${attrs}><span class="tile-ic">${icon(ic)}</span><span class="grow">${label}</span>${extra}${icon('chevron')}</button></li>`;
    return `<div class="profile-head"><span class="avatar-xl" aria-hidden="true">${esc(initials(u.name))}</span><div><h1>${esc(u.name)}</h1>${p ? planChip(p) : '<span class="small muted">Sin plan</span>'}</div></div>
      <ul class="plist">
        ${row('data-act="nav" data-view="bonos"', 'card', 'Mis bonos', `<span class="small muted">${active.length ? `${active.length} activo${active.length > 1 ? 's' : ''}` : 'Ninguno activo'}</span>`)}
        ${p?.individual ? row('data-act="nav" data-view="personal"', 'user', 'Entreno personal') : ''}
        ${row('data-act="nav" data-view="news"', 'news', 'Noticias del centro')}
        ${row('data-act="notifs"', 'bell', 'Avisos', n ? `<span class="count" aria-label="${n} sin leer">${n}</span>` : '')}
        ${row('data-act="account"', 'lock', 'Cambiar contraseña')}
        ${canInstall() ? row('data-act="install"', 'phone', 'Instalar la app en el móvil') : ''}
      </ul>
      <button class="btn danger block" data-act="logout">Cerrar sesión</button>
      <p class="small muted center" style="margin-top:1rem">¿Dudas con tu plan o tus bonos? Pregunta en recepción.</p>`;
  },

  /* ---------------- ADMINISTRACIÓN ---------------- */
  'admin-home'() {
    const today = todayISO();
    const sessions = S.sessions.filter(s => s.date === today).sort((a, b) => a.time.localeCompare(b.time));
    const appts = S.appointments.filter(a => a.date === today && a.status === 'confirmada').sort((a, b) => a.time.localeCompare(b.time));
    const pending = S.appointments.filter(a => a.status === 'confirmada' && !a.paid && !a.userBonoId);
    const pendingBonos = S.userBonos.filter(b => !b.paid);
    const debt = pending.reduce((t, a) => t + num(a.price), 0) + pendingBonos.reduce((t, b) => t + num(b.price), 0);
    const setup = !S.templates.length || !S.monitors.length || !clients().length;
    return `${installBanner()}<div class="hello"><div><p class="eyebrow">${esc(fmtLong(today))}</p><h1>Panel</h1></div>${bellInline()}</div>
      <div class="quick"><button class="btn gold" data-act="new-session">${icon('plus')}Nueva sesión</button><button class="btn ghost" data-act="edit-user">${icon('users')}Alta de cliente</button></div>
      ${setup ? `<div class="notice"><b>Primeros pasos:</b> ${!S.monitors.length ? '1) añade los <button class="linkbtn" data-act="nav" data-view="admin-monitors">monitores</button> con su foto; ' : ''}${!S.templates.length ? '2) crea el <button class="linkbtn" data-act="nav" data-view="admin-template">horario semanal</button>; ' : ''}${!clients().length ? '3) da de alta a los <button class="linkbtn" data-act="nav" data-view="admin-users">clientes</button> con su plan y sus horas fijas.' : ''}</div>` : ''}
      <div class="stats">
        <div class="stat"><b>${clients().filter(u => u.active).length}</b><span>Clientes activos</span></div>
        <div class="stat"><b>${sessions.filter(s => s.status !== 'cerrada').length}</b><span>Sesiones hoy</span></div>
        <div class="stat"><b>${sessions.reduce((t, s) => t + s.taken, 0)}</b><span>Reservas hoy</span></div>
        <div class="stat"><b>${money(debt)}</b><span>Pendiente de cobro</span></div>
      </div>
      <div class="grid">
        <div class="card"><h2 class="h3">Sesiones de hoy</h2>${sessions.length ? `<ul class="list">${sessions.map(s => `<li data-act="edit-session" data-id="${s.id}" style="cursor:pointer">
          <b style="width:3.2rem">${s.time}</b><span class="grow">${esc(s.title)} ${statusBadge(s)}<br><span class="small muted">${confirmedOf(s).map(b => esc(userName(b.userId))).join(', ') || 'Sin reservas'}</span></span>
          <span class="small muted">${s.taken}/${s.capacity}${s.waiting ? ` · ${s.waiting} en espera` : ''}</span></li>`).join('')}</ul>` : '<p class="muted">No hay sesiones hoy.</p>'}</div>
        <div class="card"><h2 class="h3">Citas de hoy</h2>${appts.length ? `<ul class="list">${appts.map(a => `<li><b style="width:3.2rem">${a.time}</b><span class="grow">${esc(a.serviceName)}<br><span class="small muted">${esc(userName(a.userId))}</span></span>${payBadge(a)}</li>`).join('')}</ul>` : '<p class="muted">No hay citas hoy.</p>'}</div>
      </div>`;
  },

  'admin-schedule'() {
    const today = todayISO();
    let html = `<div class="section-head"><h1 style="margin:0">Horario</h1>
      <div class="row"><button class="btn ghost sm" data-act="nav" data-view="admin-template">Horario semanal fijo</button><button class="btn sm" data-act="new-session">Nueva sesión puntual</button></div></div>
      ${weekNav()}<p class="muted small">Pulsa una sesión para cambiar monitor, plazas, marcarla como <span class="badge free">Gratuita</span> o <span class="badge">Cerrada</span>, o gestionar asistentes. Los clientes afectados reciben un aviso.</p><div class="week">`;
    for (let i = 0; i < 7; i++) {
      const date = addDays(ui.week, i);
      const list = S.sessions.filter(s => s.date === date).sort((a, b) => a.time.localeCompare(b.time));
      html += `<section class="day ${date === today ? 'today' : ''}"><h2 class="h3">${fmtDate(date)}</h2>${list.map(s => {
        const mon = monitorOf(s.monitorId);
        const who = s.kind === 'individual' ? confirmedOf(s).map(b => esc(userName(b.userId))).join(', ') : `${s.taken}/${s.capacity} plazas${s.waiting ? ` · ${s.waiting} en espera` : ''}`;
        return `<div class="session clickable st-${s.status} k-${s.kind}" data-act="edit-session" data-id="${s.id}">
          <div class="s-time">${s.time}<small>${s.duration}'</small></div>
          <div><div class="s-title">${esc(s.title)} ${statusBadge(s)}</div>
          <div class="s-mon">${avatar(mon, 'sm')} ${esc(mon?.name || 'Sin monitor')}</div>
          <div class="s-occ">${who}</div>${s.kind === 'grupo' ? `<div class="bar"><i style="width:${Math.min(100, s.taken / s.capacity * 100)}%"></i></div>` : ''}</div></div>`;
      }).join('') || '<div class="empty">Sin sesiones</div>'}</section>`;
    }
    return html + '</div>';
  },

  'admin-template'() {
    const rows = [...S.templates].sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time));
    return `<div class="section-head"><h1 style="margin:0">Horario semanal fijo</h1>
      <div class="row"><button class="btn ghost sm" data-act="nav" data-view="admin-schedule">← Volver al horario</button><button class="btn sm" data-act="edit-template">Añadir clase</button></div></div>
      <p class="muted small">Estas clases se repiten todas las semanas. Los cambios se aplican a las sesiones futuras.</p>
      <div class="table-wrap" tabindex="0"><table><thead><tr><th>Día</th><th>Hora</th><th>Clase</th><th>Monitor</th><th>Plazas</th><th>Fijos</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>
      ${rows.map(t => {
        const fixed = S.users.filter(u => u.active && u.fixedSlots.some(f => f.weekday === t.weekday && f.time === t.time)).length;
        return `<tr><td>${DAYS[t.weekday - 1]}</td><td>${t.time}</td><td>${esc(t.title)}</td><td>${esc(monitorOf(t.monitorId)?.name || '—')}</td><td class="num">${t.capacity}</td><td class="num">${fixed}</td>
        <td><button class="btn ghost sm" data-act="edit-template" data-id="${t.id}">Editar</button></td></tr>`;
      }).join('') || '<tr><td colspan="7" class="muted">Todavía no hay clases. Pulsa «Añadir clase».</td></tr>'}</tbody></table></div>`;
  },

  'admin-users'() {
    const list = [...S.users].sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'admin' ? -1 : 1));
    return `<div class="section-head"><h1 style="margin:0">Clientes</h1><button class="btn sm" data-act="edit-user">Alta de cliente</button></div>
      <div class="field"><input type="search" aria-label="Buscar usuarios" placeholder="Buscar por nombre, email o teléfono…" data-filter="users"></div>
      <div class="table-wrap" tabindex="0"><table><thead><tr><th>Nombre</th><th>Plan</th><th>Horas fijas</th><th>Bonos</th><th>Estado</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>
      ${list.map(u => {
        const bonos = S.userBonos.filter(b => b.userId === u.id && b.remaining > 0 && (!b.expiresAt || b.expiresAt >= todayISO()));
        return `<tr data-search="${esc((u.name + ' ' + u.email + ' ' + u.phone).toLowerCase())}">
          <td><b>${esc(u.name)}</b>${u.role === 'admin' ? ' <span class="badge">Admin</span>' : ''}<br><span class="small muted">${esc(u.email || u.phone || '')}</span></td>
          <td>${u.role === 'admin' ? '—' : planChip(planOf(u))}</td>
          <td class="small">${u.fixedSlots.map(f => `${DAYS_SHORT[f.weekday - 1]} ${f.time}`).join(', ') || '—'}</td>
          <td class="small">${bonos.map(b => `${esc(b.name)} (${b.remaining})`).join('<br>') || '—'}</td>
          <td>${u.active ? '<span class="badge ok">Activo</span>' : '<span class="badge">Baja</span>'}</td>
          <td><button class="btn ghost sm" data-act="edit-user" data-id="${u.id}">Editar</button></td></tr>`;
      }).join('')}</tbody></table></div>`;
  },

  'admin-monitors'() {
    return `<div class="section-head"><h1 style="margin:0">Monitores</h1><button class="btn sm" data-act="edit-monitor">Añadir monitor</button></div>
      <p class="muted small">La foto del monitor aparece en cada clase que imparte.</p>
      <div class="grid">${S.monitors.map(m => `<div class="card monitor">${avatar(m, 'lg')}<b>${esc(m.name)}</b><p class="small muted">${esc(m.specialty || '')}</p>
        <button class="btn ghost sm" data-act="edit-monitor" data-id="${m.id}">Editar</button></div>`).join('') || '<p class="muted">No hay monitores.</p>'}</div>`;
  },

  'admin-appointments'() {
    const today = todayISO();
    const f = ui.apptFilter;
    let list = S.appointments.filter(a => a.status === 'confirmada');
    if (f === 'proximas') list = list.filter(a => a.date >= today).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    if (f === 'pasadas') list = list.filter(a => a.date < today).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    if (f === 'pendientes') list = list.filter(a => !a.paid && !a.userBonoId).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const tab = (id, l) => `<button class="btn sm ${f === id ? '' : 'ghost'}" data-act="appt-filter" data-f="${id}">${l}</button>`;
    return `<div class="section-head"><h1 style="margin:0">Citas</h1><button class="btn sm" data-act="admin-new-appt">Nueva cita</button></div>
      <div class="row" style="margin-bottom:1rem">${tab('proximas', 'Próximas')}${tab('pendientes', 'Pendientes de cobro')}${tab('pasadas', 'Pasadas (60 días)')}</div>
      <div class="table-wrap" tabindex="0"><table><thead><tr><th>Fecha</th><th>Hora</th><th>Servicio</th><th>Cliente</th><th>Importe</th><th>Pago</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>
      ${list.map(a => `<tr><td>${fmtDate(a.date)}</td><td>${a.time}</td><td>${esc(a.serviceName)}</td><td>${esc(userName(a.userId))}</td>
        <td class="num">${a.userBonoId ? '—' : money(a.price)}</td><td>${payBadge(a)}</td>
        <td class="row">${!a.paid && !a.userBonoId ? `<button class="btn sm" data-act="appt-paid" data-id="${a.id}">Cobrado</button>` : ''}
        ${!isPast(a.date, a.time) ? `<button class="btn ghost sm" data-act="appt-cancel" data-id="${a.id}">Cancelar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No hay citas.</td></tr>'}
      </tbody></table></div>`;
  },

  'admin-bonos'() {
    return `<div class="section-head"><h1 style="margin:0">Bonos</h1><button class="btn sm" data-act="edit-bonotype">Nuevo tipo de bono</button></div>
      <p class="muted small">Un bono es un paquete de usos: de quiromasaje, de presoterapia o de sesiones de entreno extra (se gastan cuando el cliente supera su cupo semanal o no tiene plan). Para venderlo, entra en el usuario${payable() ? '; los clientes también pueden comprarlo online' : ''}.</p>
      <div class="table-wrap" tabindex="0"><table><thead><tr><th>Bono</th><th>Para</th><th>Usos</th><th>Precio</th><th>Validez</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>
      ${S.bonoTypes.map(t => `<tr><td><b>${esc(t.name)}</b></td><td>${esc(scopeLabel(t.scope))}</td><td class="num">${t.uses}</td><td class="num">${money(t.price)}</td>
        <td>${t.validityDays ? `${t.validityDays} días` : 'Sin caducidad'}</td><td><button class="btn ghost sm" data-act="edit-bonotype" data-id="${t.id}">Editar</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No hay tipos de bono.</td></tr>'}
      </tbody></table></div>
      <div class="section"><h2>Bonos vendidos</h2>
      <div class="table-wrap" tabindex="0"><table><thead><tr><th>Cliente</th><th>Bono</th><th>Quedan</th><th>Caduca</th><th>Pago</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>
      ${S.userBonos.map(b => `<tr><td>${esc(userName(b.userId))}</td><td>${esc(b.name)}</td><td class="num">${b.remaining}/${b.total}</td>
        <td>${b.expiresAt ? (b.expiresAt < todayISO() ? '<span class="badge bad">Caducado</span>' : fmtDate(b.expiresAt)) : '—'}</td>
        <td>${b.paid ? '<span class="badge ok">Pagado</span>' : `<span class="badge warn">Pendiente ${money(b.price)}</span>`}</td>
        <td>${b.paid ? '' : `<button class="btn sm" data-act="bono-paid" data-id="${b.id}">Cobrado</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Todavía no se ha vendido ningún bono.</td></tr>'}
      </tbody></table></div></div>`;
  },

  'admin-news'() {
    return `<div class="section-head"><h1 style="margin:0">Mural de noticias</h1><button class="btn sm" data-act="edit-news">Publicar noticia</button></div>${newsList(null, true)}`;
  },

  'admin-settings'() {
    const st = S.settings;
    return `<h1>Ajustes</h1>
      <form class="card" data-form="settings">
        <div class="fields">
          ${field('Nombre del centro', `<input name="centerName" required value="${esc(st.centerName)}">`)}
          ${field('Abre a las (h)', `<input name="openHour" type="number" min="0" max="23" required value="${st.openHour}">`)}
          ${field('Cierra a las (h)', `<input name="closeHour" type="number" min="1" max="24" required value="${st.closeHour}">`)}
          ${field('Antelación mínima para cancelar (h)', `<input name="cancelHours" type="number" min="0" max="72" required value="${st.cancelHours}">`)}
        </div>
        <fieldset class="group"><legend>Días de apertura</legend><div class="row">${DAYS.map((d, i) => `<label class="check"><input type="checkbox" name="openDays" value="${i + 1}" ${st.openDays.includes(i + 1) ? 'checked' : ''}>${d}</label>`).join('')}</div></fieldset>
        <label class="check" style="margin-top:1rem"><input type="checkbox" name="onlinePayments" ${st.onlinePayments ? 'checked' : ''}> Activar pago online con tarjeta (Stripe)</label>
        <p class="small muted">Actívalo solo cuando Stripe esté configurado (ver README). Si no, los clientes verán un error al pagar.</p>
        <div class="actions"><button class="btn">Guardar ajustes</button></div>
      </form>
      <div class="section"><div class="section-head"><h2>Planes</h2><button class="btn sm" data-act="edit-plan">Nuevo plan</button></div>
      <div class="table-wrap" tabindex="0"><table><thead><tr><th>Plan</th><th>Sesiones/semana</th><th>Entreno personal</th><th>Clientes</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>
      ${S.plans.map(p => `<tr><td>${planChip(p)}</td><td>${p.weekly == null ? 'Ilimitado' : p.weekly}</td><td>${p.individual ? 'Sí' : 'No'}</td>
        <td class="num">${S.users.filter(u => u.planId === p.id).length}</td><td><button class="btn ghost sm" data-act="edit-plan" data-id="${p.id}">Editar</button></td></tr>`).join('')}
      </tbody></table></div></div>
      <div class="section"><div class="section-head"><h2>Servicios</h2><button class="btn sm" data-act="edit-service">Nuevo servicio</button></div>
      <div class="table-wrap" tabindex="0"><table><thead><tr><th>Servicio</th><th>Precio</th><th>Duración</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>
      ${S.services.map(s => `<tr><td>${esc(s.name)}</td><td class="num">${money(s.price)}</td><td>${s.duration} min</td><td><button class="btn ghost sm" data-act="edit-service" data-id="${s.id}">Editar</button></td></tr>`).join('')}
      </tbody></table></div></div>`;
  },
};

/* ---------- piezas reutilizadas ---------- */
function sessionCardClient(s, u) {
  const mon = monitorOf(s.monitorId);
  const mine = S.bookings.find(b => b.sessionId === s.id && b.userId === u.id && (b.status === 'confirmada' || b.status === 'liberada'));
  const waiting = S.waitlist.some(w => w.sessionId === s.id && w.userId === u.id);
  let act = '';
  if (mine?.status === 'confirmada') {
    act = `<span class="badge ok">${mine.source === 'fijo' ? 'Tu hora fija' : 'Reservada'}</span>${mine.userBonoId ? '<span class="badge">con bono</span>' : ''}`;
    if (canModify(s.date, s.time)) act += `<button class="btn ghost sm" data-act="release" data-id="${mine.id}" data-fixed="${mine.source === 'fijo' ? 1 : ''}">${mine.source === 'fijo' ? 'Desbloquear' : 'Cancelar'}</button>`;
  } else if (waiting) {
    act = `<span class="badge warn">En lista de espera</span><button class="btn ghost sm" data-act="leave-wait" data-id="${s.id}">Salir</button>`;
  } else {
    const ev = evalBooking(u, s);
    if (mine?.status === 'liberada') act = '<span class="badge warn">Desbloqueada</span>';
    if (ev.ok) act += `<button class="btn sm" data-act="book" data-id="${s.id}">${mine ? 'Volver a bloquear' : 'Reservar'}</button>${ev.bono ? '<span class="small muted">gasta 1 del bono</span>' : ''}`;
    else if (ev.full) act += `<button class="btn ghost sm" data-act="join-wait" data-id="${s.id}">Lista de espera</button>${s.waiting ? `<span class="small muted">${s.waiting} esperando</span>` : ''}`;
    else if (s.status !== 'cerrada') act += `<span class="small muted">${esc(ev.reason)}</span>`;
  }
  return `<article class="session st-${s.status}">
    <div class="s-time">${s.time}<small>${s.duration}'</small></div>
    <div><div class="s-title">${esc(s.title)} ${statusBadge(s)}</div>
      <div class="s-mon">${avatar(mon, 'sm')} ${esc(mon?.name || 'Monitor por confirmar')}</div>
      ${s.status === 'cerrada' ? '' : `<div class="s-occ">${Math.max(0, s.capacity - s.taken)} plazas libres de ${s.capacity}</div>`}</div>
    <div class="s-act">${act}</div></article>`;
}

function myUpcoming(u, withActions = false) {
  const now = new Date();
  const out = [];
  for (const b of S.bookings) {
    if (b.userId !== u.id || !['confirmada', 'liberada'].includes(b.status)) continue;
    const s = byId(S.sessions, b.sessionId);
    if (!s || startsAt(s.date, s.time) < now) continue;
    if (b.status === 'liberada' && !withActions) continue;
    const mon = monitorOf(s.monitorId);
    let badge = b.status === 'liberada' ? '<span class="badge warn">Desbloqueada</span>' : b.source === 'fijo' ? '<span class="badge ok">Fija</span>' : s.kind === 'individual' ? '<span class="badge">Personal</span>' : '';
    if (s.status === 'gratuita') badge += ' <span class="badge free">Gratuita</span>';
    let actions = '';
    if (withActions && canModify(s.date, s.time)) {
      if (b.status === 'confirmada') actions = `<button class="btn ghost sm" data-act="release" data-id="${b.id}" data-fixed="${b.source === 'fijo' ? 1 : ''}">${b.source === 'fijo' ? 'Desbloquear' : 'Cancelar'}</button>`;
      else if (evalBooking(u, s).ok) actions = `<button class="btn sm" data-act="book" data-id="${s.id}">Volver a bloquear</button>`;
    }
    out.push({ date: s.date, time: s.time, title: s.title, badge, actions, extra: mon ? `con ${esc(mon.name)}` : '' });
  }
  for (const a of S.appointments) {
    if (a.userId !== u.id || a.status !== 'confirmada' || startsAt(a.date, a.time) < now) continue;
    let actions = '';
    if (withActions && payable() && !a.paid && !a.userBonoId) actions += `<button class="btn sm" data-act="pay" data-kind="appointment" data-id="${a.id}">Pagar ${money(a.price)}</button>`;
    if (withActions && canModify(a.date, a.time) && (!a.paid || a.userBonoId)) actions += `<button class="btn ghost sm" data-act="appt-cancel" data-id="${a.id}">Cancelar</button>`;
    out.push({ date: a.date, time: a.time, title: a.serviceName, badge: payBadge(a), actions, extra: `${a.duration} min` });
  }
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

function payBadge(a) {
  if (a.userBonoId) return '<span class="badge ok">Bono</span>';
  return a.paid ? '<span class="badge ok">Pagado</span>' : `<span class="badge warn">Pendiente ${money(a.price)}</span>`;
}

function bonoCard(b, own = false) {
  const expired = b.expiresAt && b.expiresAt < todayISO();
  return `<div class="card"><div class="row spread"><b>${esc(b.name)}</b>${expired ? '<span class="badge bad">Caducado</span>' : b.remaining ? '<span class="badge ok">Activo</span>' : '<span class="badge">Agotado</span>'}</div>
    <div class="price">${b.remaining} <span class="small muted">de ${b.total}</span></div>
    <span class="small muted">${esc(scopeLabel(b.scope))}${b.expiresAt ? ` · caduca ${fmtDate(b.expiresAt)}` : ''}</span>
    <div class="bar"><i style="width:${b.total ? b.remaining / b.total * 100 : 0}%"></i></div>
    ${!b.paid ? `<div class="row" style="margin-top:.6rem"><span class="badge warn">Pendiente de pago ${money(b.price)}</span>${own && payable() ? `<button class="btn sm" data-act="pay" data-kind="user_bono" data-id="${b.id}">Pagar</button>` : ''}</div>` : ''}</div>`;
}

function newsList(limit, admin = false) {
  let list = [...S.news].sort((a, b) => (b.pinned - a.pinned) || b.date.localeCompare(a.date));
  if (limit) list = list.slice(0, limit);
  if (!list.length) return '<p class="muted">Todavía no hay noticias.</p>';
  return `<div class="news">${list.map(n => `<article class="${n.pinned ? 'pinned' : ''}">${n.image ? `<img src="${esc(n.image)}" alt="">` : ''}
    <div class="nbody"><div class="row spread"><${limit ? 'h3' : 'h2 class="h3"'} style="margin:0">${esc(n.title)}</${limit ? 'h3' : 'h2'}>${n.pinned ? '<span class="badge">Fijada</span>' : ''}</div>
    <p class="small muted" style="margin:.2rem 0 .6rem">${fmtLong(n.date)}</p><p>${esc(n.body)}</p>
    ${admin ? `<button class="btn ghost sm" data-act="edit-news" data-id="${n.id}">Editar</button>` : ''}</div></article>`).join('')}</div>`;
}

/* =========================================================================
 * MODALES
 * ========================================================================= */
const monitorOptions = (sel, list = S.monitors) => options(list.map(m => [m.id, m.name]), sel, { empty: 'Sin monitor' });
const STATUS_OPTS = [['normal', 'Normal (cuenta en el plan)'], ['gratuita', 'Gratuita (no gasta sesión)'], ['cerrada', 'Cerrada (no se puede reservar)']];

function modalSession(id) {
  const s = byId(S.sessions, id);
  const v = s || { date: ui.week < todayISO() ? todayISO() : ui.week, time: '10:00', duration: 60, title: '', monitorId: '', capacity: 8, status: 'normal', kind: 'grupo' };
  const attendees = s ? confirmedOf(s) : [];
  const freed = s ? S.bookings.filter(b => b.sessionId === s.id && b.status === 'liberada') : [];
  const waits = s ? S.waitlist.filter(w => w.sessionId === s.id) : [];
  const candidates = clients().filter(u => u.active && !attendees.some(b => b.userId === u.id));
  openModal(`${modalHead(s ? `${v.title} · ${fmtDate(v.date)}` : 'Nueva sesión puntual')}
    <form data-form="session" data-id="${s?.id || ''}">
      <div class="fields">
        ${field('Clase', `<input name="title" required value="${esc(v.title)}" placeholder="Funcional, HIIT…">`)}
        ${field('Día', `<input name="date" type="date" required value="${v.date}">`)}
        ${field('Hora', `<input name="time" type="time" step="900" required value="${v.time}">`)}
        ${field('Duración (min)', `<input name="duration" type="number" min="15" step="5" required value="${v.duration}">`)}
        ${field('Monitor', `<select name="monitorId">${monitorOptions(v.monitorId)}</select>`)}
        ${v.kind === 'grupo' ? field('Plazas', `<input name="capacity" type="number" min="1" required value="${v.capacity}">`) : ''}
      </div>
      ${v.kind === 'grupo' ? field('Tipo de hora', `<select name="status">${options(STATUS_OPTS, v.status)}</select>`) : ''}
      <div class="actions">${s ? `<button type="button" class="btn danger" data-act="delete-session" data-id="${s.id}">Eliminar sesión</button>` : ''}<button class="btn">Guardar</button></div>
    </form>
    ${s && s.kind === 'grupo' ? `<h3 style="margin-top:1.25rem">Asistentes (${attendees.length}/${s.capacity})</h3>
      <ul class="list">${attendees.map(b => `<li><span class="grow">${esc(userName(b.userId))} ${b.source === 'fijo' ? '<span class="badge ok">Fija</span>' : ''}${b.userBonoId ? '<span class="badge">Bono</span>' : ''}</span>
        ${!isPast(s.date, s.time) ? `<button class="btn ghost sm" data-act="admin-release" data-id="${b.id}" data-session="${s.id}">Quitar</button>` : ''}</li>`).join('') || '<li class="muted">Nadie apuntado.</li>'}</ul>
      ${freed.length ? `<p class="small muted">Desbloqueada por: ${freed.map(b => esc(userName(b.userId))).join(', ')}</p>` : ''}
      ${waits.length ? `<p class="small"><b>Lista de espera:</b> ${waits.map(w => esc(userName(w.userId))).join(', ')}</p>` : ''}
      ${s.status !== 'cerrada' && !isPast(s.date, s.time) ? `<form data-form="admin-add-booking" data-id="${s.id}" class="row" style="margin-top:.5rem">
        <select name="userId" style="flex:1;min-width:180px" required>${options(candidates.map(u => [u.id, u.name]), '', { empty: 'Apuntar a un cliente…' })}</select><button class="btn sm">Apuntar</button></form>` : ''}` : ''}
    ${s && s.kind === 'individual' ? `<p style="margin-top:1rem">Entreno personal de <b>${esc(attendees.map(b => userName(b.userId)).join(', ') || '—')}</b></p>` : ''}`);
}

function modalTemplate(id) {
  const t = byId(S.templates, id) || { weekday: 1, time: '10:00', duration: 60, title: '', monitorId: '', capacity: 8 };
  openModal(`${modalHead(id ? 'Editar clase semanal' : 'Nueva clase semanal')}
    <form data-form="template" data-id="${id || ''}">
      <div class="fields">
        ${field('Día', `<select name="weekday">${options(DAYS.map((d, i) => [i + 1, d]), t.weekday)}</select>`)}
        ${field('Hora', `<input name="time" type="time" step="900" required value="${t.time}">`)}
        ${field('Duración (min)', `<input name="duration" type="number" min="15" step="5" required value="${t.duration}">`)}
        ${field('Clase', `<input name="title" required value="${esc(t.title)}">`)}
        ${field('Monitor', `<select name="monitorId">${monitorOptions(t.monitorId)}</select>`)}
        ${field('Plazas', `<input name="capacity" type="number" min="1" required value="${t.capacity}">`)}
      </div>
      ${id ? '<p class="small muted">Si cambias el día o la hora, se anulan las reservas futuras de esta clase (los clientes reciben aviso) y tendrás que revisar sus horas fijas.</p>' : ''}
      <div class="actions">${id ? `<button type="button" class="btn danger" data-act="delete-template" data-id="${id}">Eliminar</button>` : ''}<button class="btn">Guardar</button></div>
    </form>`);
}

function modalUser(id) {
  const u = byId(S.users, id) || { name: '', email: '', phone: '', role: 'cliente', planId: '', active: true, fixedSlots: [], notes: '' };
  const slots = [...new Map([...S.templates].sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time))
    .map(t => [`${t.weekday}|${t.time}`, t])).values()];
  const has = t => u.fixedSlots.some(f => f.weekday === t.weekday && f.time === t.time);
  let lastDay = 0;
  const checks = slots.map(t => {
    const head = t.weekday !== lastDay ? `<div class="group-title">${DAYS[t.weekday - 1]}</div>` : '';
    lastDay = t.weekday;
    return `${head}<label class="check"><input type="checkbox" name="fixed" value="${t.weekday}|${t.time}" ${has(t) ? 'checked' : ''}>${t.time} · ${esc(t.title)}</label>`;
  }).join('');
  const bonos = id ? S.userBonos.filter(b => b.userId === id) : [];
  openModal(`${modalHead(id ? u.name : 'Alta de usuario')}
    <form data-form="user" data-id="${id || ''}">
      <div class="fields">
        ${field('Nombre y apellidos', `<input name="name" required value="${esc(u.name)}">`)}
        ${field('Email (para entrar)', `<input name="email" type="email" required value="${esc(u.email)}" autocomplete="off">`)}
        ${field(id ? 'Nueva contraseña (vacío = no cambiar)' : 'Contraseña inicial (mín. 8)', `<input name="password" type="text" ${id ? '' : 'required'} minlength="8" autocomplete="off">`)}
        ${field('Teléfono', `<input name="phone" type="tel" value="${esc(u.phone)}">`)}
        ${field('Tipo', `<select name="role">${options([['cliente', 'Cliente'], ['admin', 'Administración']], u.role)}</select>`)}
        ${field('Plan', `<select name="planId">${options(S.plans.map(p => [p.id, `${p.name} · ${weeklyLabel(p)}${p.individual ? ' · personal' : ''}`]), u.planId, { empty: 'Sin plan (solo bonos)' })}</select>`)}
      </div>
      ${id ? '' : '<p class="small muted">Dale al cliente su email y esta contraseña; podrá cambiarla desde la app: en el móvil, en «Perfil»; en el ordenador, en «Mi cuenta» (arriba a la derecha).</p>'}
      <label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Usuario activo (si lo desmarcas no podrá entrar ni reservar)</label>
      <fieldset class="group field" style="margin-top:.75rem"><legend>Horas fijas (se le reservan automáticamente cada semana)</legend>
        ${slots.length ? `<div class="checks">${checks}</div>` : '<p class="muted small">Crea primero el horario semanal.</p>'}</fieldset>
      ${field('Notas internas', `<textarea name="notes">${esc(u.notes)}</textarea>`)}
      <div class="actions">${id && id !== authUser.id ? `<button type="button" class="btn danger" data-act="delete-user" data-id="${id}">Eliminar usuario</button>` : ''}<button class="btn">Guardar</button></div>
    </form>
    ${id ? `<h3 style="margin-top:1.25rem">Bonos</h3>
      <ul class="list">${bonos.map(b => `<li><span class="grow">${esc(b.name)}<br><span class="small muted">Quedan ${b.remaining}/${b.total}${b.expiresAt ? ` · caduca ${fmtDate(b.expiresAt)}` : ''}</span></span>
        ${b.paid ? '<span class="badge ok">Pagado</span>' : '<span class="badge warn">Pendiente</span>'}
        <button class="btn ghost sm" data-act="delete-userbono" data-id="${b.id}" data-user="${id}">Quitar</button></li>`).join('') || '<li class="muted">Sin bonos.</li>'}</ul>
      ${S.bonoTypes.length ? `<form data-form="sell-bono" data-id="${id}" class="row" style="margin-top:.5rem">
        <select name="bonoTypeId" aria-label="Tipo de bono" style="flex:1;min-width:180px">${options(S.bonoTypes.map(t => [t.id, `${t.name} · ${money(t.price)}`]), '')}</select>
        <label class="check"><input type="checkbox" name="paid" checked> Pagado</label><button class="btn sm">Añadir bono</button></form>` : '<p class="small muted">Crea antes algún tipo de bono en la sección Bonos.</p>'}` : ''}`);
}

function modalMonitor(id) {
  const m = byId(S.monitors, id) || { name: '', specialty: '', photo: '' };
  openModal(`${modalHead(id ? 'Editar monitor' : 'Nuevo monitor')}
    <form data-form="monitor" data-id="${id || ''}">
      <div class="row" style="margin-bottom:1rem">${m.photo ? `<img class="preview" src="${esc(m.photo)}" alt="">` : avatar(m.name ? m : { name: '?' }, 'lg')}</div>
      ${field('Foto', '<input name="photo" type="file" accept="image/*">')}
      ${m.photo ? '<label class="check"><input type="checkbox" name="removePhoto"> Quitar la foto actual</label>' : ''}
      <div class="fields">${field('Nombre', `<input name="name" required value="${esc(m.name)}">`)}${field('Especialidad', `<input name="specialty" value="${esc(m.specialty)}">`)}</div>
      <div class="actions">${id ? `<button type="button" class="btn danger" data-act="delete-monitor" data-id="${id}">Eliminar</button>` : ''}<button class="btn">Guardar</button></div>
    </form>`);
}

function modalNews(id) {
  const n = byId(S.news, id) || { title: '', body: '', image: '', pinned: false };
  openModal(`${modalHead(id ? 'Editar noticia' : 'Publicar noticia')}
    <form data-form="news" data-id="${id || ''}">
      ${field('Título', `<input name="title" required value="${esc(n.title)}">`)}
      ${field('Texto', `<textarea name="body" rows="6" required>${esc(n.body)}</textarea>`)}
      ${field('Imagen (opcional)', '<input name="image" type="file" accept="image/*">')}
      ${n.image ? '<label class="check"><input type="checkbox" name="removeImage"> Quitar la imagen actual</label>' : ''}
      <label class="check"><input type="checkbox" name="pinned" ${n.pinned ? 'checked' : ''}> Fijar arriba del mural</label>
      <div class="actions">${id ? `<button type="button" class="btn danger" data-act="delete-news" data-id="${id}">Eliminar</button>` : ''}<button class="btn">Publicar</button></div>
    </form>`);
}

function modalPlan(id) {
  const p = byId(S.plans, id) || { name: '', weekly: 2, individual: false, color: '#e5432d' };
  openModal(`${modalHead(id ? 'Editar plan' : 'Nuevo plan')}
    <form data-form="plan" data-id="${id || ''}">
      <div class="fields">
        ${field('Nombre', `<input name="name" required value="${esc(p.name)}">`)}
        ${field('Sesiones por semana (vacío = ilimitado)', `<input name="weekly" type="number" min="0" value="${p.weekly ?? ''}">`)}
        ${field('Color', `<input name="color" type="color" value="${esc(p.color)}">`)}
      </div>
      <label class="check"><input type="checkbox" name="individual" ${p.individual ? 'checked' : ''}> Incluye entreno personal (puede reservar horas libres fuera del horario)</label>
      <div class="actions">${id ? `<button type="button" class="btn danger" data-act="delete-plan" data-id="${id}">Eliminar</button>` : ''}<button class="btn">Guardar</button></div>
    </form>`);
}

function modalService(id) {
  const s = byId(S.services, id) || { name: '', price: 0, duration: 30 };
  openModal(`${modalHead(id ? 'Editar servicio' : 'Nuevo servicio')}
    <form data-form="service" data-id="${id || ''}">
      <div class="fields">
        ${field('Nombre', `<input name="name" required value="${esc(s.name)}">`)}
        ${field('Precio por sesión (€)', `<input name="price" type="number" min="0" step="0.5" required value="${s.price}">`)}
        ${field('Duración (min)', `<input name="duration" type="number" min="10" step="5" required value="${s.duration}">`)}
      </div>
      <div class="actions">${id ? `<button type="button" class="btn danger" data-act="delete-service" data-id="${id}">Eliminar</button>` : ''}<button class="btn">Guardar</button></div>
    </form>`);
}

function modalBonoType(id) {
  const t = byId(S.bonoTypes, id) || { name: '', scope: S.services[0]?.id || 'entreno', uses: 5, price: 0, validityDays: 90 };
  const scopes = [['entreno', 'Sesiones de entreno extra'], ...S.services.map(s => [s.id, s.name])];
  openModal(`${modalHead(id ? 'Editar bono' : 'Nuevo tipo de bono')}
    <form data-form="bonotype" data-id="${id || ''}">
      <div class="fields">
        ${field('Nombre', `<input name="name" required value="${esc(t.name)}" placeholder="Bono 5 quiromasajes">`)}
        ${field('Para', `<select name="scope">${options(scopes, t.scope)}</select>`)}
        ${field('Número de usos', `<input name="uses" type="number" min="1" required value="${t.uses}">`)}
        ${field('Precio (€)', `<input name="price" type="number" min="0" step="0.5" required value="${t.price}">`)}
        ${field('Validez en días (vacío = sin caducidad)', `<input name="validityDays" type="number" min="1" value="${t.validityDays ?? ''}">`)}
      </div>
      <p class="small muted">Los cambios no afectan a los bonos ya vendidos.</p>
      <div class="actions">${id ? `<button type="button" class="btn danger" data-act="delete-bonotype" data-id="${id}">Eliminar</button>` : ''}<button class="btn">Guardar</button></div>
    </form>`);
}

function modalApptConfirm(time) {
  const u = me(); const svc = serviceOf(ui.svcId);
  const bono = activeBono(u.id, svc.id, ui.svcDate);
  openModal(`${modalHead(svc.name)}
    <p><b>${fmtLong(ui.svcDate)}</b> a las <b>${time}</b> · ${svc.duration} min</p>
    <form data-form="appt" data-time="${time}">
      ${bono ? `<label class="check"><input type="radio" name="pay" value="bono" checked> Usar mi bono "${esc(bono.name)}" (quedan ${bono.remaining})</label>
        <label class="check"><input type="radio" name="pay" value="centro"> Pagar ${money(svc.price)}</label>`
      : `<p>Precio: <b>${money(svc.price)}</b>. ${payable() ? 'Puedes pagarlo ahora con tarjeta o después en el centro.' : 'Se paga en el centro.'}</p><input type="hidden" name="pay" value="centro">`}
      ${payable() ? '<label class="check"><input type="checkbox" name="payNow"> Pagar ahora con tarjeta (si no usas bono)</label>' : ''}
      <div class="actions"><button type="button" class="btn ghost" data-act="close-modal">Volver</button><button class="btn">Confirmar cita</button></div>
    </form>`);
}

function modalAdminAppt() {
  openModal(`${modalHead('Nueva cita')}
    <form data-form="admin-appt">
      <div class="fields">
        ${field('Cliente', `<select name="userId" required>${options(clients().filter(u => u.active).map(u => [u.id, u.name]), '', { empty: 'Elige…' })}</select>`)}
        ${field('Servicio', `<select name="serviceId">${options(S.services.map(s => [s.id, `${s.name} · ${money(s.price)}`]), S.services[0]?.id)}</select>`)}
        ${field('Día', `<input name="date" type="date" required value="${todayISO()}">`)}
        ${field('Hora', '<input name="time" type="time" step="900" required>')}
      </div>
      <label class="check"><input type="checkbox" name="useBono" checked> Usar bono del cliente si tiene</label>
      <label class="check"><input type="checkbox" name="paid"> Ya está pagada</label>
      <div class="actions"><button class="btn">Crear cita</button></div>
    </form>`);
}

function modalPersonal(time) {
  const date = ui.personalDate;
  const free = freeMonitors(date, time, 60);
  openModal(`${modalHead('Entreno personal')}
    <p><b>${fmtLong(date)}</b> a las <b>${time}</b> · 60 min</p>
    <form data-form="personal" data-time="${time}">
      ${field('Monitor', `<select name="monitorId">${options(free.map(m => [m.id, m.name]), free[0]?.id, { empty: 'Que lo asigne el centro' })}</select>`)}
      <div class="actions"><button type="button" class="btn ghost" data-act="close-modal">Volver</button><button class="btn">Reservar</button></div>
    </form>`);
}

function modalNotifs() {
  const list = S.notifications;
  openModal(`${modalHead('Avisos')}
    ${list.length ? `<ul class="list">${list.map(n => `<li><span class="grow"><b>${esc(n.title)}</b>${n.readAt ? '' : ' <span class="badge warn">Nuevo</span>'}<br><span class="small">${esc(n.body)}</span><br><span class="small muted">${fmtStamp(n.createdAt)}</span></span></li>`).join('')}</ul>` : '<p class="muted">No tienes avisos.</p>'}
    <p class="small muted" style="margin-top:1rem">Aquí te avisamos de recordatorios (24 h antes), plazas liberadas de la lista de espera, cambios y cancelaciones.</p>`);
}

function modalMore() {
  const tile = (view, ic, label) => `<button class="tile" data-act="nav" data-view="${view}"><span class="tile-ic">${icon(ic)}</span><span>${label}</span></button>`;
  openModal(`${modalHead('Más secciones')}
    <div class="tiles" style="margin-top:0">${tile('admin-monitors', 'coach', 'Monitores')}${tile('admin-bonos', 'card', 'Bonos')}${tile('admin-news', 'news', 'Noticias')}${tile('admin-settings', 'gear', 'Ajustes')}</div>
    <ul class="plist" style="margin:1rem 0 0">
      <li><button class="prow" data-act="account"><span class="tile-ic">${icon('user')}</span><span class="grow">Mi cuenta</span><span class="small muted">Contraseña</span>${icon('chevron')}</button></li>
      <li><button class="prow" data-act="logout"><span class="tile-ic">${icon('logout')}</span><span class="grow">Cerrar sesión</span></button></li>
    </ul>`, 'sheet');
}

function modalAccount() {
  const u = me();
  openModal(`${modalHead('Mi cuenta')}
    <p>${esc(u.name)}<br><span class="small muted">${esc(u.email)}</span></p>
    <form data-form="my-password">
      ${field('Nueva contraseña (mínimo 8 caracteres)', '<input name="password" type="password" minlength="8" required autocomplete="new-password">')}
      ${field('Repítela', '<input name="password2" type="password" minlength="8" required autocomplete="new-password">')}
      <div class="actions"><button class="btn">Cambiar contraseña</button></div>
    </form>
    ${canInstall() ? '<div class="actions" style="justify-content:flex-start;border-top:1px solid var(--line);padding-top:1rem"><button class="btn ghost" data-act="install">Instalar la app en este dispositivo</button></div>' : ''}`);
}

/* =========================================================================
 * EVENTOS: clics
 * ========================================================================= */
const ACTIONS = {
  logout: async () => { closeModal(); await sb.auth.signOut(); },
  more: () => modalMore(),
  'book-day': d => { ui.bookDay = d.d; render(); },
  'auth-view': d => { ui.auth = d.v; render(); },
  nav: d => { ui.view = d.view; closeModal(); render(); window.scrollTo(0, 0); },
  week: d => { ui.week = addDays(ui.week, num(d.d)); act(async () => {}); },
  'week-today': () => { ui.week = mondayOf(todayISO()); act(async () => {}); },
  'close-modal': () => closeModal(),
  notifs: () => {
    modalNotifs();
    if (unread()) act(() => rpc('mark_notifications_read'));
  },
  account: () => modalAccount(),
  install: async () => {
    if (!installPrompt) return modalInstallIOS();
    closeModal();
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    installPrompt = null;
    if (outcome === 'accepted') toast('¡App instalada! Ya la tienes con el logo de NF.');
    render();
  },
  'install-later': () => { try { localStorage.setItem(INSTALL_KEY, String(Date.now())); } catch { /* sin almacenamiento */ } render(); },

  /* cliente */
  book: d => act(() => withBonoConfirm(useBono => rpc('book_session', { p_session: d.id, p_use_bono: useBono })),
    r => r === 'bono' ? 'Reservado con tu bono' : 'Reservado'),
  release: async d => {
    if (!await ask(d.fixed ? '¿Desbloquear esta hora fija? La plaza quedará libre para otra persona y recuperas esa sesión para otro día de la semana.' : '¿Cancelar esta reserva?',
      d.fixed ? { ok: 'Desbloquear', cancel: 'Mantenerla' } : { ok: 'Cancelar reserva', cancel: 'Mantener reserva' })) return;
    act(() => rpc('release_booking', { p_booking: d.id }), d.fixed ? 'Hora desbloqueada' : 'Reserva cancelada');
  },
  'join-wait': d => act(() => rpc('join_waitlist', { p_session: d.id }), 'Estás en la lista de espera. Si se libera plaza te apuntamos y te avisamos.'),
  'leave-wait': d => act(() => rpc('leave_waitlist', { p_session: d.id }), 'Has salido de la lista de espera'),
  'svc-pick': d => { ui.svcId = d.id; render(); },
  'svc-slot': d => modalApptConfirm(d.time),
  'personal-slot': d => modalPersonal(d.time),
  'appt-cancel': async d => {
    if (!await ask('¿Cancelar esta cita?', { ok: 'Cancelar cita', cancel: 'Mantener cita' })) return;
    act(() => rpc('cancel_appointment', { p_id: d.id }), 'Cita cancelada');
  },
  pay: d => act(async () => {
    const { url } = await fn('create-checkout', { kind: d.kind, id: d.id });
    location.href = url;
    return false;
  }),

  /* administración */
  'edit-session': d => modalSession(d.id),
  'new-session': () => modalSession(null),
  'delete-session': async d => {
    const s = byId(S.sessions, d.id);
    if (!await ask(`¿Eliminar esta sesión?${s?.taken ? ` Tiene ${s.taken} reserva(s): se anularán y se avisará a los clientes.` : ''}`, { ok: 'Eliminar sesión', danger: true })) return;
    closeModal(); act(async () => must(await sb.from('sessions').delete().eq('id', d.id)), 'Sesión eliminada');
  },
  'admin-release': async d => {
    const b = byId(S.bookings, d.id);
    if (!await ask(`¿Quitar a ${userName(b?.userId)} de esta sesión? Recibirá un aviso.`, { ok: 'Quitar de la sesión', danger: true })) return;
    act(async () => { await rpc('release_booking', { p_booking: d.id }); }).then(() => byId(S.sessions, d.session) ? modalSession(d.session) : closeModal());
  },
  'edit-template': d => modalTemplate(d.id),
  'delete-template': async d => {
    const t = byId(S.templates, d.id);
    if (!await ask(`¿Eliminar ${t.title} de los ${DAYS[t.weekday - 1].toLowerCase()} a las ${t.time}? Se borrarán sus sesiones futuras y se avisará a quien tenga reserva.`, { ok: 'Eliminar clase', danger: true })) return;
    closeModal(); act(() => rpc('admin_delete_template', { p_id: d.id }), 'Clase eliminada del horario');
  },
  'edit-user': d => modalUser(d.id),
  'delete-user': async d => {
    const u = byId(S.users, d.id);
    if (!await ask(`¿Eliminar a ${u.name} y TODO su historial? Si solo quieres darle de baja, desmarca "Usuario activo".`, { ok: 'Eliminar usuario', danger: true })) return;
    closeModal(); act(() => fn('admin-users', { action: 'delete', userId: d.id }), 'Usuario eliminado');
  },
  'delete-userbono': async d => {
    if (!await ask('¿Quitar este bono al cliente?', { ok: 'Quitar bono', danger: true })) return;
    act(async () => must(await sb.from('user_bonos').delete().eq('id', d.id))).then(() => modalUser(d.user));
  },
  'edit-monitor': d => modalMonitor(d.id),
  'delete-monitor': async d => {
    if (!await ask('¿Eliminar este monitor? Sus clases quedarán "sin monitor".', { ok: 'Eliminar monitor', danger: true })) return;
    closeModal(); act(async () => must(await sb.from('monitors').delete().eq('id', d.id)));
  },
  'appt-filter': d => { ui.apptFilter = d.f; render(); },
  'appt-paid': d => act(async () => must(await sb.from('appointments').update({ paid: true }).eq('id', d.id)), 'Marcada como cobrada'),
  'admin-new-appt': () => modalAdminAppt(),
  'edit-bonotype': d => modalBonoType(d.id),
  'delete-bonotype': async d => {
    if (!await ask('¿Eliminar este tipo de bono? Los ya vendidos se mantienen.', { ok: 'Eliminar tipo de bono', danger: true })) return;
    closeModal(); act(async () => must(await sb.from('bono_types').delete().eq('id', d.id)));
  },
  'bono-paid': d => act(async () => must(await sb.from('user_bonos').update({ paid: true }).eq('id', d.id)), 'Bono cobrado'),
  'edit-news': d => modalNews(d.id),
  'delete-news': async d => {
    if (!await ask('¿Eliminar esta noticia?', { ok: 'Eliminar noticia', danger: true })) return;
    closeModal(); act(async () => must(await sb.from('news').delete().eq('id', d.id)));
  },
  'edit-plan': d => modalPlan(d.id),
  'delete-plan': async d => {
    const n = S.users.filter(u => u.planId === d.id).length;
    if (n) return toast(`No se puede eliminar: ${n} usuario(s) tienen este plan.`, 'error');
    if (!await ask('¿Eliminar este plan?', { ok: 'Eliminar plan', danger: true })) return;
    closeModal(); act(async () => must(await sb.from('plans').delete().eq('id', d.id)));
  },
  'edit-service': d => modalService(d.id),
  'delete-service': async d => {
    if (S.appointments.some(a => a.serviceId === d.id && a.status === 'confirmada' && a.date >= todayISO())) return toast('Tiene citas próximas: cancélalas antes.', 'error');
    if (!await ask('¿Eliminar este servicio?', { ok: 'Eliminar servicio', danger: true })) return;
    closeModal(); act(async () => must(await sb.from('services').delete().eq('id', d.id)));
  },
};

/* =========================================================================
 * EVENTOS: formularios
 * ========================================================================= */
const FORMS = {
  async login(fd) {
    const { error } = await sb.auth.signInWithPassword({ email: fd.get('email').trim(), password: fd.get('password') });
    if (error) throw error;
  },
  async forgot(fd) {
    const { error } = await sb.auth.resetPasswordForEmail(fd.get('email').trim(), { redirectTo: location.origin + location.pathname });
    if (error) throw error;
    toast('Si el email existe, te llegará un enlace en unos minutos (revisa también spam).');
    ui.auth = 'login'; render();
  },
  async bootstrap(fd) {
    if (fd.get('password') !== fd.get('password2')) throw new Error('Las contraseñas no coinciden');
    const email = fd.get('email').trim();
    await fn('admin-users', { action: 'bootstrap', code: fd.get('code').trim(), name: fd.get('name').trim(), email, password: fd.get('password') });
    ui.hasAdmin = true;
    const { error } = await sb.auth.signInWithPassword({ email, password: fd.get('password') });
    if (error) throw error;
  },
  async 'my-password'(fd) {
    if (fd.get('password') !== fd.get('password2')) throw new Error('Las contraseñas no coinciden');
    const { error } = await sb.auth.updateUser({ password: fd.get('password') });
    if (error) throw error;
    closeModal(); toast('Contraseña cambiada');
  },

  async session(fd, f) {
    const id = f.dataset.id;
    const s = byId(S.sessions, id);
    const row = { title: fd.get('title').trim(), date: fd.get('date'), time: fd.get('time'), duration: num(fd.get('duration'), 60), monitor_id: fd.get('monitorId') || null };
    if (!s || s.kind === 'grupo') { row.capacity = num(fd.get('capacity'), 1); row.status = fd.get('status'); }
    if (s && row.status === 'cerrada' && s.status !== 'cerrada' && s.taken && !await ask(`Al cerrarla se anulan ${s.taken} reserva(s) y se avisa a esos clientes.`, { ok: 'Cerrar y avisar', danger: true })) return;
    return act(async () => {
      if (s) must(await sb.from('sessions').update(row).eq('id', id));
      else must(await sb.from('sessions').insert({ ...row, kind: 'grupo' }));
    }, 'Sesión guardada').then(() => closeModal());
  },
  'admin-add-booking'(fd, f) {
    const sid = f.dataset.id, uid = fd.get('userId');
    return act(async () => {
      try { return await rpc('book_session', { p_session: sid, p_user: uid }); } catch (e) {
        if (e?.message === 'NEEDS_BONO') {
          // Antes: «Cancelar» apuntaba igualmente sin gastar bono. Ahora cada opción dice lo que hace y Escape no apunta.
          const r = await ask(`${userName(uid)} ya ha usado su plan esa semana, pero tiene bono.`, { ok: 'Gastar 1 uso del bono', extra: 'Apuntar sin gastar bono', cancel: 'No apuntarle' });
          if (r === true) return rpc('book_session', { p_session: sid, p_user: uid, p_use_bono: true });
          if (r === 'extra') return rpc('book_session', { p_session: sid, p_user: uid, p_force: true });
          return false;
        }
        if (/sesiones del plan/.test(e?.message)) return await ask(`${userName(uid)}: ${e.message}.`, { ok: 'Apuntarle igualmente', cancel: 'No apuntarle' }) ? rpc('book_session', { p_session: sid, p_user: uid, p_force: true }) : false;
        throw e;
      }
    }, 'Cliente apuntado').then(() => byId(S.sessions, sid) && modalSession(sid));
  },
  template(fd, f) {
    closeModal();
    return act(() => rpc('admin_save_template', {
      p_id: f.dataset.id || null, p_weekday: num(fd.get('weekday'), 1), p_time: fd.get('time'), p_duration: num(fd.get('duration'), 60),
      p_title: fd.get('title').trim(), p_monitor: fd.get('monitorId') || null, p_capacity: num(fd.get('capacity'), 8),
    }), 'Horario guardado');
  },
  user(fd, f) {
    let id = f.dataset.id;
    const old = byId(S.users, id);
    const fixed = fd.getAll('fixed').map(v => { const [w, t] = v.split('|'); return { weekday: num(w), time: t }; });
    const plan = byId(S.plans, fd.get('planId'));
    if (plan?.weekly != null && fixed.length > plan.weekly) return toast(`El plan ${plan.name} permite ${plan.weekly} sesiones por semana y has marcado ${fixed.length} horas fijas.`, 'error');
    const email = fd.get('email').trim().toLowerCase(), password = fd.get('password');
    return act(async () => {
      if (!id) {
        id = (await fn('admin-users', { action: 'create', email, password, name: fd.get('name').trim(), phone: fd.get('phone').trim(), role: fd.get('role'), planId: fd.get('planId') || null })).id;
      } else {
        if (email !== old.email) await fn('admin-users', { action: 'set-email', userId: id, email });
        if (password) await fn('admin-users', { action: 'set-password', userId: id, password });
      }
      await rpc('admin_set_user', {
        p_user: id, p_name: fd.get('name').trim(), p_phone: fd.get('phone').trim(), p_role: fd.get('role'), p_plan: fd.get('planId') || null,
        p_active: fd.get('active') === 'on', p_notes: fd.get('notes'), p_fixed: fixed,
      });
    }, f.dataset.id ? 'Usuario guardado' : 'Usuario dado de alta').then(() => byId(S.users, id) && modalUser(id));
  },
  'sell-bono'(fd, f) {
    return act(() => rpc('admin_sell_bono', { p_user: f.dataset.id, p_type: fd.get('bonoTypeId'), p_paid: fd.get('paid') === 'on' }), 'Bono añadido')
      .then(() => modalUser(f.dataset.id));
  },
  async monitor(fd, f) {
    const row = { name: fd.get('name').trim(), specialty: fd.get('specialty').trim() };
    if (fd.get('removePhoto') === 'on') row.photo = '';
    const file = fd.get('photo');
    if (file && file.size) row.photo = await readImage(file, 400);
    closeModal();
    return act(async () => must(f.dataset.id ? await sb.from('monitors').update(row).eq('id', f.dataset.id) : await sb.from('monitors').insert(row)), 'Monitor guardado');
  },
  async news(fd, f) {
    const row = { title: fd.get('title').trim(), body: fd.get('body'), pinned: fd.get('pinned') === 'on' };
    if (fd.get('removeImage') === 'on') row.image = '';
    const file = fd.get('image');
    if (file && file.size) row.image = await readImage(file, 1200);
    closeModal();
    return act(async () => must(f.dataset.id ? await sb.from('news').update(row).eq('id', f.dataset.id) : await sb.from('news').insert({ ...row, date: todayISO() })), 'Noticia publicada');
  },
  plan(fd, f) {
    const w = fd.get('weekly');
    const row = { name: fd.get('name').trim(), weekly: w === '' ? null : num(w), individual: fd.get('individual') === 'on', color: fd.get('color') };
    closeModal();
    return act(async () => must(f.dataset.id ? await sb.from('plans').update(row).eq('id', f.dataset.id) : await sb.from('plans').insert({ ...row, sort: S.plans.length + 1 })));
  },
  service(fd, f) {
    const row = { name: fd.get('name').trim(), price: num(fd.get('price')), duration: num(fd.get('duration'), 30) };
    closeModal();
    return act(async () => must(f.dataset.id ? await sb.from('services').update(row).eq('id', f.dataset.id) : await sb.from('services').insert(row)));
  },
  bonotype(fd, f) {
    const v = fd.get('validityDays');
    const row = { name: fd.get('name').trim(), scope: fd.get('scope'), uses: num(fd.get('uses'), 1), price: num(fd.get('price')), validity_days: v === '' ? null : num(v) };
    closeModal();
    return act(async () => must(f.dataset.id ? await sb.from('bono_types').update(row).eq('id', f.dataset.id) : await sb.from('bono_types').insert(row)));
  },
  settings(fd) {
    const open = num(fd.get('openHour')), close = num(fd.get('closeHour'));
    if (close <= open) return toast('La hora de cierre debe ser posterior a la de apertura.', 'error');
    return act(async () => must(await sb.from('settings').update({
      center_name: fd.get('centerName').trim(), open_hour: open, close_hour: close, cancel_hours: num(fd.get('cancelHours')),
      open_days: fd.getAll('openDays').map(Number), online_payments: fd.get('onlinePayments') === 'on',
    }).eq('id', 1)), 'Ajustes guardados');
  },
  appt(fd, f) {
    const svc = serviceOf(ui.svcId); const time = f.dataset.time;
    const useBono = fd.get('pay') === 'bono';
    const payNow = !useBono && fd.get('payNow') === 'on';
    closeModal();
    return act(async () => {
      const id = await rpc('book_appointment', { p_service: svc.id, p_date: ui.svcDate, p_time: time, p_use_bono: useBono });
      if (payNow) { const { url } = await fn('create-checkout', { kind: 'appointment', id }); location.href = url; return false; }
    }, `Cita confirmada: ${svc.name}, ${fmtDate(ui.svcDate)} a las ${time}`);
  },
  'admin-appt'(fd) {
    const uid = fd.get('userId'), sid = fd.get('serviceId'), date = fd.get('date');
    const useBono = fd.get('useBono') === 'on' && !!activeBono(uid, sid, date);
    closeModal();
    return act(() => rpc('book_appointment', { p_service: sid, p_date: date, p_time: fd.get('time'), p_use_bono: useBono, p_user: uid, p_paid: fd.get('paid') === 'on' }),
      useBono ? 'Cita creada con el bono del cliente' : 'Cita creada');
  },
  personal(fd, f) {
    const time = f.dataset.time; const date = ui.personalDate;
    closeModal();
    return act(() => withBonoConfirm(useBono => rpc('book_personal', { p_date: date, p_time: time, p_monitor: fd.get('monitorId') || null, p_use_bono: useBono })),
      `Entreno personal reservado: ${fmtDate(date)} a las ${time}`);
  },
};

/* =========================================================================
 * ARRANQUE
 * ========================================================================= */
document.addEventListener('click', e => {
  const d = $('#modal');
  if (e.target === d) return closeModal();
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled || (busy && el.dataset.act !== 'close-modal')) return;
  const f = ACTIONS[el.dataset.act];
  if (f) { e.preventDefault(); f(el.dataset, el); }
});
// Mientras se escribe en un campo, la barra inferior se oculta para no tapar el formulario
// (se recalcula también al repintar: si el campo enfocado desaparece, el navegador no avisa de que pierde el foco)
function syncTyping() { document.body.classList.toggle('typing', !!document.activeElement?.matches?.(TYPING)); }
document.addEventListener('focusin', syncTyping);
document.addEventListener('focusout', () => setTimeout(syncTyping, 0));
// Enter o Espacio sobre una tarjeta clicable (role="button") hace lo mismo que pulsarla
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target;
  if (el?.getAttribute?.('role') !== 'button' || !el.dataset?.act) return;
  e.preventDefault(); el.click();
});
// Al cerrar una ficha, el foco vuelve a lo que la abrió (no al principio de la página)
$('#modal').addEventListener('close', () => {
  const el = modalOpener && $('#app').querySelector(modalOpener);
  modalOpener = null;
  if (el) el.focus({ preventScroll: true });
});
document.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  if (busy) return;
  const btn = f.querySelector('button:not([type=button])');
  if (btn) btn.disabled = true;
  try { await FORMS[f.dataset.form](new FormData(f), f); } catch (err) { console.error(err); toast(errMsg(err), 'error'); } finally { if (btn) btn.disabled = false; }
});
document.addEventListener('change', e => {
  const k = e.target.dataset?.change;
  if (k === 'svc-date') { ui.svcDate = e.target.value || todayISO(); render(); }
  if (k === 'personal-date') { ui.personalDate = e.target.value || todayISO(); act(async () => {}); }
});
document.addEventListener('input', e => {
  if (e.target.dataset?.filter !== 'users') return;
  const q = e.target.value.trim().toLowerCase();
  document.querySelectorAll('tr[data-search]').forEach(tr => { tr.hidden = q && !tr.dataset.search.includes(q); });
});
// Al volver a la pestaña, recargar (otra persona ha podido reservar mientras tanto)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && authUser && ui.ready && !$('#modal').open) act(async () => {});
});

window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (ui.ready) render(); });
window.addEventListener('appinstalled', () => { installPrompt = null; if (ui.ready) render(); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service worker no registrado', err));
}

async function enterApp(user) {
  authUser = user; ui.ready = false; ui.noAccess = false; render();
  try {
    const prof = must(await sb.from('profiles').select('active').eq('id', user.id).maybeSingle());
    if (!prof?.active) { ui.noAccess = true; render(); return; }
    await go();
    ui.ready = true; render();
    const params = new URLSearchParams(location.search);
    if (params.get('pago')) {
      toast(params.get('pago') === 'ok' ? 'Pago recibido. Puede tardar unos segundos en aparecer como pagado.' : 'Pago cancelado: no se ha cobrado nada.', params.get('pago') === 'ok' ? '' : 'error');
      history.replaceState(null, '', location.pathname);
      if (params.get('pago') === 'ok') setTimeout(() => act(async () => {}), 4000);
    }
  } catch (e) {
    console.error(e);
    $('#app').innerHTML = `<main class="login"><div class="card"><h2>No se ha podido cargar</h2><p>${esc(errMsg(e))}</p><div class="actions"><button class="btn" onclick="location.reload()">Reintentar</button></div></div></main>`;
  }
}

async function boot() {
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') setTimeout(() => { modalAccount(); toast('Escribe tu nueva contraseña'); }, 300);
    if (event === 'SIGNED_IN' && session?.user && session.user.id !== authUser?.id) setTimeout(() => enterApp(session.user), 0);
    if (event === 'SIGNED_OUT') { authUser = null; ui.ready = false; ui.view = null; closeModal(); render(); }
  });
  const { data } = await sb.auth.getSession();
  if (data.session?.user) return enterApp(data.session.user);
  try { ui.hasAdmin = (await sb.rpc('has_admin')).data !== false; } catch { ui.hasAdmin = true; }
  render();
}
boot();
