/* NF Performance — gestión de usuarios, sesiones, citas, bonos y noticias.
 * Prototipo sin servidor: los datos se guardan en el navegador (localStorage).
 * Toda la lógica de negocio está en las secciones "REGLAS" para poder moverla
 * a un backend (p. ej. Supabase) sin rehacer la interfaz. */
'use strict';

/* =========================================================================
 * UTILIDADES
 * ========================================================================= */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const byId = (arr, id) => arr.find(x => x.id === id);
const pad = n => String(n).padStart(2, '0');
const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = fromISO(s); d.setDate(d.getDate() + n); return toISO(d); };
const weekday = s => { const w = fromISO(s).getDay(); return w === 0 ? 7 : w; }; // 1 = lunes … 7 = domingo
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
const money = n => Number(n || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const num = (v, def = 0) => { const n = Number(v); return Number.isFinite(n) ? n : def; };

/* =========================================================================
 * PERSISTENCIA
 * ========================================================================= */
const KEY = 'nf-performance-v1';
const USER_KEY = 'nf-performance-user';
function load() { try { const r = localStorage.getItem(KEY); return r ? JSON.parse(r) : null; } catch { return null; } }
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch { toast('No se ha podido guardar: el almacenamiento del navegador está lleno o bloqueado.', 'error'); }
}
function prefGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function prefSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } }

/* =========================================================================
 * DATOS DE EJEMPLO
 * ========================================================================= */
function mkUser(o) {
  return { id: uid(), name: '', email: '', phone: '', role: 'cliente', planId: null, active: true, fixedSlots: [], notes: '', createdAt: todayISO(), ...o };
}
function seed() {
  const templates = [];
  const daily = [['07:00', 'Funcional', 'm-ana'], ['09:00', 'Fuerza', 'm-javi'], ['18:00', 'HIIT', 'm-javi'], ['19:00', 'Funcional', 'm-ana'], ['20:00', 'Movilidad', 'm-ana']];
  for (let d = 1; d <= 5; d++) for (const [time, title, monitorId] of daily) templates.push({ id: uid(), weekday: d, time, duration: 60, title, monitorId, capacity: 8 });
  templates.push({ id: uid(), weekday: 6, time: '10:00', duration: 60, title: 'Funcional', monitorId: 'm-ana', capacity: 10 });
  return {
    version: 1,
    settings: { centerName: 'NF Performance', openHour: 7, closeHour: 22, openDays: [1, 2, 3, 4, 5, 6], cancelHours: 2 },
    plans: [
      { id: 'p-platino', name: 'Platino', weekly: 2, individual: false, color: '#8a94a6' },
      { id: 'p-bronce', name: 'Bronce', weekly: 3, individual: false, color: '#b87333' },
      { id: 'p-plata', name: 'Plata', weekly: 4, individual: false, color: '#a8a9ad' },
      { id: 'p-oro', name: 'Oro', weekly: null, individual: false, color: '#d4a017' },
      { id: 'p-premium', name: 'Premium', weekly: null, individual: true, color: '#7c3aed' },
    ],
    services: [
      { id: 's-quiro', name: 'Quiromasaje', price: 35, duration: 60 },
      { id: 's-preso', name: 'Presoterapia', price: 15, duration: 30 },
    ],
    monitors: [
      { id: 'm-ana', name: 'Ana', specialty: 'Funcional y fuerza', photo: '' },
      { id: 'm-javi', name: 'Javi', specialty: 'HIIT y movilidad', photo: '' },
    ],
    users: [
      mkUser({ id: 'u-admin', name: 'Administradora', role: 'admin' }),
      mkUser({ id: 'u-laura', name: 'Laura Gómez', planId: 'p-platino', fixedSlots: [{ weekday: 1, time: '19:00' }, { weekday: 3, time: '19:00' }] }),
      mkUser({ id: 'u-carlos', name: 'Carlos Ruiz', planId: 'p-bronce', fixedSlots: [{ weekday: 2, time: '07:00' }, { weekday: 4, time: '07:00' }] }),
      mkUser({ id: 'u-marta', name: 'Marta López', planId: 'p-plata' }),
      mkUser({ id: 'u-pedro', name: 'Pedro Sanz', planId: 'p-oro' }),
      mkUser({ id: 'u-elena', name: 'Elena Martín', planId: 'p-premium' }),
    ],
    templates,
    sessions: [],
    generatedWeeks: [],
    bookings: [],
    appointments: [],
    bonoTypes: [
      { id: 'b-quiro5', name: 'Bono 5 quiromasajes', scope: 's-quiro', uses: 5, price: 160, validityDays: 180 },
      { id: 'b-preso10', name: 'Bono 10 presoterapias', scope: 's-preso', uses: 10, price: 130, validityDays: 180 },
      { id: 'b-extra4', name: 'Bono 4 sesiones extra', scope: 'entreno', uses: 4, price: 40, validityDays: 60 },
    ],
    userBonos: [],
    news: [
      { id: uid(), title: '¡Bienvenidos a la app de NF!', body: 'Desde aquí podéis reservar vuestras sesiones, desbloquear vuestras horas fijas cuando no podáis venir y pedir cita de quiromasaje o presoterapia.', image: '', pinned: true, date: todayISO() },
    ],
  };
}

let S = load() || seed();
const ui = {
  userId: prefGet(USER_KEY),
  view: null,
  week: mondayOf(todayISO()),
  svcId: null,
  svcDate: todayISO(),
  personalDate: todayISO(),
  apptFilter: 'proximas',
};

/* =========================================================================
 * REGLAS: consultas
 * ========================================================================= */
const me = () => byId(S.users, ui.userId);
const isAdmin = () => me()?.role === 'admin';
const planOf = u => byId(S.plans, u?.planId);
const monitorOf = id => byId(S.monitors, id);
const serviceOf = id => byId(S.services, id);
const userName = id => byId(S.users, id)?.name || 'Usuario eliminado';
const clients = () => S.users.filter(u => u.role === 'cliente');
const confirmedOf = s => S.bookings.filter(b => b.sessionId === s.id && b.status === 'confirmada');
const taken = s => confirmedOf(s).length;
const scopeLabel = scope => scope === 'entreno' ? 'Sesiones de entreno' : (serviceOf(scope)?.name || 'Servicio eliminado');
const weeklyLabel = p => !p ? 'Sin plan' : (p.weekly == null ? 'Ilimitado' : `${p.weekly} sesiones/semana`);

/** Sesiones del plan consumidas por un usuario en la semana que empieza en `monday`.
 *  No cuentan las sesiones gratuitas ni las pagadas con bono. */
function weekUsed(userId, monday) {
  const end = addDays(monday, 6);
  return S.bookings.filter(b => {
    if (b.userId !== userId || b.status !== 'confirmada' || b.userBonoId) return false;
    const s = byId(S.sessions, b.sessionId);
    return s && s.date >= monday && s.date <= end && s.status !== 'gratuita';
  }).length;
}

/** Bono activo con usos disponibles para un ámbito ('entreno' o id de servicio). Gasta primero el que antes caduca. */
function activeBono(userId, scope, date) {
  return S.userBonos
    .filter(b => b.userId === userId && b.scope === scope && b.remaining > 0 && (!b.expiresAt || b.expiresAt >= date))
    .sort((a, b) => (a.expiresAt || '9999').localeCompare(b.expiresAt || '9999'))[0];
}

/** ¿Se puede cancelar/desbloquear todavía? (antelación mínima configurable; la administradora no tiene límite) */
function canModify(date, time) {
  if (isAdmin()) return !isPast(date, time);
  return startsAt(date, time) - new Date() >= num(S.settings.cancelHours) * 3600e3;
}

/** Evalúa si un usuario puede reservar una sesión de grupo. */
function evalBooking(u, s) {
  if (!u || !u.active) return { ok: false, reason: 'Usuario dado de baja' };
  if (s.status === 'cerrada') return { ok: false, reason: 'Hora cerrada' };
  if (s.kind === 'individual') return { ok: false, reason: 'Entreno individual' };
  if (isPast(s.date, s.time)) return { ok: false, reason: 'Ya ha empezado' };
  if (S.bookings.some(b => b.sessionId === s.id && b.userId === u.id && b.status === 'confirmada')) return { ok: false, reason: 'Ya reservada' };
  if (taken(s) >= s.capacity) return { ok: false, reason: 'Completa' };
  if (s.status === 'gratuita') return { ok: true };
  return evalQuota(u, s.date);
}

/** Comprueba el cupo semanal del plan y, si no llega, si hay bono de sesiones. */
function evalQuota(u, date) {
  const p = planOf(u);
  if (p && p.weekly == null) return { ok: true };
  const used = weekUsed(u.id, mondayOf(date));
  if (p && used < p.weekly) return { ok: true };
  const bono = activeBono(u.id, 'entreno', date);
  if (bono) return { ok: true, bono };
  return { ok: false, reason: p ? `Ya has usado tus ${p.weekly} sesiones de esa semana` : 'Sin plan ni bono de sesiones', limit: true };
}

/** Horas libres para entreno personal (Premium): horas completas dentro del horario sin ninguna sesión programada. */
function freePersonalHours(date) {
  if (!S.settings.openDays.includes(weekday(date))) return [];
  ensureWeek(mondayOf(date));
  const day = S.sessions.filter(s => s.date === date);
  const out = [];
  for (let m = S.settings.openHour * 60; m + 60 <= S.settings.closeHour * 60; m += 60) {
    if (isPast(date, fromMin(m))) continue;
    if (day.some(s => overlaps(m, 60, toMin(s.time), s.duration))) continue;
    out.push(fromMin(m));
  }
  return out;
}

/** Monitores sin otra sesión a esa hora. */
function freeMonitors(date, time, duration, exceptSessionId) {
  return S.monitors.filter(mo => !S.sessions.some(s => s.id !== exceptSessionId && s.date === date && s.monitorId === mo.id &&
    s.status !== 'cerrada' && overlaps(toMin(time), duration, toMin(s.time), s.duration)));
}

/** Huecos libres de un servicio (se asume una cabina por servicio). Pasos de 30 min. */
function freeServiceSlots(svc, date) {
  if (!svc || !S.settings.openDays.includes(weekday(date))) return [];
  const out = [];
  for (let m = S.settings.openHour * 60; m + svc.duration <= S.settings.closeHour * 60; m += 30) {
    if (isPast(date, fromMin(m))) continue;
    if (serviceBusy(svc.id, date, fromMin(m), svc.duration)) continue;
    out.push(fromMin(m));
  }
  return out;
}
function serviceBusy(serviceId, date, time, duration, exceptId) {
  return S.appointments.some(a => a.id !== exceptId && a.serviceId === serviceId && a.date === date && a.status === 'confirmada' &&
    overlaps(toMin(time), duration, toMin(a.time), a.duration));
}

/* =========================================================================
 * REGLAS: acciones (modifican el estado)
 * ========================================================================= */
/** Genera las sesiones de una semana a partir del horario semanal (una sola vez por semana). */
function ensureWeek(monday) {
  if (S.generatedWeeks.includes(monday)) return;
  for (const t of S.templates) S.sessions.push(sessionFromTemplate(t, addDays(monday, t.weekday - 1)));
  S.generatedWeeks.push(monday);
  syncFixed();
  save();
}
function sessionFromTemplate(t, date) {
  return { id: uid(), templateId: t.id, kind: 'grupo', date, time: t.time, duration: t.duration, title: t.title, monitorId: t.monitorId, capacity: t.capacity, status: 'normal' };
}

/** Coloca las reservas de las horas fijas en las sesiones futuras ya generadas. */
function syncFixed() {
  const now = new Date();
  for (const u of S.users) {
    if (!u.active || !u.fixedSlots?.length) continue;
    for (const fs of u.fixedSlots) {
      for (const s of S.sessions) {
        if (s.kind !== 'grupo' || s.status === 'cerrada' || weekday(s.date) !== fs.weekday || s.time !== fs.time) continue;
        if (startsAt(s.date, s.time) < now) continue;
        if (S.bookings.some(b => b.sessionId === s.id && b.userId === u.id)) continue; // ya existe (aunque esté desbloqueada)
        if (taken(s) >= s.capacity) continue;
        S.bookings.push({ id: uid(), sessionId: s.id, userId: u.id, source: 'fijo', status: 'confirmada', createdAt: Date.now() });
      }
    }
  }
}

/** Quita reservas fijas futuras que ya no corresponden a una hora fija del usuario. */
function pruneFixed(u) {
  const now = new Date();
  S.bookings = S.bookings.filter(b => {
    if (b.userId !== u.id || b.source !== 'fijo') return true;
    const s = byId(S.sessions, b.sessionId);
    if (!s || startsAt(s.date, s.time) < now) return true;
    return u.active && u.fixedSlots.some(fs => fs.weekday === weekday(s.date) && fs.time === s.time);
  });
}

function useBono(bono) { if (bono) bono.remaining -= 1; return bono?.id || null; }
function refundBono(id) { const b = byId(S.userBonos, id); if (b) b.remaining = Math.min(b.total, b.remaining + 1); }

function bookSession(u, s, ev) {
  S.bookings.push({ id: uid(), sessionId: s.id, userId: u.id, source: 'manual', status: 'confirmada', userBonoId: useBono(ev.bono), createdAt: Date.now() });
}

/** Cancelar una reserva. Si es fija pasa a "liberada" (desbloqueada) para no volver a crearse. */
function releaseBooking(b) {
  if (b.userBonoId) { refundBono(b.userBonoId); b.userBonoId = null; }
  b.status = b.source === 'fijo' ? 'liberada' : 'cancelada';
  const s = byId(S.sessions, b.sessionId);
  if (s?.kind === 'individual') { // el entreno personal desaparece al cancelarlo
    S.sessions = S.sessions.filter(x => x.id !== s.id);
    S.bookings = S.bookings.filter(x => x.sessionId !== s.id);
  }
}

/** Cerrar una sesión: las reservas fijas se retiran (vuelven si se reabre), las manuales se anulan y se devuelve el bono. */
function closeSession(s) {
  for (const b of confirmedOf(s)) {
    if (b.userBonoId) refundBono(b.userBonoId);
    if (b.source === 'fijo') S.bookings = S.bookings.filter(x => x.id !== b.id);
    else { b.status = 'anulada'; b.userBonoId = null; }
  }
}

function deleteSessions(ids) {
  for (const b of S.bookings) if (ids.includes(b.sessionId) && b.userBonoId && b.status === 'confirmada') refundBono(b.userBonoId);
  S.sessions = S.sessions.filter(s => !ids.includes(s.id));
  S.bookings = S.bookings.filter(b => !ids.includes(b.sessionId));
}

/* =========================================================================
 * INTERFAZ: utilidades
 * ========================================================================= */
function toast(msg, type = '') {
  const el = document.createElement('div');
  el.textContent = msg; if (type) el.className = type;
  const box = $('#toast'), d = $('#modal');
  (d.open ? d : document.body).append(box); // con el modal abierto, el aviso debe ir por encima del fondo oscuro
  box.append(el);
  setTimeout(() => el.remove(), 3500);
}
function logoHTML(big = false) {
  return `<img src="assets/logo.png" alt="${esc(S.settings.centerName)}" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="logo-fallback" hidden>NF</span>${big ? '' : `<span>${esc(S.settings.centerName)}</span>`}`;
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
  if (s.status === 'cerrada') return '<span class="badge">Cerrada</span>';
  return '';
}
function options(list, selected, { empty } = {}) {
  return (empty != null ? `<option value="">${esc(empty)}</option>` : '') +
    list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
}
function field(label, input, cls = '') { return `<div class="field ${cls}"><label>${esc(label)}</label>${input}</div>`; }
function modalHead(title) { return `<div class="modal-head"><h2>${esc(title)}</h2><button class="x" type="button" data-act="close-modal" aria-label="Cerrar">×</button></div>`; }
function openModal(html) { const d = $('#modal'); $('.modal-body', d).innerHTML = html; if (!d.open) d.showModal(); }
function closeModal() { const d = $('#modal'); if (d.open) d.close(); }
function weekNav() {
  const end = addDays(ui.week, 6);
  const f = s => fromISO(s).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  return `<div class="weeknav">
    <button class="btn ghost sm" data-act="week" data-d="-7" aria-label="Semana anterior">‹</button>
    <b>${f(ui.week)} – ${f(end)}</b>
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
        resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = reject; img.src = fr.result;
    };
    fr.onerror = reject; fr.readAsDataURL(file);
  });
}

/* =========================================================================
 * VISTAS
 * ========================================================================= */
const NAV_ADMIN = [['admin-home', 'Panel'], ['admin-schedule', 'Horario'], ['admin-users', 'Usuarios'], ['admin-monitors', 'Monitores'],
  ['admin-appointments', 'Citas'], ['admin-bonos', 'Bonos'], ['admin-news', 'Noticias'], ['admin-settings', 'Ajustes']];
function navClient() {
  const nav = [['home', 'Inicio'], ['book', 'Reservar'], ['mine', 'Mis reservas'], ['services', 'Quiromasaje y presoterapia']];
  if (planOf(me())?.individual) nav.push(['personal', 'Entreno personal']);
  nav.push(['bonos', 'Mis bonos'], ['news', 'Noticias']);
  return nav;
}

function render() {
  const u = me();
  if (!u) { $('#app').innerHTML = viewLogin(); return; }
  const nav = u.role === 'admin' ? NAV_ADMIN : navClient();
  const hidden = u.role === 'admin' ? ['admin-template'] : [];
  if (!nav.some(([id]) => id === ui.view) && !hidden.includes(ui.view)) ui.view = nav[0][0];
  const body = VIEWS[ui.view]();
  $('#app').innerHTML = `
    <header class="top">
      <div class="top-inner">
        <div class="brand">${logoHTML()}</div>
        <div class="who"><span>${esc(u.name)}</span><button class="btn ghost sm" data-act="logout">Salir</button></div>
      </div>
      <nav class="tabs">${nav.map(([id, l]) => `<button class="tab" data-act="nav" data-view="${id}" ${id === ui.view || (id === 'admin-schedule' && ui.view === 'admin-template') ? 'aria-current="page"' : ''}>${esc(l)}</button>`).join('')}</nav>
    </header>
    <main>${body}</main>`;
}

function viewLogin() {
  const admins = S.users.filter(u => u.role === 'admin');
  const cl = clients().filter(u => u.active);
  const pick = u => `<button class="card userpick" data-act="login" data-id="${u.id}">
      <span class="av av-md">${esc(initials(u.name))}</span>
      <span><b>${esc(u.name)}</b><br><span class="small muted">${u.role === 'admin' ? 'Administración' : `${esc(planOf(u)?.name || 'Sin plan')} · ${esc(weeklyLabel(planOf(u)))}`}</span></span></button>`;
  return `<div class="login">
    <div class="logo-big">${logoHTML(true)}<h1 style="margin-top:.75rem">${esc(S.settings.centerName)}</h1></div>
    <div class="notice"><b>Modo demostración.</b> No hay contraseñas: eliges con qué usuario entrar. Los datos se guardan solo en este navegador.</div>
    <h3>Administración</h3>${admins.map(pick).join('')}
    <h3 style="margin-top:1.25rem">Clientes</h3>${cl.map(pick).join('') || '<p class="muted">No hay clientes activos.</p>'}
  </div>`;
}

const VIEWS = {
  /* ---------------- CLIENTE ---------------- */
  home() {
    const u = me(); const p = planOf(u);
    ensureWeek(mondayOf(todayISO()));
    const used = weekUsed(u.id, mondayOf(todayISO()));
    const upcoming = myUpcoming(u).slice(0, 4);
    const bonos = S.userBonos.filter(b => b.userId === u.id && b.remaining > 0 && (!b.expiresAt || b.expiresAt >= todayISO()));
    const pct = p?.weekly ? Math.min(100, used / p.weekly * 100) : 0;
    return `<h1>Hola, ${esc(u.name.split(' ')[0])}</h1>
    <div class="grid">
      <div class="card">
        <div class="row spread"><h3 style="margin:0">Tu plan</h3>${planChip(p)}</div>
        <p class="muted small" style="margin:.4rem 0">${esc(weeklyLabel(p))}${p?.individual ? ' · incluye entreno personal' : ''}</p>
        ${p?.weekly ? `<b>${used} de ${p.weekly}</b> sesiones usadas esta semana<div class="bar"><i style="width:${pct}%"></i></div>` : p ? `<b>${used}</b> sesiones esta semana` : '<p class="small">Pide en recepción que te asignen un plan o un bono.</p>'}
        ${u.fixedSlots.length ? `<p class="small" style="margin-top:.75rem"><b>Horas fijas:</b> ${u.fixedSlots.map(f => `${DAYS_SHORT[f.weekday - 1]} ${f.time}`).join(', ')}</p>` : ''}
        ${bonos.length ? `<p class="small"><b>Bonos:</b> ${bonos.map(b => `${esc(b.name)} (${b.remaining})`).join(', ')}</p>` : ''}
      </div>
      <div class="card">
        <div class="row spread"><h3 style="margin:0">Próximas</h3><button class="linkbtn small" data-act="nav" data-view="mine">Ver todas</button></div>
        ${upcoming.length ? `<ul class="list">${upcoming.map(x => `<li><span class="grow"><b>${esc(x.title)}</b><br><span class="small muted">${fmtDate(x.date)} · ${x.time}</span></span>${x.badge}</li>`).join('')}</ul>` : '<p class="muted small" style="margin-top:.5rem">No tienes nada reservado.</p>'}
        <div class="row" style="margin-top:.75rem"><button class="btn sm" data-act="nav" data-view="book">Reservar sesión</button></div>
      </div>
    </div>
    <div class="section"><div class="section-head"><h2>Mural de noticias</h2></div>${newsList(3)}</div>`;
  },

  book() {
    const u = me(); const p = planOf(u);
    ensureWeek(ui.week);
    const used = weekUsed(u.id, ui.week);
    const today = todayISO();
    let html = `<h1>Reservar sesión</h1>${weekNav()}
      <p class="muted small">${p ? `Plan ${esc(p.name)}: ${p.weekly == null ? 'sin límite semanal' : `${used} de ${p.weekly} sesiones usadas esta semana`}.` : 'No tienes plan: necesitas un bono de sesiones.'}
      Las sesiones <span class="badge free">Gratuita</span> no gastan sesiones.</p><div class="week">`;
    for (let i = 0; i < 7; i++) {
      const date = addDays(ui.week, i);
      const list = S.sessions.filter(s => s.date === date && s.kind === 'grupo').sort((a, b) => a.time.localeCompare(b.time));
      html += `<section class="day ${date === today ? 'today' : ''}"><h3>${fmtDate(date)}</h3>${list.map(s => sessionCardClient(s, u)).join('') || '<div class="empty">Sin sesiones</div>'}</section>`;
    }
    return html + '</div>';
  },

  mine() {
    const u = me();
    const items = myUpcoming(u, true);
    const now = new Date();
    const past = S.bookings.filter(b => b.userId === u.id && b.status === 'confirmada')
      .map(b => ({ b, s: byId(S.sessions, b.sessionId) })).filter(x => x.s && startsAt(x.s.date, x.s.time) < now)
      .sort((a, b) => (b.s.date + b.s.time).localeCompare(a.s.date + a.s.time)).slice(0, 10);
    return `<h1>Mis reservas</h1>
      <p class="muted small">Tus <b>horas fijas</b> se reservan solas cada semana. Si un día no puedes venir, <b>desbloquéala</b>: la plaza queda libre para otra persona y recuperas esa sesión para usarla otro día de la misma semana.
      ${num(S.settings.cancelHours) ? `Se puede cancelar o desbloquear hasta ${num(S.settings.cancelHours)} h antes.` : ''}</p>
      <div class="card">${items.length ? `<ul class="list">${items.map(x => `<li><span class="grow"><b>${esc(x.title)}</b> ${x.badge}<br><span class="small muted">${fmtLong(x.date)} · ${x.time}${x.extra ? ' · ' + x.extra : ''}</span></span>${x.actions}</li>`).join('')}</ul>` : '<p class="muted">No tienes reservas próximas.</p>'}</div>
      ${past.length ? `<div class="section"><h2>Historial reciente</h2><div class="card"><ul class="list">${past.map(({ s }) => `<li><span class="grow">${esc(s.title)}<br><span class="small muted">${fmtDate(s.date)} · ${s.time}</span></span></li>`).join('')}</ul></div></div>` : ''}`;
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
        ${bono ? `<p class="small"><span class="badge ok">Bono</span> Tienes ${bono.remaining} ${esc(svc.name.toLowerCase())}(s) en "${esc(bono.name)}".</p>` : ''}
        <h3>Horas libres · ${fmtLong(ui.svcDate)}</h3>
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
        <h3>Horas libres · ${fmtLong(ui.personalDate)}</h3>
        ${hours.length ? `<div class="slots">${hours.map(t => `<button class="btn ghost sm" data-act="personal-slot" data-time="${t}" ${q.ok ? '' : 'disabled'}>${t}</button>`).join('')}</div>` : '<p class="muted">No hay horas libres este día.</p>'}
      </div>`;
  },

  bonos() {
    const u = me();
    const mine = S.userBonos.filter(b => b.userId === u.id).sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
    return `<h1>Mis bonos</h1>
      ${mine.length ? `<div class="grid">${mine.map(b => bonoCard(b)).join('')}</div>` : '<p class="muted">No tienes bonos.</p>'}
      <div class="section"><h2>Bonos disponibles</h2><p class="muted small">Pídelos en recepción.</p>
      <div class="grid">${S.bonoTypes.map(t => `<div class="card"><b>${esc(t.name)}</b><div class="price">${money(t.price)}</div><span class="small muted">${t.uses} × ${esc(scopeLabel(t.scope))}${t.validityDays ? ` · válido ${t.validityDays} días` : ''}</span></div>`).join('')}</div></div>`;
  },

  news() { return `<h1>Mural de noticias</h1>${newsList()}`; },

  /* ---------------- ADMINISTRACIÓN ---------------- */
  'admin-home'() {
    const today = todayISO();
    ensureWeek(mondayOf(today));
    const sessions = S.sessions.filter(s => s.date === today).sort((a, b) => a.time.localeCompare(b.time));
    const appts = S.appointments.filter(a => a.date === today && a.status === 'confirmada').sort((a, b) => a.time.localeCompare(b.time));
    const pending = S.appointments.filter(a => a.status === 'confirmada' && !a.paid && !a.userBonoId);
    const pendingBonos = S.userBonos.filter(b => !b.paid);
    const debt = pending.reduce((t, a) => t + a.price, 0) + pendingBonos.reduce((t, b) => t + b.price, 0);
    return `<h1>${esc(fmtLong(today))}</h1>
      <div class="stats">
        <div class="stat"><b>${clients().filter(u => u.active).length}</b><span>Clientes activos</span></div>
        <div class="stat"><b>${sessions.filter(s => s.status !== 'cerrada').length}</b><span>Sesiones hoy</span></div>
        <div class="stat"><b>${sessions.reduce((t, s) => t + taken(s), 0)}</b><span>Reservas hoy</span></div>
        <div class="stat"><b>${money(debt)}</b><span>Pendiente de cobro</span></div>
      </div>
      <div class="grid">
        <div class="card"><h3>Sesiones de hoy</h3>${sessions.length ? `<ul class="list">${sessions.map(s => `<li class="clickable" data-act="edit-session" data-id="${s.id}" style="cursor:pointer">
          <b style="width:3.2rem">${s.time}</b><span class="grow">${esc(s.title)} ${statusBadge(s)}<br><span class="small muted">${confirmedOf(s).map(b => esc(userName(b.userId))).join(', ') || 'Sin reservas'}</span></span>
          <span class="small muted">${taken(s)}/${s.capacity}</span></li>`).join('')}</ul>` : '<p class="muted">No hay sesiones hoy.</p>'}</div>
        <div class="card"><h3>Citas de hoy</h3>${appts.length ? `<ul class="list">${appts.map(a => `<li><b style="width:3.2rem">${a.time}</b><span class="grow">${esc(a.serviceName)}<br><span class="small muted">${esc(userName(a.userId))}</span></span>${payBadge(a)}</li>`).join('')}</ul>` : '<p class="muted">No hay citas hoy.</p>'}</div>
      </div>`;
  },

  'admin-schedule'() {
    ensureWeek(ui.week);
    const today = todayISO();
    let html = `<div class="section-head"><h1 style="margin:0">Horario</h1>
      <div class="row"><button class="btn ghost sm" data-act="nav" data-view="admin-template">Horario semanal fijo</button><button class="btn sm" data-act="new-session">Nueva sesión puntual</button></div></div>
      ${weekNav()}<p class="muted small">Pulsa una sesión para cambiar monitor, plazas, marcarla como <span class="badge free">Gratuita</span> o <span class="badge">Cerrada</span>, o gestionar asistentes.</p><div class="week">`;
    for (let i = 0; i < 7; i++) {
      const date = addDays(ui.week, i);
      const list = S.sessions.filter(s => s.date === date).sort((a, b) => a.time.localeCompare(b.time));
      html += `<section class="day ${date === today ? 'today' : ''}"><h3>${fmtDate(date)}</h3>${list.map(s => {
        const mon = monitorOf(s.monitorId); const n = taken(s);
        const who = s.kind === 'individual' ? confirmedOf(s).map(b => esc(userName(b.userId))).join(', ') : `${n}/${s.capacity} plazas`;
        return `<article class="session clickable st-${s.status} k-${s.kind}" data-act="edit-session" data-id="${s.id}">
          <div class="s-time">${s.time}<small>${s.duration}'</small></div>
          <div><div class="s-title">${esc(s.title)} ${statusBadge(s)}</div>
          <div class="s-mon">${avatar(mon, 'sm')} ${esc(mon?.name || 'Sin monitor')}</div>
          <div class="s-occ">${who}</div>${s.kind === 'grupo' ? `<div class="bar"><i style="width:${Math.min(100, n / s.capacity * 100)}%"></i></div>` : ''}</div></article>`;
      }).join('') || '<div class="empty">Sin sesiones</div>'}</section>`;
    }
    return html + '</div>';
  },

  'admin-template'() {
    const rows = [...S.templates].sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time));
    return `<div class="section-head"><h1 style="margin:0">Horario semanal fijo</h1>
      <div class="row"><button class="btn ghost sm" data-act="nav" data-view="admin-schedule">← Volver al horario</button><button class="btn sm" data-act="edit-template">Añadir clase</button></div></div>
      <p class="muted small">Estas clases se repiten todas las semanas. Los cambios se aplican a las sesiones futuras; las que ya editaste a mano también se actualizan.</p>
      <div class="table-wrap"><table><thead><tr><th>Día</th><th>Hora</th><th>Clase</th><th>Monitor</th><th>Plazas</th><th>Fijos</th><th></th></tr></thead><tbody>
      ${rows.map(t => {
        const fixed = S.users.filter(u => u.active && u.fixedSlots.some(f => f.weekday === t.weekday && f.time === t.time)).length;
        return `<tr><td>${DAYS[t.weekday - 1]}</td><td>${t.time}</td><td>${esc(t.title)}</td><td>${esc(monitorOf(t.monitorId)?.name || '—')}</td><td class="num">${t.capacity}</td><td class="num">${fixed}</td>
        <td><button class="btn ghost sm" data-act="edit-template" data-id="${t.id}">Editar</button></td></tr>`;
      }).join('') || '<tr><td colspan="7" class="muted">No hay clases.</td></tr>'}</tbody></table></div>`;
  },

  'admin-users'() {
    const list = [...S.users].sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'admin' ? -1 : 1));
    return `<div class="section-head"><h1 style="margin:0">Usuarios</h1><button class="btn sm" data-act="edit-user">Alta de usuario</button></div>
      <div class="field"><input type="search" placeholder="Buscar por nombre, email o teléfono…" data-filter="users"></div>
      <div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Plan</th><th>Horas fijas</th><th>Bonos</th><th>Estado</th><th></th></tr></thead><tbody>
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
      <div class="row" style="margin-bottom:1rem">${tab('proximas', 'Próximas')}${tab('pendientes', 'Pendientes de cobro')}${tab('pasadas', 'Pasadas')}</div>
      <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Hora</th><th>Servicio</th><th>Cliente</th><th>Importe</th><th>Pago</th><th></th></tr></thead><tbody>
      ${list.map(a => `<tr><td>${fmtDate(a.date)}</td><td>${a.time}</td><td>${esc(a.serviceName)}</td><td>${esc(userName(a.userId))}</td>
        <td class="num">${a.userBonoId ? '—' : money(a.price)}</td><td>${payBadge(a)}</td>
        <td class="row">${!a.paid && !a.userBonoId ? `<button class="btn sm" data-act="appt-paid" data-id="${a.id}">Cobrado</button>` : ''}
        ${!isPast(a.date, a.time) ? `<button class="btn ghost sm" data-act="appt-cancel" data-id="${a.id}">Cancelar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No hay citas.</td></tr>'}
      </tbody></table></div>`;
  },

  'admin-bonos'() {
    const sold = [...S.userBonos].sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
    return `<div class="section-head"><h1 style="margin:0">Bonos</h1><button class="btn sm" data-act="edit-bonotype">Nuevo tipo de bono</button></div>
      <p class="muted small">Un bono es un paquete de usos que se vende a un cliente: de quiromasaje, de presoterapia o de sesiones de entreno extra (se gastan cuando el cliente supera su cupo semanal o no tiene plan). Para vender uno, entra en el usuario.</p>
      <div class="table-wrap"><table><thead><tr><th>Bono</th><th>Para</th><th>Usos</th><th>Precio</th><th>Validez</th><th></th></tr></thead><tbody>
      ${S.bonoTypes.map(t => `<tr><td><b>${esc(t.name)}</b></td><td>${esc(scopeLabel(t.scope))}</td><td class="num">${t.uses}</td><td class="num">${money(t.price)}</td>
        <td>${t.validityDays ? `${t.validityDays} días` : 'Sin caducidad'}</td><td><button class="btn ghost sm" data-act="edit-bonotype" data-id="${t.id}">Editar</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No hay tipos de bono.</td></tr>'}
      </tbody></table></div>
      <div class="section"><h2>Bonos vendidos</h2>
      <div class="table-wrap"><table><thead><tr><th>Cliente</th><th>Bono</th><th>Quedan</th><th>Caduca</th><th>Pago</th><th></th></tr></thead><tbody>
      ${sold.map(b => `<tr><td>${esc(userName(b.userId))}</td><td>${esc(b.name)}</td><td class="num">${b.remaining}/${b.total}</td>
        <td>${b.expiresAt ? (b.expiresAt < todayISO() ? `<span class="badge bad">Caducado</span>` : fmtDate(b.expiresAt)) : '—'}</td>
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
        <label>Días de apertura</label><div class="row">${DAYS.map((d, i) => `<label class="check"><input type="checkbox" name="openDays" value="${i + 1}" ${st.openDays.includes(i + 1) ? 'checked' : ''}>${d}</label>`).join('')}</div>
        <div class="actions"><button class="btn">Guardar ajustes</button></div>
      </form>
      <div class="section"><div class="section-head"><h2>Planes</h2><button class="btn sm" data-act="edit-plan">Nuevo plan</button></div>
      <div class="table-wrap"><table><thead><tr><th>Plan</th><th>Sesiones/semana</th><th>Entreno personal</th><th>Clientes</th><th></th></tr></thead><tbody>
      ${S.plans.map(p => `<tr><td>${planChip(p)}</td><td>${p.weekly == null ? 'Ilimitado' : p.weekly}</td><td>${p.individual ? 'Sí' : 'No'}</td>
        <td class="num">${S.users.filter(u => u.planId === p.id).length}</td><td><button class="btn ghost sm" data-act="edit-plan" data-id="${p.id}">Editar</button></td></tr>`).join('')}
      </tbody></table></div></div>
      <div class="section"><div class="section-head"><h2>Servicios</h2><button class="btn sm" data-act="edit-service">Nuevo servicio</button></div>
      <div class="table-wrap"><table><thead><tr><th>Servicio</th><th>Precio</th><th>Duración</th><th></th></tr></thead><tbody>
      ${S.services.map(s => `<tr><td>${esc(s.name)}</td><td class="num">${money(s.price)}</td><td>${s.duration} min</td><td><button class="btn ghost sm" data-act="edit-service" data-id="${s.id}">Editar</button></td></tr>`).join('')}
      </tbody></table></div></div>
      <div class="section"><h2>Copia de seguridad</h2>
        <p class="muted small">Los datos están guardados solo en este navegador. Descarga una copia con frecuencia.</p>
        <div class="row"><button class="btn ghost" data-act="export">Descargar copia</button>
        <label class="btn ghost" style="margin:0">Restaurar copia<input type="file" accept="application/json" data-change="import" hidden></label>
        <button class="btn danger" data-act="reset">Volver a los datos de ejemplo</button></div></div>`;
  },
};

/* ---------- piezas reutilizadas por las vistas ---------- */
function sessionCardClient(s, u) {
  const mon = monitorOf(s.monitorId);
  const n = taken(s);
  const mine = S.bookings.find(b => b.sessionId === s.id && b.userId === u.id && (b.status === 'confirmada' || b.status === 'liberada'));
  let act = '';
  if (mine?.status === 'confirmada') {
    act = `<span class="badge ok">${mine.source === 'fijo' ? 'Tu hora fija' : 'Reservada'}</span>${mine.userBonoId ? '<span class="badge">con bono</span>' : ''}`;
    if (canModify(s.date, s.time)) act += `<button class="btn ghost sm" data-act="release" data-id="${mine.id}">${mine.source === 'fijo' ? 'Desbloquear' : 'Cancelar'}</button>`;
  } else {
    const ev = evalBooking(u, s);
    if (mine?.status === 'liberada') act = '<span class="badge warn">Desbloqueada</span>';
    if (ev.ok) act += `<button class="btn sm" data-act="${mine ? 'reblock' : 'book'}" data-id="${mine ? mine.id : s.id}">${mine ? 'Volver a bloquear' : 'Reservar'}</button>${ev.bono ? '<span class="small muted">gasta 1 del bono</span>' : ''}`;
    else if (s.status !== 'cerrada') act += `<span class="small muted">${esc(ev.reason)}</span>`;
  }
  return `<article class="session st-${s.status}">
    <div class="s-time">${s.time}<small>${s.duration}'</small></div>
    <div><div class="s-title">${esc(s.title)} ${statusBadge(s)}</div>
      <div class="s-mon">${avatar(mon, 'sm')} ${esc(mon?.name || 'Monitor por confirmar')}</div>
      ${s.status === 'cerrada' ? '' : `<div class="s-occ">${Math.max(0, s.capacity - n)} plazas libres de ${s.capacity}</div>`}</div>
    <div class="s-act">${act}</div></article>`;
}

/** Próximas reservas y citas del usuario, normalizadas para listarlas. */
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
      if (b.status === 'confirmada') actions = `<button class="btn ghost sm" data-act="release" data-id="${b.id}">${b.source === 'fijo' ? 'Desbloquear' : 'Cancelar'}</button>`;
      else if (evalBooking(u, s).ok) actions = `<button class="btn sm" data-act="reblock" data-id="${b.id}">Volver a bloquear</button>`;
    }
    out.push({ date: s.date, time: s.time, title: s.title, badge, actions, extra: mon ? `con ${esc(mon.name)}` : '' });
  }
  for (const a of S.appointments) {
    if (a.userId !== u.id || a.status !== 'confirmada' || startsAt(a.date, a.time) < now) continue;
    const actions = withActions && canModify(a.date, a.time) ? `<button class="btn ghost sm" data-act="appt-cancel" data-id="${a.id}">Cancelar</button>` : '';
    out.push({ date: a.date, time: a.time, title: a.serviceName, badge: payBadge(a), actions, extra: `${a.duration} min` });
  }
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

function payBadge(a) {
  if (a.userBonoId) return '<span class="badge ok">Bono</span>';
  return a.paid ? '<span class="badge ok">Pagado</span>' : `<span class="badge warn">Pendiente ${money(a.price)}</span>`;
}

function bonoCard(b) {
  const expired = b.expiresAt && b.expiresAt < todayISO();
  return `<div class="card"><div class="row spread"><b>${esc(b.name)}</b>${expired ? '<span class="badge bad">Caducado</span>' : b.remaining ? '<span class="badge ok">Activo</span>' : '<span class="badge">Agotado</span>'}</div>
    <div class="price">${b.remaining} <span class="small muted">de ${b.total}</span></div>
    <span class="small muted">${esc(scopeLabel(b.scope))}${b.expiresAt ? ` · caduca ${fmtDate(b.expiresAt)}` : ''}</span>
    <div class="bar"><i style="width:${b.total ? b.remaining / b.total * 100 : 0}%"></i></div></div>`;
}

function newsList(limit, admin = false) {
  let list = [...S.news].sort((a, b) => (b.pinned - a.pinned) || b.date.localeCompare(a.date));
  if (limit) list = list.slice(0, limit);
  if (!list.length) return '<p class="muted">Todavía no hay noticias.</p>';
  return `<div class="news">${list.map(n => `<article class="${n.pinned ? 'pinned' : ''}">${n.image ? `<img src="${esc(n.image)}" alt="">` : ''}
    <div class="nbody"><div class="row spread"><h3 style="margin:0">${esc(n.title)}</h3>${n.pinned ? '<span class="badge">Fijada</span>' : ''}</div>
    <p class="small muted" style="margin:.2rem 0 .6rem">${fmtLong(n.date)}</p><p>${esc(n.body)}</p>
    ${admin ? `<button class="btn ghost sm" data-act="edit-news" data-id="${n.id}">Editar</button>` : ''}</div></article>`).join('')}</div>`;
}

/* =========================================================================
 * MODALES (formularios de edición)
 * ========================================================================= */
const monitorOptions = (sel, list = S.monitors) => options(list.map(m => [m.id, m.name]), sel, { empty: 'Sin monitor' });
const STATUS_OPTS = [['normal', 'Normal (cuenta en el plan)'], ['gratuita', 'Gratuita (no gasta sesión)'], ['cerrada', 'Cerrada (no se puede reservar)']];

function modalSession(id) {
  const s = byId(S.sessions, id);
  const isNew = !s;
  const v = s || { date: ui.week < todayISO() ? todayISO() : ui.week, time: '10:00', duration: 60, title: '', monitorId: '', capacity: 8, status: 'normal', kind: 'grupo' };
  const attendees = s ? confirmedOf(s) : [];
  const freed = s ? S.bookings.filter(b => b.sessionId === s.id && b.status === 'liberada') : [];
  const candidates = clients().filter(u => u.active && !attendees.some(b => b.userId === u.id));
  openModal(`${modalHead(isNew ? 'Nueva sesión puntual' : `${v.title} · ${fmtDate(v.date)}`)}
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
      <div class="actions">${s ? '<button type="button" class="btn danger" data-act="delete-session" data-id="' + s.id + '">Eliminar sesión</button>' : ''}<button class="btn">Guardar</button></div>
    </form>
    ${s && s.kind === 'grupo' ? `<h3 style="margin-top:1.25rem">Asistentes (${attendees.length}/${s.capacity})</h3>
      <ul class="list">${attendees.map(b => `<li><span class="grow">${esc(userName(b.userId))} ${b.source === 'fijo' ? '<span class="badge ok">Fija</span>' : ''}${b.userBonoId ? '<span class="badge">Bono</span>' : ''}</span>
        <button class="btn ghost sm" data-act="admin-release" data-id="${b.id}" data-session="${s.id}">Quitar</button></li>`).join('') || '<li class="muted">Nadie apuntado.</li>'}</ul>
      ${freed.length ? `<p class="small muted">Desbloqueada por: ${freed.map(b => esc(userName(b.userId))).join(', ')}</p>` : ''}
      ${s.status !== 'cerrada' && !isPast(s.date, s.time) ? `<form data-form="admin-add-booking" data-id="${s.id}" class="row" style="margin-top:.5rem">
        <select name="userId" style="flex:1;min-width:180px" required>${options(candidates.map(u => [u.id, u.name]), '', { empty: 'Apuntar a un cliente…' })}</select><button class="btn sm">Apuntar</button></form>` : ''}` : ''}
    ${s && s.kind === 'individual' ? `<p style="margin-top:1rem">Entreno personal de <b>${esc(confirmedOf(s).map(b => userName(b.userId)).join(', ') || '—')}</b></p>` : ''}`);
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
      <div class="actions">${id ? `<button type="button" class="btn danger" data-act="delete-template" data-id="${id}">Eliminar</button>` : ''}<button class="btn">Guardar</button></div>
    </form>`);
}

function modalUser(id) {
  const u = byId(S.users, id) || mkUser({ id: '' });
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
        ${field('Email', `<input name="email" type="email" value="${esc(u.email)}">`)}
        ${field('Teléfono', `<input name="phone" type="tel" value="${esc(u.phone)}">`)}
        ${field('Tipo', `<select name="role">${options([['cliente', 'Cliente'], ['admin', 'Administración']], u.role)}</select>`)}
        ${field('Plan', `<select name="planId">${options(S.plans.map(p => [p.id, `${p.name} · ${weeklyLabel(p)}${p.individual ? ' · personal' : ''}`]), u.planId, { empty: 'Sin plan (solo bonos)' })}</select>`)}
      </div>
      <label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Usuario activo</label>
      <div class="field" style="margin-top:.75rem"><label>Horas fijas (se le reservan automáticamente cada semana)</label>
        ${slots.length ? `<div class="checks">${checks}</div>` : '<p class="muted small">Crea primero el horario semanal.</p>'}</div>
      ${field('Notas internas', `<textarea name="notes">${esc(u.notes)}</textarea>`)}
      <div class="actions">${id && id !== ui.userId ? `<button type="button" class="btn danger" data-act="delete-user" data-id="${id}">Eliminar usuario</button>` : ''}<button class="btn">Guardar</button></div>
    </form>
    ${id ? `<h3 style="margin-top:1.25rem">Bonos</h3>
      <ul class="list">${bonos.map(b => `<li><span class="grow">${esc(b.name)}<br><span class="small muted">Quedan ${b.remaining}/${b.total}${b.expiresAt ? ` · caduca ${fmtDate(b.expiresAt)}` : ''}</span></span>
        ${b.paid ? '<span class="badge ok">Pagado</span>' : '<span class="badge warn">Pendiente</span>'}
        <button class="btn ghost sm" data-act="delete-userbono" data-id="${b.id}" data-user="${id}">Quitar</button></li>`).join('') || '<li class="muted">Sin bonos.</li>'}</ul>
      ${S.bonoTypes.length ? `<form data-form="sell-bono" data-id="${id}" class="row" style="margin-top:.5rem">
        <select name="bonoTypeId" style="flex:1;min-width:180px">${options(S.bonoTypes.map(t => [t.id, `${t.name} · ${money(t.price)}`]), '')}</select>
        <label class="check"><input type="checkbox" name="paid" checked> Pagado</label><button class="btn sm">Añadir bono</button></form>` : ''}` : ''}`);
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
  openModal(`${modalHead(`${svc.name}`)}
    <p><b>${fmtLong(ui.svcDate)}</b> a las <b>${time}</b> · ${svc.duration} min</p>
    <form data-form="appt" data-time="${time}">
      ${bono ? `<label class="check"><input type="radio" name="pay" value="bono" checked> Usar mi bono "${esc(bono.name)}" (quedan ${bono.remaining})</label>
        <label class="check"><input type="radio" name="pay" value="centro"> Pagar en el centro: ${money(svc.price)}</label>`
      : `<p>Precio: <b>${money(svc.price)}</b>, se paga en el centro.</p><input type="hidden" name="pay" value="centro">`}
      <div class="actions"><button type="button" class="btn ghost" data-act="close-modal">Volver</button><button class="btn">Confirmar cita</button></div>
    </form>`);
}

function modalAdminAppt() {
  const svc = S.services[0];
  openModal(`${modalHead('Nueva cita')}
    <form data-form="admin-appt">
      <div class="fields">
        ${field('Cliente', `<select name="userId" required>${options(clients().filter(u => u.active).map(u => [u.id, u.name]), '', { empty: 'Elige…' })}</select>`)}
        ${field('Servicio', `<select name="serviceId">${options(S.services.map(s => [s.id, `${s.name} · ${money(s.price)}`]), svc?.id)}</select>`)}
        ${field('Día', `<input name="date" type="date" required value="${todayISO()}">`)}
        ${field('Hora', '<input name="time" type="time" step="900" required>')}
      </div>
      <label class="check"><input type="checkbox" name="useBono" checked> Usar bono del cliente si tiene</label>
      <label class="check"><input type="checkbox" name="paid"> Ya está pagada</label>
      <div class="actions"><button class="btn">Crear cita</button></div>
    </form>`);
}

function modalPersonal(time) {
  const u = me(); const date = ui.personalDate;
  const free = freeMonitors(date, time, 60);
  const q = evalQuota(u, date);
  openModal(`${modalHead('Entreno personal')}
    <p><b>${fmtLong(date)}</b> a las <b>${time}</b> · 60 min</p>
    <form data-form="personal" data-time="${time}">
      ${field('Monitor', `<select name="monitorId">${options(free.map(m => [m.id, m.name]), free[0]?.id, { empty: 'Que lo asigne el centro' })}</select>`)}
      ${q.bono ? `<p class="small">Se gastará 1 uso de tu bono "${esc(q.bono.name)}".</p>` : ''}
      <div class="actions"><button type="button" class="btn ghost" data-act="close-modal">Volver</button><button class="btn">Reservar</button></div>
    </form>`);
}

/* =========================================================================
 * EVENTOS: clics
 * ========================================================================= */
const ACTIONS = {
  login: d => { ui.userId = d.id; ui.view = null; prefSet(USER_KEY, d.id); render(); },
  logout: () => { ui.userId = null; prefSet(USER_KEY, null); render(); },
  nav: d => { ui.view = d.view; closeModal(); render(); window.scrollTo(0, 0); },
  week: d => { ui.week = addDays(ui.week, num(d.d)); render(); },
  'week-today': () => { ui.week = mondayOf(todayISO()); render(); },
  'close-modal': () => closeModal(),

  /* cliente */
  book: d => {
    const s = byId(S.sessions, d.id); const u = me();
    const ev = evalBooking(u, s);
    if (!ev.ok) return toast(ev.reason, 'error');
    if (ev.bono && !confirm(`Ya has usado las sesiones de tu plan esta semana. ¿Gastar 1 uso del bono "${ev.bono.name}"?`)) return;
    bookSession(u, s, ev); save(); render(); toast(`Reservado: ${s.title}, ${fmtDate(s.date)} a las ${s.time}`);
  },
  release: d => {
    const b = byId(S.bookings, d.id); const s = byId(S.sessions, b?.sessionId);
    if (!b || !s) return;
    if (!canModify(s.date, s.time)) return toast(`Solo se puede cancelar hasta ${S.settings.cancelHours} h antes.`, 'error');
    const fixed = b.source === 'fijo';
    if (!confirm(fixed ? `¿Desbloquear tu hora fija del ${fmtDate(s.date)} a las ${s.time}? La plaza quedará libre para otra persona.` : `¿Cancelar ${s.title} del ${fmtDate(s.date)} a las ${s.time}?`)) return;
    releaseBooking(b); save(); render(); toast(fixed ? 'Hora desbloqueada. Puedes usar esa sesión otro día de la semana.' : 'Reserva cancelada');
  },
  reblock: d => {
    const b = byId(S.bookings, d.id); const s = byId(S.sessions, b?.sessionId); const u = me();
    const ev = evalBooking(u, s);
    if (!ev.ok) return toast(ev.reason, 'error');
    if (ev.bono && !confirm(`Ya has usado las sesiones de tu plan esta semana. ¿Gastar 1 uso del bono "${ev.bono.name}"?`)) return;
    b.status = 'confirmada'; b.userBonoId = useBono(ev.bono); save(); render(); toast('Hora fija bloqueada de nuevo');
  },
  'svc-pick': d => { ui.svcId = d.id; render(); },
  'svc-slot': d => modalApptConfirm(d.time),
  'personal-slot': d => modalPersonal(d.time),
  'appt-cancel': d => {
    const a = byId(S.appointments, d.id); if (!a) return;
    if (!canModify(a.date, a.time)) return toast(`Solo se puede cancelar hasta ${S.settings.cancelHours} h antes.`, 'error');
    if (!confirm(`¿Cancelar la cita de ${a.serviceName} del ${fmtDate(a.date)} a las ${a.time}?`)) return;
    if (a.userBonoId) refundBono(a.userBonoId);
    a.status = 'cancelada'; save(); render(); toast('Cita cancelada');
  },

  /* administración */
  'edit-session': d => modalSession(d.id),
  'new-session': () => modalSession(null),
  'delete-session': d => {
    const s = byId(S.sessions, d.id);
    const n = taken(s);
    if (!confirm(`¿Eliminar esta sesión?${n ? ` Tiene ${n} reserva(s), se anularán.` : ''}`)) return;
    deleteSessions([s.id]); save(); closeModal(); render(); toast('Sesión eliminada');
  },
  'admin-release': d => {
    const b = byId(S.bookings, d.id); if (!b) return;
    if (!confirm(`¿Quitar a ${userName(b.userId)} de esta sesión?`)) return;
    releaseBooking(b); save(); render();
    if (byId(S.sessions, d.session)) modalSession(d.session); else closeModal();
  },
  'edit-template': d => modalTemplate(d.id),
  'delete-template': d => {
    const t = byId(S.templates, d.id);
    const future = S.sessions.filter(s => s.templateId === t.id && !isPast(s.date, s.time));
    const n = future.reduce((acc, s) => acc + taken(s), 0);
    if (!confirm(`¿Eliminar ${t.title} de los ${DAYS[t.weekday - 1].toLowerCase()} a las ${t.time}? Se borrarán ${future.length} sesión(es) futuras${n ? ` con ${n} reserva(s)` : ''}.`)) return;
    S.templates = S.templates.filter(x => x.id !== t.id);
    deleteSessions(future.map(s => s.id));
    save(); closeModal(); render(); toast('Clase eliminada del horario');
  },
  'edit-user': d => modalUser(d.id),
  'delete-user': d => {
    const u = byId(S.users, d.id);
    if (!confirm(`¿Eliminar a ${u.name}? Se borrarán sus reservas futuras. Si solo quieres darle de baja, desmarca "Usuario activo".`)) return;
    const now = new Date();
    S.bookings = S.bookings.filter(b => { if (b.userId !== u.id) return true; const s = byId(S.sessions, b.sessionId); return s && startsAt(s.date, s.time) < now; });
    S.sessions = S.sessions.filter(s => s.kind !== 'individual' || S.bookings.some(b => b.sessionId === s.id));
    S.appointments.forEach(a => { if (a.userId === u.id && startsAt(a.date, a.time) >= now) a.status = 'cancelada'; });
    S.users = S.users.filter(x => x.id !== u.id);
    save(); closeModal(); render(); toast('Usuario eliminado');
  },
  'delete-userbono': d => {
    if (!confirm('¿Quitar este bono al cliente?')) return;
    S.userBonos = S.userBonos.filter(b => b.id !== d.id);
    S.bookings.forEach(b => { if (b.userBonoId === d.id) b.userBonoId = null; });
    save(); render(); modalUser(d.user);
  },
  'edit-monitor': d => modalMonitor(d.id),
  'delete-monitor': d => {
    if (!confirm('¿Eliminar este monitor? Sus clases quedarán "sin monitor".')) return;
    S.monitors = S.monitors.filter(m => m.id !== d.id);
    S.sessions.forEach(s => { if (s.monitorId === d.id) s.monitorId = ''; });
    S.templates.forEach(t => { if (t.monitorId === d.id) t.monitorId = ''; });
    save(); closeModal(); render();
  },
  'appt-filter': d => { ui.apptFilter = d.f; render(); },
  'appt-paid': d => { const a = byId(S.appointments, d.id); a.paid = true; save(); render(); toast('Marcada como cobrada'); },
  'admin-new-appt': () => modalAdminAppt(),
  'edit-bonotype': d => modalBonoType(d.id),
  'delete-bonotype': d => { if (!confirm('¿Eliminar este tipo de bono? Los ya vendidos se mantienen.')) return; S.bonoTypes = S.bonoTypes.filter(t => t.id !== d.id); save(); closeModal(); render(); },
  'bono-paid': d => { byId(S.userBonos, d.id).paid = true; save(); render(); },
  'edit-news': d => modalNews(d.id),
  'delete-news': d => { if (!confirm('¿Eliminar esta noticia?')) return; S.news = S.news.filter(n => n.id !== d.id); save(); closeModal(); render(); },
  'edit-plan': d => modalPlan(d.id),
  'delete-plan': d => {
    const n = S.users.filter(u => u.planId === d.id).length;
    if (n) return toast(`No se puede eliminar: ${n} usuario(s) tienen este plan.`, 'error');
    if (!confirm('¿Eliminar este plan?')) return;
    S.plans = S.plans.filter(p => p.id !== d.id); save(); closeModal(); render();
  },
  'edit-service': d => modalService(d.id),
  'delete-service': d => {
    if (S.appointments.some(a => a.serviceId === d.id && a.status === 'confirmada' && a.date >= todayISO())) return toast('Tiene citas próximas: cancélalas antes.', 'error');
    if (!confirm('¿Eliminar este servicio?')) return;
    S.services = S.services.filter(s => s.id !== d.id); save(); closeModal(); render();
  },
  export: () => {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `nf-copia-${todayISO()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  reset: () => {
    if (!confirm('Se borrarán TODOS los datos y se cargarán los de ejemplo. ¿Seguro?')) return;
    S = seed(); save(); ui.userId = null; prefSet(USER_KEY, null); render();
  },
};

/* =========================================================================
 * EVENTOS: formularios
 * ========================================================================= */
const FORMS = {
  session(fd, f) {
    const id = f.dataset.id;
    const s = byId(S.sessions, id) || { id: uid(), kind: 'grupo', templateId: null, status: 'normal', capacity: 1 };
    const prevStatus = s.status;
    Object.assign(s, {
      title: fd.get('title').trim(), date: fd.get('date'), time: fd.get('time'), duration: num(fd.get('duration'), 60),
      monitorId: fd.get('monitorId') || '',
    });
    if (s.kind === 'grupo') {
      const cap = num(fd.get('capacity'), 1);
      if (id && cap < taken(s)) return toast(`Hay ${taken(s)} personas apuntadas: no puedes bajar a ${cap} plazas.`, 'error');
      s.capacity = cap; s.status = fd.get('status');
    }
    if (!id) S.sessions.push(s);
    if (s.status === 'cerrada' && prevStatus !== 'cerrada') {
      const n = taken(s);
      if (n && !confirm(`Al cerrarla se anulan ${n} reserva(s). ¿Continuar?`)) { s.status = prevStatus; return; }
      closeSession(s);
    }
    syncFixed(); save(); render(); modalSession(s.id); toast('Sesión guardada');
  },
  'admin-add-booking'(fd, f) {
    const s = byId(S.sessions, f.dataset.id); const u = byId(S.users, fd.get('userId'));
    if (!u) return;
    const ev = evalBooking(u, s);
    if (!ev.ok) {
      if (!ev.limit) return toast(ev.reason, 'error');
      if (!confirm(`${u.name}: ${ev.reason}. ¿Apuntarle igualmente (sin gastar bono)?`)) return;
      bookSession(u, s, {});
    } else bookSession(u, s, ev);
    save(); render(); modalSession(s.id);
  },
  template(fd, f) {
    const id = f.dataset.id;
    const t = byId(S.templates, id) || { id: uid() };
    const before = { weekday: t.weekday, time: t.time };
    Object.assign(t, {
      weekday: num(fd.get('weekday'), 1), time: fd.get('time'), duration: num(fd.get('duration'), 60),
      title: fd.get('title').trim(), monitorId: fd.get('monitorId') || '', capacity: num(fd.get('capacity'), 8),
    });
    if (!id) {
      S.templates.push(t);
      for (const monday of S.generatedWeeks) { // añadir a semanas ya generadas (solo futuro)
        const date = addDays(monday, t.weekday - 1);
        if (!isPast(date, t.time)) S.sessions.push(sessionFromTemplate(t, date));
      }
    } else {
      const moved = before.weekday !== t.weekday || before.time !== t.time;
      for (const s of S.sessions.filter(x => x.templateId === t.id && !isPast(x.date, x.time))) {
        if (moved) { deleteSessions([s.id]); continue; }
        Object.assign(s, { duration: t.duration, title: t.title, monitorId: t.monitorId, capacity: Math.max(t.capacity, taken(s)) });
      }
      if (moved) for (const monday of S.generatedWeeks) {
        const date = addDays(monday, t.weekday - 1);
        if (!isPast(date, t.time)) S.sessions.push(sessionFromTemplate(t, date));
      }
      if (moved) toast('Has cambiado día u hora: las reservas futuras de esta clase se han anulado. Revisa las horas fijas de los clientes.');
    }
    syncFixed(); save(); closeModal(); render();
  },
  user(fd, f) {
    const id = f.dataset.id;
    const u = byId(S.users, id) || mkUser({});
    const fixed = fd.getAll('fixed').map(v => { const [w, t] = v.split('|'); return { weekday: num(w), time: t }; });
    const plan = byId(S.plans, fd.get('planId'));
    if (plan?.weekly != null && fixed.length > plan.weekly) return toast(`El plan ${plan.name} permite ${plan.weekly} sesiones por semana y has marcado ${fixed.length} horas fijas.`, 'error');
    if (fd.get('role') !== 'admin' && id === ui.userId) return toast('No puedes quitarte a ti misma el acceso de administración.', 'error');
    Object.assign(u, {
      name: fd.get('name').trim(), email: fd.get('email').trim(), phone: fd.get('phone').trim(), role: fd.get('role'),
      planId: fd.get('planId') || null, active: fd.get('active') === 'on', fixedSlots: fixed, notes: fd.get('notes'),
    });
    if (!id) S.users.push(u);
    pruneFixed(u); syncFixed(); save(); render(); modalUser(u.id); toast(id ? 'Usuario guardado' : 'Usuario dado de alta');
  },
  'sell-bono'(fd, f) {
    const t = byId(S.bonoTypes, fd.get('bonoTypeId')); if (!t) return;
    S.userBonos.push({
      id: uid(), userId: f.dataset.id, bonoTypeId: t.id, name: t.name, scope: t.scope, total: t.uses, remaining: t.uses, price: t.price,
      paid: fd.get('paid') === 'on', purchasedAt: todayISO(), expiresAt: t.validityDays ? addDays(todayISO(), t.validityDays) : null,
    });
    save(); render(); modalUser(f.dataset.id); toast(`Bono "${t.name}" añadido`);
  },
  async monitor(fd, f) {
    const id = f.dataset.id;
    const m = byId(S.monitors, id) || { id: uid(), photo: '' };
    m.name = fd.get('name').trim(); m.specialty = fd.get('specialty').trim();
    const file = fd.get('photo');
    if (fd.get('removePhoto') === 'on') m.photo = '';
    if (file && file.size) { try { m.photo = await readImage(file, 400); } catch { return toast('No se ha podido leer la imagen', 'error'); } }
    if (!id) S.monitors.push(m);
    save(); closeModal(); render();
  },
  async news(fd, f) {
    const id = f.dataset.id;
    const n = byId(S.news, id) || { id: uid(), image: '', date: todayISO() };
    n.title = fd.get('title').trim(); n.body = fd.get('body'); n.pinned = fd.get('pinned') === 'on';
    if (fd.get('removeImage') === 'on') n.image = '';
    const file = fd.get('image');
    if (file && file.size) { try { n.image = await readImage(file, 1200); } catch { return toast('No se ha podido leer la imagen', 'error'); } }
    if (!id) S.news.push(n);
    save(); closeModal(); render(); toast('Noticia publicada');
  },
  plan(fd, f) {
    const id = f.dataset.id;
    const p = byId(S.plans, id) || { id: uid() };
    const w = fd.get('weekly');
    Object.assign(p, { name: fd.get('name').trim(), weekly: w === '' ? null : num(w), individual: fd.get('individual') === 'on', color: fd.get('color') });
    if (!id) S.plans.push(p);
    save(); closeModal(); render();
  },
  service(fd, f) {
    const id = f.dataset.id;
    const s = byId(S.services, id) || { id: uid() };
    Object.assign(s, { name: fd.get('name').trim(), price: num(fd.get('price')), duration: num(fd.get('duration'), 30) });
    if (!id) S.services.push(s);
    save(); closeModal(); render();
  },
  bonotype(fd, f) {
    const id = f.dataset.id;
    const t = byId(S.bonoTypes, id) || { id: uid() };
    const v = fd.get('validityDays');
    Object.assign(t, { name: fd.get('name').trim(), scope: fd.get('scope'), uses: num(fd.get('uses'), 1), price: num(fd.get('price')), validityDays: v === '' ? null : num(v) });
    if (!id) S.bonoTypes.push(t);
    save(); closeModal(); render();
  },
  settings(fd) {
    const open = num(fd.get('openHour')), close = num(fd.get('closeHour'));
    if (close <= open) return toast('La hora de cierre debe ser posterior a la de apertura.', 'error');
    Object.assign(S.settings, { centerName: fd.get('centerName').trim(), openHour: open, closeHour: close, cancelHours: num(fd.get('cancelHours')), openDays: fd.getAll('openDays').map(Number) });
    save(); render(); toast('Ajustes guardados');
  },
  appt(fd, f) {
    const u = me(); const svc = serviceOf(ui.svcId); const time = f.dataset.time;
    if (serviceBusy(svc.id, ui.svcDate, time, svc.duration) || isPast(ui.svcDate, time)) { closeModal(); render(); return toast('Ese hueco ya no está libre', 'error'); }
    const bono = fd.get('pay') === 'bono' ? activeBono(u.id, svc.id, ui.svcDate) : null;
    S.appointments.push({ id: uid(), serviceId: svc.id, serviceName: svc.name, userId: u.id, date: ui.svcDate, time, duration: svc.duration, price: svc.price, paid: false, userBonoId: useBono(bono), status: 'confirmada', createdAt: Date.now() });
    save(); closeModal(); render(); toast(`Cita confirmada: ${svc.name}, ${fmtDate(ui.svcDate)} a las ${time}`);
  },
  'admin-appt'(fd) {
    const svc = serviceOf(fd.get('serviceId')); const u = byId(S.users, fd.get('userId'));
    const date = fd.get('date'), time = fd.get('time');
    if (!svc || !u) return;
    if (serviceBusy(svc.id, date, time, svc.duration)) return toast(`Ya hay una cita de ${svc.name} que se solapa con esa hora.`, 'error');
    const bono = fd.get('useBono') === 'on' ? activeBono(u.id, svc.id, date) : null;
    S.appointments.push({ id: uid(), serviceId: svc.id, serviceName: svc.name, userId: u.id, date, time, duration: svc.duration, price: svc.price, paid: fd.get('paid') === 'on', userBonoId: useBono(bono), status: 'confirmada', createdAt: Date.now() });
    save(); closeModal(); render(); toast(bono ? `Cita creada con el bono "${bono.name}"` : 'Cita creada');
  },
  personal(fd, f) {
    const u = me(); const date = ui.personalDate; const time = f.dataset.time;
    if (!freePersonalHours(date).includes(time)) { closeModal(); render(); return toast('Esa hora ya no está libre', 'error'); }
    const q = evalQuota(u, date);
    if (!q.ok) return toast(q.reason, 'error');
    const s = { id: uid(), templateId: null, kind: 'individual', date, time, duration: 60, title: 'Entreno personal', monitorId: fd.get('monitorId') || '', capacity: 1, status: 'normal' };
    S.sessions.push(s);
    bookSession(u, s, q);
    save(); closeModal(); render(); toast(`Entreno personal reservado: ${fmtDate(date)} a las ${time}`);
  },
};

/* =========================================================================
 * ARRANQUE
 * ========================================================================= */
document.addEventListener('click', e => {
  const d = $('#modal');
  if (e.target === d) return closeModal(); // clic en el fondo
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el.dataset, el); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  Promise.resolve(FORMS[f.dataset.form](new FormData(f), f)).catch(err => { console.error(err); toast('Ha ocurrido un error', 'error'); });
});
document.addEventListener('change', async e => {
  const k = e.target.dataset?.change;
  if (k === 'svc-date') { ui.svcDate = e.target.value || todayISO(); render(); }
  if (k === 'personal-date') { ui.personalDate = e.target.value || todayISO(); render(); }
  if (k === 'import') {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.users) || !Array.isArray(data.sessions) || !data.settings) throw new Error('formato');
      if (!confirm('Se sustituirán todos los datos actuales por los de la copia. ¿Continuar?')) return;
      S = data; save(); render(); toast('Copia restaurada');
    } catch { toast('Ese archivo no es una copia válida de la app', 'error'); }
  }
});
document.addEventListener('input', e => {
  if (e.target.dataset?.filter !== 'users') return;
  const q = e.target.value.trim().toLowerCase();
  document.querySelectorAll('tr[data-search]').forEach(tr => { tr.hidden = q && !tr.dataset.search.includes(q); });
});

if (ui.userId && !me()) ui.userId = null;
render();
