'use strict';
/* =====================================================================
   Helpers
   ===================================================================== */
const HOUR_H = 48, SNAP = 15, DAY = 864e5;
const KEY = 'cal_clone_v2', OLD_KEY = 'cal_clone_v1';
const DOW_SHORT = ['CN', 'TH 2', 'TH 3', 'TH 4', 'TH 5', 'TH 6', 'TH 7'];
const DOW_FULL = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const DOW_MINI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const COLORS = [
  ['Cà chua', '#d50000'], ['Hồng hạc', '#e67c73'], ['Quýt', '#f4511e'], ['Chuối', '#f6bf26'],
  ['Xô thơm', '#33b679'], ['Húng quế', '#0b8043'], ['Khổng tước', '#039be5'], ['Việt quất', '#3f51b5'],
  ['Oải hương', '#7986cb'], ['Nho', '#8e24aa'], ['Than chì', '#616161']
];
const REMINDER_OPTS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const pad = n => String(n).padStart(2, '0');
const sod = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const addMin = (d, m) => new Date(+d + m * 60000);
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const S = () => state.settings;
const startOfWeek = d => { const x = sod(d); return addDays(x, -((x.getDay() - S().weekStart + 7) % 7)); };
const dowOrder = () => [0, 1, 2, 3, 4, 5, 6].map(i => (S().weekStart + i) % 7);
function fmtTime(d) {
  const h = d.getHours(), m = d.getMinutes();
  if (S().h12) return `${h % 12 || 12}${m ? ':' + pad(m) : ''} ${h < 12 ? 'SA' : 'CH'}`;
  return `${h}:${pad(m)}`;
}
const hourLabel = h => S().h12 ? `${h % 12 || 12} ${h < 12 ? 'SA' : 'CH'}` : `${pad(h)}:00`;
const fmtRange = (s, e) => `${fmtTime(s)} – ${fmtTime(e)}`;
const fmtDate = d => `${DOW_FULL[d.getDay()]}, ${d.getDate()} tháng ${d.getMonth() + 1}`;
const toDateInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTimeInput = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fromInputs = (ds, ts = '00:00') => { const [y, m, d] = ds.split('-').map(Number); const [h, mi] = ts.split(':').map(Number); return new Date(y, m - 1, d, h, mi); };
const isEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
  return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / DAY + 1) / 7);
}
function reminderText(m) {
  if (m === 0) return 'Vào thời điểm diễn ra sự kiện';
  if (m % 10080 === 0) return `Trước ${m / 10080} tuần`;
  if (m % 1440 === 0) return `Trước ${m / 1440} ngày`;
  if (m % 60 === 0) return `Trước ${m / 60} giờ`;
  return `Trước ${m} phút`;
}
function recurText(r) {
  if (!r) return '';
  const iv = r.interval || 1;
  let t;
  if (r.freq === 'daily') t = iv === 1 ? 'Hằng ngày' : `Mỗi ${iv} ngày`;
  else if (r.freq === 'weekly') {
    const days = (r.byDay || []).slice().sort();
    if (iv === 1 && days.join() === '1,2,3,4,5') t = 'Hằng ngày trong tuần (Thứ Hai đến Thứ Sáu)';
    else t = `${iv === 1 ? 'Hằng tuần' : `Mỗi ${iv} tuần`} vào ${days.map(d => DOW_FULL[d]).join(', ')}`;
  } else if (r.freq === 'monthly') t = iv === 1 ? 'Hằng tháng' : `Mỗi ${iv} tháng`;
  else t = iv === 1 ? 'Hằng năm' : `Mỗi ${iv} năm`;
  if (r.until) t += `, cho đến ${r.until.getDate()} thg ${r.until.getMonth() + 1}, ${r.until.getFullYear()}`;
  if (r.count) t += `, ${r.count} lần`;
  return t;
}
const AV_COLORS = ['#8e24aa', '#039be5', '#33b679', '#f4511e', '#3f51b5', '#e67c73', '#0b8043', '#616161'];
const avColor = s => AV_COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_COLORS.length];

/* =====================================================================
   State & persistence
   ===================================================================== */
const DEFAULT_CALS = [
  { id: 'me', name: 'Cá nhân', color: '#039be5', visible: true, group: 'mine' },
  { id: 'work', name: 'Công việc', color: '#33b679', visible: true, group: 'mine' },
  { id: 'tasks', name: 'Việc cần làm', color: '#3f51b5', visible: true, group: 'mine', fixed: true },
  { id: 'birthday', name: 'Sinh nhật', color: '#0b8043', visible: true, group: 'mine' },
  { id: 'holiday', name: 'Ngày lễ ở Việt Nam', color: '#0b8043', visible: true, group: 'other', fixed: true }
];
const DEF_SETTINGS = { weekStart: 0, showWeekends: true, h12: false, defaultDur: 60, weekNumbers: false, dimPast: true, defaultReminder: 30 };
const state = {
  view: 'week', prevView: 'week', cursor: sod(new Date()), miniMonth: null,
  events: [], cals: [], settings: { ...DEF_SETTINGS }, notes: '',
  search: '', person: null, draft: null, preview: null,
  collapsed: false, scrollTop: null, panel: null, schedDays: 30, rendered: new Map(),
  user: null, config: {}, tasksTab: 'local'
};

function parseEvent(e) {
  const x = { guests: [], reminders: [], exdates: [], type: 'event', recur: null, desc: '', location: '', color: null, done: false, ...e, start: new Date(e.start), end: new Date(e.end) };
  if (x.recur && x.recur.until) x.recur = { ...x.recur, until: new Date(x.recur.until) };
  return x;
}
function seed() {
  const w = addDays(sod(new Date()), -new Date().getDay());
  const at = (day, h, m = 0) => { const d = addDays(w, day); d.setHours(h, m, 0, 0); return d; };
  const ev = (title, day, h1, m1, h2, m2, calId, extra = {}) => ({ id: uid(), title, start: at(day, h1, m1), end: at(day, h2, m2), allDay: false, calId, reminders: [30], ...extra });
  const ad = (title, day, len, calId, extra = {}) => ({ id: uid(), title, start: addDays(w, day), end: addDays(w, day + len), allDay: true, calId, ...extra });
  const weekly = byDay => ({ freq: 'weekly', interval: 1, byDay, until: null, count: null });
  return [
    ev('Họp giao ban tuần', 1, 9, 0, 10, 0, 'work', {
      location: 'Phòng họp A', desc: 'Review kế hoạch sprint', recur: weekly([1]), reminders: [10],
      guests: [{ email: 'an.nguyen@example.com', rsvp: 'accepted' }, { email: 'binh.tran@example.com', rsvp: 'tentative' }, { email: 'chi.le@example.com', rsvp: 'needsAction' }]
    }),
    ev('Daily standup', 2, 9, 0, 9, 15, 'work', { recur: weekly([2, 3, 4, 5]), reminders: [5] }),
    ev('Ăn trưa cùng team', 3, 12, 0, 13, 0, 'me', { color: '#f4511e', location: 'Nhà hàng Hoa Sen' }),
    ev('Review code', 3, 12, 30, 14, 0, 'work', { guests: [{ email: 'an.nguyen@example.com', rsvp: 'accepted' }] }),
    ev('Phỏng vấn ứng viên', 4, 14, 0, 15, 30, 'work', { color: '#8e24aa', guests: [{ email: 'hr@example.com', rsvp: 'accepted' }] }),
    ev('Tập gym', 2, 18, 0, 19, 30, 'me', { recur: weekly([2, 5]) }),
    ev('Demo sản phẩm', 5, 10, 0, 11, 30, 'work', { color: '#d50000' }),
    ev('Giờ tư vấn 1:1', 3, 15, 0, 17, 0, 'me', { type: 'appointment', color: '#7986cb', desc: 'Khung giờ để mọi người đặt lịch hẹn' }),
    ev('Nộp báo cáo tuần', 5, 17, 0, 17, 30, 'tasks', { type: 'task', reminders: [] }),
    ev('Đi siêu thị', 6, 8, 30, 9, 30, 'me'),
    ad('Sinh nhật Minh', 4, 1, 'birthday', { recur: { freq: 'yearly', interval: 1, until: null, count: null } }),
    ad('Nghỉ phép', 6, 2, 'me')
  ];
}
/* Storage: per-user data in SQLite on the server (/api/*); falls back to localStorage when there is no server (e.g. file://). */
let useServer = false, saveTimer = null, saveFailed = false;
class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(method, url, body) {
  const r = await fetch(url, {
    method, cache: 'no-store', keepalive: method === 'PUT' && body && body.length < 20000,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Requested-With': 'cal' },
    body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && state.user && !url.startsWith('/api/auth/')) sessionExpired();
    throw new ApiError(r.status, j.error || `Lỗi ${r.status}`);
  }
  return j;
}
function applyRaw(raw) {
  state.events = raw.events.map(parseEvent);
  state.cals = raw.cals;
  state.settings = { ...DEF_SETTINGS, ...(raw.settings || {}) };
  state.notes = raw.notes || '';
  for (const c of DEFAULT_CALS) if (!state.cals.some(x => x.id === c.id)) state.cals.push({ ...c });
}
function loadSeed() {
  state.events = seed().map(parseEvent);
  state.cals = DEFAULT_CALS.map(c => ({ ...c }));
  state.settings = { ...DEF_SETTINGS }; state.notes = '';
}
function readLocal() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null') || JSON.parse(localStorage.getItem(OLD_KEY) || 'null'); } catch (e) { return null; }
}
async function load() {
  if (useServer) {
    const { data } = await api('GET', '/api/data');
    if (data) return applyRaw(data);
    // Nothing saved for this account yet: bring over data from the old browser-only version, otherwise start from sample data.
    const local = readLocal();
    if (local) applyRaw(local); else loadSeed();
    await flushSave();
    localStorage.removeItem(KEY); localStorage.removeItem(OLD_KEY);
    return;
  }
  const local = readLocal();
  if (local) applyRaw(local); else loadSeed();
}
const payload = () => JSON.stringify({ events: state.events, cals: state.cals, settings: state.settings, notes: state.notes });
async function flushSave() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!state.user) return;
  try {
    await api('PUT', '/api/data', payload());
    if (saveFailed) { saveFailed = false; toast('Đã kết nối lại, dữ liệu đã được lưu'); }
  } catch (e) {
    if (e.status === 401) return;
    if (!saveFailed) { saveFailed = true; toast('Không lưu được vào cơ sở dữ liệu. Hãy kiểm tra server.'); }
    saveTimer = setTimeout(flushSave, 10000); // retry
  }
}
function save() {
  if (!useServer) { try { localStorage.setItem(KEY, payload()); } catch (e) { /* ignore */ } return; }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 250);
}
window.addEventListener('pagehide', () => { if (saveTimer) flushSave(); });
const snapshot = () => JSON.stringify({ events: state.events, cals: state.cals });
function restore(s) {
  const o = JSON.parse(s);
  state.events = o.events.map(parseEvent); state.cals = o.cals;
  save(); renderCals(); refreshEvents();
}
const calOf = e => state.cals.find(c => c.id === e.calId) || state.cals[0];
const colorOf = e => e.color || calOf(e).color;
const byId = id => state.events.find(e => e.id === id);
const defaultCalId = () => (state.cals.find(c => c.group === 'mine' && !c.fixed) || state.cals[0]).id;

/* =====================================================================
   Holidays (Vietnam) — lunar dates precomputed
   ===================================================================== */
const LUNAR = {
  tet: { 2024: '2024-02-10', 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13', 2030: '2030-02-03' },
  hung: { 2024: '2024-04-18', 2025: '2025-04-07', 2026: '2026-04-26', 2027: '2027-04-16', 2028: '2028-04-04', 2029: '2029-04-23', 2030: '2030-04-12' },
  thu: { 2024: '2024-09-17', 2025: '2025-10-06', 2026: '2026-09-25', 2027: '2027-09-15', 2028: '2028-10-03', 2029: '2029-09-22', 2030: '2030-09-12' }
};
const holCache = {};
function holidaysForYear(y) {
  const l = [[`${y}-01-01`, 'Tết Dương lịch'], [`${y}-02-14`, 'Lễ Tình nhân'], [`${y}-03-08`, 'Quốc tế Phụ nữ'],
    [`${y}-04-30`, 'Ngày Giải phóng miền Nam'], [`${y}-05-01`, 'Ngày Quốc tế Lao động'], [`${y}-09-02`, 'Quốc khánh'],
    [`${y}-10-20`, 'Ngày Phụ nữ Việt Nam'], [`${y}-11-20`, 'Ngày Nhà giáo Việt Nam'], [`${y}-12-24`, 'Đêm Giáng sinh'], [`${y}-12-25`, 'Lễ Giáng sinh']];
  if (LUNAR.tet[y]) {
    const t = fromInputs(LUNAR.tet[y]);
    l.push([toDateInput(addDays(t, -1)), 'Đêm Giao thừa'], [LUNAR.tet[y], 'Tết Nguyên Đán'], [toDateInput(addDays(t, 1)), 'Mùng 2 Tết'], [toDateInput(addDays(t, 2)), 'Mùng 3 Tết']);
  }
  if (LUNAR.hung[y]) l.push([LUNAR.hung[y], 'Giỗ Tổ Hùng Vương']);
  if (LUNAR.thu[y]) l.push([LUNAR.thu[y], 'Tết Trung thu']);
  return l.map(([ds, title]) => {
    const s = fromInputs(ds);
    return { id: 'hol-' + ds, key: 'hol-' + ds + title, masterId: null, title, start: s, end: addDays(s, 1), allDay: true, calId: 'holiday', readonly: true, type: 'event', guests: [], reminders: [], desc: 'Ngày lễ công khai', location: '' };
  });
}
function holidaysIn(rs, re) {
  const out = [];
  for (let y = rs.getFullYear(); y <= re.getFullYear(); y++) {
    holCache[y] = holCache[y] || holidaysForYear(y);
    out.push(...holCache[y].filter(h => h.start < re && h.end > rs));
  }
  return out;
}

/* =====================================================================
   Recurrence expansion
   ===================================================================== */
const inst = (m, s, e, occ) => ({ ...m, start: s, end: e, masterId: m.id, occ, key: occ == null ? m.id : m.id + '@' + occ });
function expand(m, rs, re) {
  if (!m.recur) return (m.start < re && m.end > rs) ? [inst(m, m.start, m.end, null)] : [];
  const r = m.recur, dur = m.end - m.start, out = [], ex = new Set(m.exdates || []);
  const until = r.until ? +r.until : Infinity, iv = Math.max(1, r.interval || 1);
  const h = m.start.getHours(), mi = m.start.getMinutes();
  const y0 = m.start.getFullYear(), mo0 = m.start.getMonth(), d0 = m.start.getDate();
  const at = (y, mo, d) => new Date(y, mo, d, h, mi);
  let n = 0, guard = 0;
  const push = s => {
    if (+s > until || (r.count && n >= r.count)) return false;
    n++;
    const e = new Date(+s + dur);
    if (s < re && e > rs && !ex.has(+s)) out.push(inst(m, s, e, +s));
    return true;
  };
  if (r.freq === 'daily') {
    for (let i = 0; guard++ < 40000; i += iv) { const s = at(y0, mo0, d0 + i); if (s >= re || !push(s)) break; }
  } else if (r.freq === 'weekly') {
    const days = (r.byDay && r.byDay.length ? r.byDay : [m.start.getDay()]).slice().sort();
    const ws = d0 - m.start.getDay();
    outer: for (let w = 0; guard++ < 8000; w += iv) {
      for (const wd of days) {
        const s = at(y0, mo0, ws + w * 7 + wd);
        if (s < m.start) continue;
        if (s >= re || !push(s)) break outer;
      }
    }
  } else if (r.freq === 'monthly') {
    for (let i = 0; guard++ < 3000; i += iv) { const s = at(y0, mo0 + i, d0); if (s.getDate() !== d0) continue; if (s >= re || !push(s)) break; }
  } else if (r.freq === 'yearly') {
    for (let i = 0; guard++ < 500; i += iv) { const s = at(y0 + i, mo0, d0); if (s.getDate() !== d0) continue; if (s >= re || !push(s)) break; }
  }
  return out;
}
function matches(e) {
  const q = state.search.trim().toLowerCase();
  if (q && !`${e.title} ${e.desc} ${e.location}`.toLowerCase().includes(q)) return false;
  if (state.person && !(e.guests || []).some(g => g.email === state.person)) return false;
  return true;
}
function instancesIn(rs, re, { all = false } = {}) {
  let out = [];
  for (const m of state.events) {
    if (!all && (!calOf(m).visible || !matches(m))) continue;
    out.push(...expand(m, rs, re));
  }
  const hc = state.cals.find(c => c.id === 'holiday');
  if (!all && hc && hc.visible && !state.person) out.push(...holidaysIn(rs, re).filter(matches));
  if (!all && typeof gtInstances === 'function' && !state.person) out.push(...gtInstances(rs, re).filter(matches));
  if (!all && typeof ntInstances === 'function' && !state.person) out.push(...ntInstances(rs, re).filter(matches));
  if (state.preview) out = out.map(i => i.key === state.preview.key ? { ...i, start: state.preview.start, end: state.preview.end, dragging: true } : i);
  return out;
}
const isAllDayRow = i => i.allDay || (i.end - i.start >= DAY);
const reg = i => { state.rendered.set(i.key, i); return i.key; };
const titleOf = e => esc(e.title) || '(Không có tiêu đề)';
const typeIcon = e => e.type === 'task' ? `<span class="mi evi">${e.done ? 'check_circle' : 'radio_button_unchecked'}</span>` : e.type === 'appointment' ? '<span class="mi evi">event_available</span>' : '';

/* =====================================================================
   Header
   ===================================================================== */
const VIEW_NAMES = { day: 'Ngày', week: 'Tuần', month: 'Tháng', year: 'Năm', schedule: 'Lịch biểu', '4day': '4 ngày', search: 'Tìm kiếm', blog: 'Blog công nghệ', moments: 'Khoảnh khắc' };
// Views that are not a calendar range: Today / mini-calendar go back to the previous calendar view.
const isAux = () => ['search', 'blog', 'moments'].includes(state.view);
function rangeTitle(a, b) {
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `Tháng ${a.getMonth() + 1} năm ${a.getFullYear()}`;
  if (a.getFullYear() === b.getFullYear()) return `Thg ${a.getMonth() + 1} – Thg ${b.getMonth() + 1} năm ${b.getFullYear()}`;
  return `Thg ${a.getMonth() + 1} ${a.getFullYear()} – Thg ${b.getMonth() + 1} ${b.getFullYear()}`;
}
function renderHeader() {
  const c = state.cursor; let t;
  switch (state.view) {
    case 'month': t = `Tháng ${c.getMonth() + 1} năm ${c.getFullYear()}`; break;
    case 'year': t = `Năm ${c.getFullYear()}`; break;
    case 'day': t = `${c.getDate()} tháng ${c.getMonth() + 1}, ${c.getFullYear()}`; break;
    case 'schedule': t = rangeTitle(c, addDays(c, state.schedDays - 1)); break;
    case 'search': t = 'Kết quả tìm kiếm'; break;
    case 'blog': t = typeof blogTitle === 'function' ? blogTitle() : 'Blog công nghệ'; break;
    case 'moments': t = 'Khoảnh khắc'; break;
    default: { const d = visibleDays(); t = rangeTitle(d[0], d[d.length - 1]); }
  }
  $('#title').textContent = t;
  $('#viewLabel').textContent = VIEW_NAMES[isAux() ? state.prevView : state.view];
  const unit = { day: 'Ngày', week: 'Tuần', month: 'Tháng', year: 'Năm', '4day': 'Khoảng thời gian', schedule: 'Khoảng thời gian', search: 'Khoảng thời gian' }[state.view];
  $('#prevBtn').title = unit + ' trước'; $('#nextBtn').title = unit + ' sau';
  $('#todayBtn').title = fmtDate(new Date());
  $('#logoDay').textContent = new Date().getDate();
  $$('#viewMenu [data-toggle]').forEach(b => b.classList.toggle('on', !!S()[b.dataset.toggle]));
  document.title = `Lịch – ${VIEW_NAMES[state.view]} – ${t}`;
}

/* =====================================================================
   Mini calendar
   ===================================================================== */
function renderMini() {
  const m = state.miniMonth || new Date(state.cursor.getFullYear(), state.cursor.getMonth(), 1);
  state.miniMonth = m;
  const start = startOfWeek(m), today = new Date();
  const sel = ['week', 'day', '4day'].includes(state.view) ? visibleDays() : [state.cursor];
  let html = `<div class="mini-head"><span>Tháng ${m.getMonth() + 1} năm ${m.getFullYear()}</span><div style="display:flex">
    <button class="icon-btn" data-mini="-1" title="Tháng trước"><span class="mi">chevron_left</span></button>
    <button class="icon-btn" data-mini="1" title="Tháng sau"><span class="mi">chevron_right</span></button></div></div>
    <div class="mini-grid ${S().weekNumbers ? 'wn' : ''}">`;
  if (S().weekNumbers) html += '<div class="dw"></div>';
  html += dowOrder().map(d => `<div class="dw">${DOW_MINI[d]}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    if (S().weekNumbers && i % 7 === 0) html += `<div class="wk">${isoWeek(addDays(d, 3))}</div>`;
    const cls = [d.getMonth() !== m.getMonth() ? 'out' : '', sameDay(d, today) ? 'today' : '', sel.some(x => sameDay(x, d)) && !sameDay(d, today) ? 'sel' : ''].join(' ');
    html += `<button class="${cls}" data-d="${+d}">${d.getDate()}</button>`;
  }
  $('#mini').innerHTML = html + '</div>';
}
$('#mini').addEventListener('click', e => {
  const nav = e.target.closest('[data-mini]');
  if (nav) { const m = state.miniMonth; state.miniMonth = new Date(m.getFullYear(), m.getMonth() + +nav.dataset.mini, 1); renderMini(); return; }
  const b = e.target.closest('[data-d]');
  if (b) { state.cursor = new Date(+b.dataset.d); state.miniMonth = null; if (isAux()) state.view = state.prevView; render(); }
});

/* =====================================================================
   Calendars list (sidebar)
   ===================================================================== */
function renderCals() {
  const item = c => `<div class="cal-item" data-cal="${c.id}" title="${esc(c.name)}">
    <span class="cb" style="border-color:${c.color};background:${c.visible ? c.color : 'transparent'}">${c.visible ? '<span class="mi">check</span>' : ''}</span>
    <span class="nm">${esc(c.name)}</span>
    <button class="cal-more" data-calmore="${c.id}" data-ctx-trigger title="Tùy chọn cho ${esc(c.name)}"><span class="mi">more_vert</span></button></div>`;
  $('#calMine').innerHTML = `<button class="cal-sec-head" data-sec="mine"><span>Lịch của tôi</span><span class="mi">expand_less</span></button>` + state.cals.filter(c => c.group === 'mine').map(item).join('');
  $('#calOther').innerHTML = `<button class="cal-sec-head" data-sec="other" data-ctx-trigger><span>Lịch khác</span><span class="mi" data-addcal title="Thêm lịch khác">add</span></button>` + state.cals.filter(c => c.group !== 'mine').map(item).join('');
}
$('#sidebar').addEventListener('click', e => {
  const more = e.target.closest('[data-calmore]');
  if (more) { e.stopPropagation(); return openCalMenu(state.cals.find(c => c.id === more.dataset.calmore), more); }
  if (e.target.closest('[data-addcal]')) return openCtx(`<button data-a="new"><span>Tạo lịch mới</span></button><button data-a="hol"><span>${state.cals.find(c => c.id === 'holiday').visible ? 'Ẩn' : 'Hiện'} lịch ngày lễ</span></button><button data-a="import"><span>Nhập từ tệp .ics</span></button>${typeof ntMenu === 'function' && useServer ? `<button data-a="notion"><span>${ntConnected() ? 'Notion…' : 'Kết nối Notion'}</span></button>` : ''}`, e.target, a => {
    if (a === 'notion') ntMenu(e.target);
    if (a === 'new') createCalendar();
    if (a === 'hol') { const h = state.cals.find(c => c.id === 'holiday'); h.visible = !h.visible; save(); renderCals(); refreshEvents(); }
    if (a === 'import') $('#icsFile').click();
  });
  const sec = e.target.closest('.cal-sec-head[data-sec]');
  if (sec) { sec.parentElement.classList.toggle('closed'); return; }
  const it = e.target.closest('[data-cal]');
  if (!it) return;
  const c = state.cals.find(x => x.id === it.dataset.cal); c.visible = !c.visible;
  save(); renderCals(); refreshEvents();
});
function openCalMenu(c, anchor) {
  openCtx(`<button data-a="only"><span>Chỉ hiển thị lịch này</span></button>
    ${c.id === 'notion' ? '<button data-a="notion"><span>Cài đặt Notion…</span></button>' : ''}
    ${c.id === 'gtasks' ? '<button data-a="gtasks"><span>Mở Google Tasks</span></button>' : ''}
    ${c.fixed ? '' : '<button data-a="rename"><span>Đổi tên</span></button>'}
    ${c.fixed ? '' : '<button data-a="delete"><span>Xóa lịch</span></button>'}
    <div class="menu-sep"></div>
    <div class="ctx-colors">${COLORS.map(([n, col]) => `<button data-a="color:${col}" title="${n}" style="background:${col}">${c.color === col ? '<span class="mi">check</span>' : ''}</button>`).join('')}</div>`, anchor, async a => {
    if (a === 'only') state.cals.forEach(x => x.visible = x.id === c.id);
    if (a === 'notion') return ntMenu(anchor);
    if (a === 'gtasks') { state.panel = 'tasks'; state.tasksTab = 'google'; return renderPanel(); }
    if (a.startsWith('color:')) c.color = a.slice(6);
    if (a === 'rename') {
      const l = await dialog({ title: 'Đổi tên lịch', html: `<input class="dlg-input" id="dName" value="${esc(c.name)}">`, ok: 'Lưu' });
      if (l && $('#dName', l).value.trim()) c.name = $('#dName', l).value.trim();
    }
    if (a === 'delete') {
      const n = state.events.filter(e => e.calId === c.id).length;
      const l = await dialog({ title: 'Xóa lịch?', html: `<p>Lịch “${esc(c.name)}” và ${n} sự kiện trong lịch sẽ bị xóa.</p>`, ok: 'Xóa', danger: true });
      if (!l) return;
      const snap = snapshot();
      state.cals = state.cals.filter(x => x.id !== c.id);
      state.events = state.events.filter(e => e.calId !== c.id);
      save(); renderCals(); refreshEvents();
      return toast('Đã xóa lịch', () => restore(snap));
    }
    save(); renderCals(); refreshEvents();
  });
}
async function createCalendar() {
  let color = COLORS[6][1];
  const l = await dialog({
    title: 'Tạo lịch mới', ok: 'Tạo lịch',
    html: `<input class="dlg-input" id="dName" placeholder="Tên"><textarea class="dlg-input" id="dDesc" placeholder="Nội dung mô tả" rows="3"></textarea>
      <div class="colors" id="dColors">${COLORS.map(([n, c]) => `<button type="button" data-c="${c}" title="${n}" class="${c === color ? 'on' : ''}" style="background:${c}"><span class="mi">check</span></button>`).join('')}</div>`,
    onOpen: l => $('#dColors', l).addEventListener('click', e => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      color = b.dataset.c; $$('#dColors button', l).forEach(x => x.classList.toggle('on', x === b));
    })
  });
  if (!l) return;
  const name = $('#dName', l).value.trim();
  if (!name) return toast('Tên lịch không được để trống');
  state.cals.splice(state.cals.filter(c => c.group === 'mine').length, 0, { id: uid(), name, color, visible: true, group: 'mine' });
  save(); renderCals(); toast(`Đã tạo lịch “${name}”`);
}

/* =====================================================================
   People search
   ===================================================================== */
function contacts() {
  const m = new Map();
  for (const e of state.events) for (const g of e.guests || []) m.set(g.email, (m.get(g.email) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
const peopleInput = $('#peopleInput'), peopleSug = $('#peopleSug');
function showPeopleSug() {
  const q = peopleInput.value.trim().toLowerCase();
  const list = contacts().filter(([em]) => em.includes(q)).slice(0, 8);
  if (q && isEmail(q) && !list.some(([em]) => em === q)) list.unshift([q, 0]);
  peopleSug.innerHTML = list.length ? list.map(([em, n]) => `<button data-em="${esc(em)}"><span class="av" style="background:${avColor(em)}">${esc(em[0].toUpperCase())}</span><span><b>${esc(em)}</b><small>${n} sự kiện chung</small></span></button>`).join('') : '<div class="empty">Không tìm thấy người nào</div>';
  peopleSug.hidden = false;
}
peopleInput.addEventListener('focus', showPeopleSug);
peopleInput.addEventListener('input', showPeopleSug);
peopleInput.addEventListener('keydown', e => { if (e.key === 'Enter') { const b = $('[data-em]', peopleSug); if (b) setPerson(b.dataset.em); } });
peopleSug.addEventListener('click', e => { const b = e.target.closest('[data-em]'); if (b) setPerson(b.dataset.em); });
function setPerson(em) {
  state.person = em; peopleInput.value = ''; peopleSug.hidden = true; peopleInput.blur();
  renderPersonChip(); refreshEvents();
}
function renderPersonChip() {
  $('#personChip').innerHTML = state.person ? `<div class="person-chip"><span class="av" style="background:${avColor(state.person)}">${esc(state.person[0].toUpperCase())}</span><span>${esc(state.person)}</span><button class="icon-btn" data-clearperson title="Xóa"><span class="mi">close</span></button></div>` : '';
}
$('#personChip').addEventListener('click', e => { if (e.target.closest('[data-clearperson]')) { state.person = null; renderPersonChip(); refreshEvents(); } });

/* =====================================================================
   Time grid (day / 4 days / week)
   ===================================================================== */
function visibleDays() {
  const c = state.cursor;
  if (state.view === 'day') return [sod(c)];
  if (state.view === '4day') return [0, 1, 2, 3].map(i => addDays(c, i));
  let days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(startOfWeek(c), i));
  if (!S().showWeekends) days = days.filter(d => d.getDay() % 6 !== 0);
  return days;
}
function buildTimeGrid(days) {
  const today = sod(new Date());
  const head = `<div class="tg-head"><div class="tg-gutter">${S().weekNumbers ? `<span class="wkno">Tuần ${isoWeek(addDays(days[0], 3))}</span>` : ''}<span class="tz">GMT+07</span></div>` +
    days.map(d => `<div class="tg-dh ${sameDay(d, today) ? 'today' : ''}" data-date="${+d}">
      <div class="dow">${DOW_SHORT[d.getDay()]}</div><button class="dnum" title="${fmtDate(d)}">${d.getDate()}</button></div>`).join('') + `</div>`;
  const allday = `<div class="tg-allday"><div class="tg-gutter"></div><div class="ad-wrap">
    <div class="ad-bg">${days.map(d => `<div class="ad-cell" data-date="${+d}"></div>`).join('')}</div>
    <div class="ad-grid" style="grid-template-columns:repeat(${days.length},minmax(0,1fr))"></div></div></div>`;
  let times = '';
  for (let h = 1; h < 24; h++) times += `<div class="tl" style="top:${h * HOUR_H}px">${hourLabel(h)}</div>`;
  const body = `<div class="tg-scroll"><div class="tg-body"><div class="tg-times">${times}</div><div class="tg-cols">` +
    days.map(d => `<div class="day-col" data-date="${+d}"><div class="ev-layer"></div></div>`).join('') + `</div></div></div>`;
  return `<div class="tg">${head}${allday}${body}</div>`;
}
function layoutDay(evs, dayStart) {
  const items = evs.map(e => ({ e, s: clamp((e.start - dayStart) / 60000, 0, 1440), en: clamp((e.end - dayStart) / 60000, 0, 1440) }))
    .sort((a, b) => a.s - b.s || (b.en - b.s) - (a.en - a.s));
  let cluster = [], cols = [], clusterEnd = -1;
  const flush = () => { cluster.forEach(it => it.n = cols.length); cluster = []; cols = []; };
  for (const it of items) {
    const visEnd = Math.max(it.en, it.s + 20);
    if (cluster.length && it.s >= clusterEnd) { flush(); clusterEnd = -1; }
    let c = cols.findIndex(end => end <= it.s);
    if (c < 0) { c = cols.length; cols.push(visEnd); } else cols[c] = visEnd;
    it.col = c; cluster.push(it); clusterEnd = Math.max(clusterEnd, visEnd);
  }
  flush();
  return items;
}
function evClasses(e) {
  return [e.draft && 'draft', e.dragging && 'dragging', !e.draft && S().dimPast && e.end < new Date() && 'past',
    e.type === 'task' && 'task', e.type === 'task' && e.done && 'done', e.type === 'appointment' && 'appt',
    e.readonly && 'readonly'].filter(Boolean).join(' ');
}
function evEl(it) {
  const e = it.e, el = document.createElement('div');
  const dur = it.en - it.s;
  const w = 100 / it.n;
  el.className = 'ev ' + evClasses(e);
  el.dataset.key = reg(e);
  const width = it.n > 1 && it.col < it.n - 1 ? `calc(${w * 1.7}% - 2px)` : `calc(${w}% - 2px)`;
  const col = colorOf(e);
  el.style.cssText = `top:${it.s / 60 * HOUR_H}px;height:${Math.max(dur / 60 * HOUR_H - 2, 16)}px;left:${it.col * w}%;width:${width};--c:${col};z-index:${1 + it.col}`;
  const time = fmtRange(e.start, e.end);
  el.innerHTML = dur < 50
    ? `<div class="ev-1line">${typeIcon(e)}<b>${titleOf(e)}</b>, ${time}</div>`
    : `<div class="ev-title">${typeIcon(e)}${titleOf(e)}</div><div class="ev-time">${time}</div>${e.location && dur >= 75 ? `<div class="ev-time">${esc(e.location)}</div>` : ''}`;
  if (!e.draft && !e.readonly) el.insertAdjacentHTML('beforeend', '<div class="rz"></div>');
  return el;
}
function renderTimed() {
  const cols = $$('.day-col'); if (!cols.length) return;
  const days = cols.map(c => new Date(+c.dataset.date));
  const list = instancesIn(days[0], addDays(days[days.length - 1], 1)).filter(i => !isAllDayRow(i));
  const d = state.draft;
  if (d && !d.allDay) list.push(d);
  cols.forEach((col, k) => {
    const layer = col.querySelector('.ev-layer');
    layer.innerHTML = '';
    const ds = days[k], de = addDays(ds, 1);
    for (const it of layoutDay(list.filter(e => e.start < de && e.end > ds), ds)) layer.append(evEl(it));
  });
  updateNowLine();
}
function renderAllDay() {
  const grid = $('.ad-grid'); if (!grid) return;
  const days = $$('.ad-cell').map(c => new Date(+c.dataset.date));
  const list = instancesIn(days[0], addDays(days[days.length - 1], 1)).filter(isAllDayRow);
  if (state.draft && state.draft.allDay) list.push(state.draft);
  list.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const rowsEnd = []; let html = '';
  for (const i of list) {
    const idx = days.map((d, k) => (d < i.end && addDays(d, 1) > i.start) ? k : -1).filter(k => k >= 0);
    if (!idx.length) continue;
    const a = idx[0], b = idx[idx.length - 1];
    let r = rowsEnd.findIndex(e => e < a);
    if (r < 0) { r = rowsEnd.length; rowsEnd.push(b); } else rowsEnd[r] = b;
    const contL = i.start < days[a], contR = i.end > addDays(days[b], 1);
    html += `<div class="ad-bar ${evClasses(i)} ${contL ? 'cl' : ''} ${contR ? 'cr' : ''}" data-key="${reg(i)}" style="grid-column:${a + 1}/${b + 2};grid-row:${r + 1};--c:${colorOf(i)}">${typeIcon(i)}${i.allDay ? '' : fmtTime(i.start) + ' '}${titleOf(i)}</div>`;
  }
  grid.innerHTML = html;
}
function updateNowLine() {
  $$('.now-line').forEach(x => x.remove());
  const now = new Date();
  const col = $(`.day-col[data-date="${+sod(now)}"]`);
  if (!col) return;
  const line = document.createElement('div');
  line.className = 'now-line';
  line.style.top = ((now - sod(now)) / 60000 / 60 * HOUR_H) + 'px';
  col.append(line);
}
setInterval(updateNowLine, 30000);

function renderTimeGridView() {
  const old = $('.tg-scroll');
  if (old) state.scrollTop = old.scrollTop;
  $('#main').innerHTML = buildTimeGrid(visibleDays());
  const sc = $('.tg-scroll');
  sc.scrollTop = state.scrollTop ?? Math.max(0, new Date().getHours() - 2) * HOUR_H;
  const sbw = sc.offsetWidth - sc.clientWidth;
  $('.tg-head').style.paddingRight = sbw + 'px';
  $('.tg-allday').style.paddingRight = sbw + 'px';
  renderAllDay(); renderTimed();
  $('.tg-cols').addEventListener('mousedown', onGridDown);
  $('.tg-allday').addEventListener('click', e => {
    if (consumeClick()) return;
    const bar = e.target.closest('.ad-bar');
    if (bar) { if (!bar.classList.contains('draft')) openDetail(state.rendered.get(bar.dataset.key), bar); return; }
    const cell = e.target.closest('.ad-cell');
    if (!cell) return;
    const d = new Date(+cell.dataset.date);
    state.draft = mkDraft(d, addDays(d, 1), true);
    renderAllDay();
    openQuick($('.ad-bar.draft'));
  });
  $('.tg-head').addEventListener('click', e => {
    const b = e.target.closest('.dnum');
    if (b) { state.cursor = new Date(+b.closest('.tg-dh').dataset.date); state.view = 'day'; render(); }
  });
}

/* =====================================================================
   Month view
   ===================================================================== */
function chipHtml(e) {
  reg(e);
  return isAllDayRow(e) || e.draft
    ? `<div class="mv-chip ad ${evClasses(e)}" data-key="${e.key}" style="--c:${colorOf(e)}">${typeIcon(e)}${titleOf(e)}</div>`
    : `<div class="mv-chip ${evClasses(e)}" data-key="${e.key}"><span class="dot" style="background:${colorOf(e)}"></span><span class="t">${fmtTime(e.start)}</span><span class="n">${typeIcon(e)}${titleOf(e)}</span></div>`;
}
function renderMonthView() {
  const c = state.cursor, first = new Date(c.getFullYear(), c.getMonth(), 1);
  const start = startOfWeek(first), last = new Date(c.getFullYear(), c.getMonth() + 1, 0);
  const weeks = Math.ceil(((last - start) / DAY + 1) / 7);
  const showDow = dowOrder().filter(d => S().showWeekends || d % 6 !== 0);
  const today = new Date();
  const all = instancesIn(start, addDays(start, weeks * 7));
  if (state.draft) all.push(state.draft);
  let cells = '';
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(start, i), de = addDays(d, 1);
    if (!showDow.includes(d.getDay())) continue;
    const evs = all.filter(e => e.start < de && e.end > d).sort((a, b) => (isAllDayRow(b) - isAllDayRow(a)) || (a.start - b.start));
    const label = d.getDate() === 1 ? `${d.getDate()} thg ${d.getMonth() + 1}` : d.getDate();
    const max = weeks > 5 ? 2 : 3;
    const shown = evs.length > max + 1 ? evs.slice(0, max) : evs;
    const more = evs.length > shown.length ? `<button class="mv-more" data-more="${+d}">Thêm ${evs.length - shown.length} mục khác</button>` : '';
    const wk = S().weekNumbers && d.getDay() === showDow[0] ? `<span class="mv-wk">${isoWeek(addDays(d, 3))}</span>` : '';
    cells += `<div class="mv-cell ${d.getMonth() !== c.getMonth() ? 'out' : ''} ${sameDay(d, today) ? 'today' : ''}" data-date="${+d}">
      ${wk}<button class="mv-num" data-day="${+d}">${label}</button>${shown.map(chipHtml).join('')}${more}</div>`;
  }
  $('#main').innerHTML = `<div class="mv"><div class="mv-head" style="grid-template-columns:repeat(${showDow.length},1fr)">${showDow.map(d => `<div>${DOW_SHORT[d]}</div>`).join('')}</div>
    <div class="mv-grid" style="grid-template-columns:repeat(${showDow.length},minmax(0,1fr));grid-template-rows:repeat(${weeks},minmax(0,1fr))">${cells}</div></div>`;
  const grid = $('.mv-grid');
  grid.addEventListener('mousedown', e => {
    const chip = e.target.closest('.mv-chip');
    if (!chip || e.button !== 0 || chip.classList.contains('draft')) return;
    const i = state.rendered.get(chip.dataset.key);
    drag = { type: i.readonly ? 'click' : 'mmove', inst: i, el: chip, x0: e.clientX, y0: e.clientY, moved: false, from: +chip.closest('.mv-cell').dataset.date };
    e.preventDefault();
  });
  grid.addEventListener('click', e => {
    if (consumeClick()) return;
    const more = e.target.closest('[data-more]');
    if (more) return openDayPop(new Date(+more.dataset.more), more);
    const day = e.target.closest('[data-day]');
    if (day) { state.cursor = new Date(+day.dataset.day); state.view = 'day'; render(); return; }
    if (e.target.closest('.mv-chip')) return;
    const cell = e.target.closest('.mv-cell');
    if (!cell) return;
    const d = new Date(+cell.dataset.date);
    state.draft = mkDraft(d, addDays(d, 1), true);
    renderMonthView();
    openQuick($('.mv-chip.draft'));
  });
}

/* =====================================================================
   Year view
   ===================================================================== */
function renderYearView() {
  const y = state.cursor.getFullYear(), today = new Date();
  const evDays = new Set(instancesIn(new Date(y, 0, 1), new Date(y + 1, 0, 1)).map(i => +sod(i.start)));
  let html = '<div class="yv">';
  for (let m = 0; m < 12; m++) {
    const first = new Date(y, m, 1), start = startOfWeek(first);
    html += `<div class="yv-m"><div class="yv-t">Tháng ${m + 1}</div><div class="yv-g">${dowOrder().map(d => `<span class="dw">${DOW_MINI[d]}</span>`).join('')}`;
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      if (d.getMonth() !== m) { html += '<span></span>'; continue; }
      html += `<button data-d="${+d}" class="${sameDay(d, today) ? 'today' : ''} ${evDays.has(+d) ? 'has' : ''}">${d.getDate()}</button>`;
    }
    html += '</div></div>';
  }
  $('#main').innerHTML = html + '</div>';
  $('.yv').addEventListener('click', e => { if (consumeClick()) return; const b = e.target.closest('[data-d]'); if (b) openDayPop(new Date(+b.dataset.d), b); });
}

/* =====================================================================
   Schedule / search results view
   ===================================================================== */
function renderListView(list, { title, more } = {}) {
  const today = new Date();
  const groups = new Map();
  const from = state.view === 'schedule' ? sod(state.cursor) : null;
  for (const i of list.sort((a, b) => a.start - b.start)) {
    const day = +sod(from && i.start < from ? from : i.start);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(i);
  }
  let html = `<div class="sv">${title ? `<div class="sv-title">${title}</div>` : ''}`;
  if (!groups.size) html += `<div class="sv-empty"><span class="mi">event_busy</span><div>${state.view === 'search' ? 'Không tìm thấy kết quả nào' : 'Không có sự kiện nào trong khoảng thời gian này'}</div></div>`;
  for (const [day, items] of groups) {
    const d = new Date(day);
    html += `<div class="sv-day ${sameDay(d, today) ? 'today' : ''}"><div class="sv-date"><button class="sv-num" data-day="${day}">${d.getDate()}</button><span>THG ${d.getMonth() + 1}${d.getFullYear() !== today.getFullYear() ? ' ' + d.getFullYear() : ''}, ${DOW_SHORT[d.getDay()]}</span></div><div class="sv-items">` +
      items.map(i => `<div class="sv-row ${evClasses(i)}" data-key="${reg(i)}"><span class="dot" style="background:${colorOf(i)}"></span>
        <span class="sv-time">${i.allDay ? 'Cả ngày' : fmtRange(i.start, i.end)}</span><span class="sv-name">${typeIcon(i)}${titleOf(i)}${i.location ? `<small>${esc(i.location)}</small>` : ''}</span></div>`).join('') + '</div></div>';
  }
  if (more) html += `<button class="btn-text sv-more" data-loadmore>Xem thêm</button>`;
  $('#main').innerHTML = html + '</div>';
  $('.sv').addEventListener('click', e => {
    const row = e.target.closest('.sv-row');
    if (row) return openDetail(state.rendered.get(row.dataset.key), row);
    const n = e.target.closest('[data-day]');
    if (n) { state.cursor = new Date(+n.dataset.day); state.view = 'day'; render(); }
    if (e.target.closest('[data-loadmore]')) { state.schedDays += 30; render(); }
  });
}
function renderScheduleView() {
  const rs = sod(state.cursor);
  renderListView(instancesIn(rs, addDays(rs, state.schedDays)), { more: true });
}
function renderSearchView() {
  const now = sod(new Date());
  renderListView(instancesIn(addDays(now, -730), addDays(now, 730)), { title: `Kết quả cho “${esc(state.search)}”` });
}

/* =====================================================================
   Render orchestration
   ===================================================================== */
const isGrid = () => ['day', 'week', '4day'].includes(state.view);
function renderMain() {
  $('#main').onclick = null;
  if (state.view !== 'moments' && typeof moStopCam === 'function') moStopCam();
  $('#blogBtn').classList.toggle('on', state.view === 'blog'); $('#momentsBtn').classList.toggle('on', state.view === 'moments');
  if (state.view === 'blog') return renderBlogView();
  if (state.view === 'moments') return renderMomentsView();
  if (state.view === 'month') renderMonthView();
  else if (state.view === 'year') renderYearView();
  else if (state.view === 'schedule') renderScheduleView();
  else if (state.view === 'search') renderSearchView();
  else renderTimeGridView();
}
function refreshEvents() {
  if (state.view === 'blog' || state.view === 'moments') { if (state.panel && state.panel !== 'notes') renderPanel(); return; }
  if (isGrid() && $('.tg')) { renderAllDay(); renderTimed(); } else renderMain();
  if (state.panel && state.panel !== 'notes') renderPanel();
}
function render() {
  state.rendered.clear();
  renderHeader(); renderMini(); renderCals(); renderPersonChip(); renderMain(); renderPanel();
}

/* =====================================================================
   Drag: create / move / resize (grid) & move (month)
   ===================================================================== */
let drag = null;
function mkDraft(start, end, allDay = false) {
  return { id: '__draft', key: '__draft', draft: true, type: 'event', title: '', start, end, allDay, calId: defaultCalId(), desc: '', location: '', color: null, guests: [], reminders: [] };
}
const yToMin = (y, col) => clamp((y - col.getBoundingClientRect().top) / HOUR_H * 60, 0, 1440);
function colAtX(x) {
  const cols = $$('.day-col');
  return cols.find(c => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; })
    || (x < cols[0].getBoundingClientRect().left ? cols[0] : cols[cols.length - 1]);
}
function onGridDown(e) {
  if (e.button !== 0) return;
  const evNode = e.target.closest('.ev');
  if (evNode) {
    if (evNode.classList.contains('draft')) return;
    const i = state.rendered.get(evNode.dataset.key);
    const col = evNode.closest('.day-col');
    drag = {
      type: i.readonly ? 'click' : e.target.classList.contains('rz') ? 'resize' : 'move', inst: i, el: evNode,
      x0: e.clientX, y0: e.clientY, moved: false, offset: yToMin(e.clientY, col) - (i.start - +col.dataset.date) / 60000
    };
  } else {
    const col = e.target.closest('.day-col');
    if (!col) return;
    const ds = new Date(+col.dataset.date);
    const m = Math.floor(yToMin(e.clientY, col) / SNAP) * SNAP;
    drag = { type: 'create', ds, col, m0: m, x0: e.clientX, y0: e.clientY, moved: false };
    state.draft = mkDraft(addMin(ds, m), addMin(ds, Math.min(m + S().defaultDur, 1440)));
    renderTimed();
  }
  e.preventDefault();
}
document.addEventListener('mousemove', e => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
  if (drag.type === 'click') return;
  if (!drag.moved) { drag.moved = true; document.body.classList.add(drag.type === 'resize' ? 'resizing' : 'dragging'); }
  if (drag.type === 'mmove') {
    $$('.mv-cell.drop').forEach(c => c.classList.remove('drop'));
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('.mv-cell');
    if (cell) cell.classList.add('drop');
    drag.target = cell ? +cell.dataset.date : null;
    return;
  }
  autoScroll(e.clientY);
  const i = drag.inst;
  if (drag.type === 'create') {
    const cur = yToMin(e.clientY, drag.col);
    let s, en;
    if (cur >= drag.m0) { s = drag.m0; en = Math.max(drag.m0 + SNAP, Math.ceil(cur / SNAP) * SNAP); }
    else { s = Math.floor(cur / SNAP) * SNAP; en = drag.m0 + SNAP; }
    state.draft.start = addMin(drag.ds, s); state.draft.end = addMin(drag.ds, Math.min(en, 1440));
  } else if (drag.type === 'move') {
    const col = colAtX(e.clientX), ds = new Date(+col.dataset.date);
    const m = clamp(Math.round((yToMin(e.clientY, col) - drag.offset) / SNAP) * SNAP, 0, 1440 - SNAP);
    const start = addMin(ds, m);
    state.preview = { key: i.key, start, end: new Date(+start + (i.end - i.start)) };
  } else if (drag.type === 'resize') {
    const col = $(`.day-col[data-date="${+sod(i.start)}"]`) || colAtX(e.clientX);
    let end = addMin(new Date(+col.dataset.date), Math.round(yToMin(e.clientY, col) / SNAP) * SNAP);
    if (end - i.start < SNAP * 60000) end = addMin(i.start, SNAP);
    state.preview = { key: i.key, start: i.start, end };
  }
  renderTimed();
});
document.addEventListener('mouseup', () => {
  if (!drag) return;
  const d = drag; drag = null;
  document.body.classList.remove('dragging', 'resizing');
  stopAutoScroll();
  if (d.type === 'create') { renderTimed(); openQuick($('.ev.draft')); return; }
  if (d.type === 'mmove' && d.moved) {
    $$('.mv-cell.drop').forEach(c => c.classList.remove('drop'));
    blockClick = true;
    const delta = d.target != null ? Math.round((d.target - d.from) / DAY) : 0;
    if (delta) applyChange(d.inst, { start: addDays(d.inst.start, delta), end: addDays(d.inst.end, delta) });
    return;
  }
  if (d.moved && d.type !== 'click') {
    const p = state.preview;
    if (p && (+p.start !== +d.inst.start || +p.end !== +d.inst.end)) applyChange(d.inst, { start: p.start, end: p.end });
    else { state.preview = null; renderTimed(); }
    return;
  }
  if (d.type === 'mmove') blockClick = true;
  openDetail(d.inst, d.el.isConnected ? d.el : $(`[data-key="${CSS.escape(d.inst.key)}"]`));
});
let scrollTimer = null;
function autoScroll(y) {
  const sc = $('.tg-scroll'); if (!sc) return;
  const r = sc.getBoundingClientRect();
  const v = y < r.top + 30 ? -12 : y > r.bottom - 30 ? 12 : 0;
  stopAutoScroll();
  if (v) scrollTimer = setInterval(() => { sc.scrollTop += v; }, 16);
}
function stopAutoScroll() { clearInterval(scrollTimer); scrollTimer = null; }

/* =====================================================================
   Mutations (with recurring-scope handling and undo)
   ===================================================================== */
function fixByDay(ev, oldStart) {
  if (ev.recur && ev.recur.freq === 'weekly' && ev.recur.byDay && ev.recur.byDay.length === 1 && ev.recur.byDay[0] === oldStart.getDay())
    ev.recur = { ...ev.recur, byDay: [ev.start.getDay()] };
}
async function askScope(title, allowFollowing = true) {
  const l = await dialog({
    title, ok: 'OK',
    html: `<label class="radio"><input type="radio" name="scope" value="one" checked> Sự kiện này</label>
      ${allowFollowing ? '<label class="radio"><input type="radio" name="scope" value="following"> Sự kiện này và các sự kiện tiếp theo</label>' : ''}
      <label class="radio"><input type="radio" name="scope" value="all"> Tất cả sự kiện</label>`
  });
  return l ? $('input[name=scope]:checked', l).value : null;
}
async function applyChange(i, changes) {
  const m = byId(i.masterId);
  if (!m) { state.preview = null; refreshEvents(); return false; }
  const snap = snapshot();
  const ns = changes.start ?? i.start, ne = changes.end ?? i.end;
  if (m.recur && i.occ != null) {
    const scope = await askScope('Chỉnh sửa sự kiện định kỳ');
    if (!scope) { state.preview = null; refreshEvents(); return false; }
    if (scope === 'one') {
      m.exdates = [...(m.exdates || []), i.occ];
      state.events.push({ ...m, ...changes, start: ns, end: ne, id: uid(), recur: null, exdates: [] });
    } else if (scope === 'following' && i.occ !== +m.start) {
      const nu = { ...m, recur: m.recur && { ...m.recur, count: null }, ...changes, start: ns, end: ne, id: uid(), exdates: (m.exdates || []).filter(x => x > i.occ) };
      fixByDay(nu, i.start);
      m.recur = { ...m.recur, until: new Date(i.occ - 1), count: null };
      state.events.push(nu);
    } else {
      const delta = ns - i.start, dur = ne - ns, old = m.start;
      const s = new Date(+m.start + delta);
      Object.assign(m, changes, { start: s, end: new Date(+s + dur) });
      if (delta) { m.exdates = []; fixByDay(m, old); }
    }
  } else Object.assign(m, changes, { start: ns, end: ne });
  state.preview = null;
  save(); refreshEvents();
  toast('Đã lưu sự kiện', () => restore(snap));
  return true;
}
async function deleteInst(i) {
  const m = byId(i.masterId); if (!m) return;
  const snap = snapshot();
  if (m.recur && i.occ != null) {
    const scope = await askScope('Xóa sự kiện định kỳ');
    if (!scope) return;
    if (scope === 'one') m.exdates = [...(m.exdates || []), i.occ];
    else if (scope === 'following' && i.occ !== +m.start) m.recur = { ...m.recur, until: new Date(i.occ - 1), count: null };
    else state.events = state.events.filter(e => e !== m);
  } else state.events = state.events.filter(e => e !== m);
  save(); refreshEvents();
  toast(m.type === 'task' ? 'Đã xóa việc cần làm' : 'Đã xóa sự kiện', () => restore(snap));
}
function toggleDone(i) {
  if (i.gtask) return gtToggle(i.gtask.id);
  const m = byId(i.masterId); if (!m) return;
  m.done = !m.done; save(); refreshEvents();
  toast(m.done ? 'Đã đánh dấu là hoàn thành' : 'Đã đánh dấu là chưa hoàn thành', () => { m.done = !m.done; save(); refreshEvents(); });
}

/* =====================================================================
   Popovers
   ===================================================================== */
const pop = $('#popover');
let blockClick = false;
const consumeClick = () => { const b = blockClick; blockClick = false; return b; };
function showPop(html, anchor) {
  pop.innerHTML = html; pop.hidden = false; delete pop.dataset.key;
  const r = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : { left: innerWidth / 2 - 200, right: innerWidth / 2 - 200, top: innerHeight / 4 };
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = r.right + 12;
  if (left + pw > innerWidth - 8) left = r.left - pw - 12;
  if (left < 8) left = clamp(r.left, 8, innerWidth - pw - 8);
  pop.style.left = left + 'px'; pop.style.top = clamp(r.top, 8, innerHeight - ph - 8) + 'px';
}
function closePop() {
  if (pop.hidden) return;
  pop.hidden = true; pop.innerHTML = ''; delete pop.dataset.key;
  if (state.draft) { state.draft = null; refreshEvents(); }
}
const ctx = $('#ctx');
let ctxHandler = null;
function openCtx(html, anchor, onPick) {
  ctx.innerHTML = html; ctx.hidden = false; ctxHandler = onPick;
  const r = anchor.getBoundingClientRect();
  const w = ctx.offsetWidth, h = ctx.offsetHeight;
  ctx.style.left = clamp(r.left, 8, innerWidth - w - 8) + 'px';
  ctx.style.top = (r.bottom + h + 4 > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4) + 'px';
}
ctx.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  ctx.hidden = true; ctxHandler && ctxHandler(b.dataset.a);
});
document.addEventListener('mousedown', e => {
  const t = e.target;
  blockClick = false;
  if (!ctx.hidden && !ctx.contains(t) && !t.closest('[data-ctx-trigger]')) ctx.hidden = true;
  if (!$('#viewMenu').hidden && !t.closest('.view-wrap')) $('#viewMenu').hidden = true;
  if (!peopleSug.hidden && !t.closest('.people-wrap')) peopleSug.hidden = true;
  if (!pop.hidden && !pop.contains(t) && !t.closest('.dlg-layer, .ctx, .toast') && $('#modal').hidden) {
    closePop();
    if (t.closest('.tg-cols, .mv-grid, .tg-allday, .yv')) { e.stopPropagation(); blockClick = true; }
  }
}, true);

const calOptions = sel => state.cals.filter(c => c.group === 'mine' && c.id !== 'tasks').map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
function whenText(e) {
  if (e.allDay) {
    const last = addDays(e.end, -1);
    return sameDay(e.start, last) ? fmtDate(e.start) : `${fmtDate(e.start)} – ${fmtDate(last)}`;
  }
  return sameDay(e.start, e.end) || +e.end === +addDays(sod(e.start), 1)
    ? `${fmtDate(e.start)} · ${fmtRange(e.start, e.end)}`
    : `${fmtDate(e.start)}, ${fmtTime(e.start)} – ${fmtDate(e.end)}, ${fmtTime(e.end)}`;
}
function parseGuests(s) {
  return s.split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(isEmail).map(email => ({ email, rsvp: 'needsAction' }));
}

/* ---------- quick create ---------- */
function openQuick(anchor) {
  const d = state.draft; if (!d) return;
  const collect = () => {
    const t = $('.qc-title', pop); if (t) d.title = t.value.trim();
    $$('[data-f]', pop).forEach(i => d[i.dataset.f] = i.value.trim());
    const g = $('[data-g]', pop); if (g) d.guests = parseGuests(g.value);
    const c = $('.qc-cal', pop); if (c) d.calId = c.value;
  };
  const draw = () => {
    const isTask = d.type === 'task', isAppt = d.type === 'appointment';
    showPop(`
      <div class="pop-bar"><button class="icon-btn" data-act="close" title="Đóng"><span class="mi">close</span></button></div>
      <div class="qc">
        <input class="qc-title" placeholder="Thêm tiêu đề" maxlength="200" value="${esc(d.title)}">
        <div class="qc-tabs">${[['event', 'Sự kiện'], ['task', 'Việc cần làm'], ['appointment', 'Lịch hẹn']].map(([k, n]) => `<button data-type="${k}" class="${d.type === k ? 'on' : ''}">${n}</button>`).join('')}</div>
        <div class="qc-row"><span class="mi">schedule</span><div class="when" data-act="more" title="Thay đổi thời gian">${whenText(d)}<small>${isAppt ? 'Lịch hẹn có thể đặt' : 'Không lặp lại'}</small></div></div>
        ${isTask ? `
          <div class="qc-row"><span class="mi">notes</span><input class="qc-in" data-f="desc" placeholder="Thêm nội dung mô tả" value="${esc(d.desc)}"></div>
          <div class="qc-row"><span class="mi">checklist</span><div>Việc cần làm của tôi</div></div>` : `
          ${isAppt ? '' : `<div class="qc-row"><span class="mi">group</span><input class="qc-in" data-g placeholder="Thêm khách (email, cách nhau bằng dấu phẩy)" value="${esc((d.guests || []).map(g => g.email).join(', '))}"></div>`}
          <div class="qc-row"><span class="mi">location_on</span><input class="qc-in" data-f="location" placeholder="Thêm vị trí" value="${esc(d.location)}"></div>
          <div class="qc-row"><span class="mi">notes</span><input class="qc-in" data-f="desc" placeholder="Thêm nội dung mô tả" value="${esc(d.desc)}"></div>
          <div class="qc-row"><span class="mi">calendar_today</span><select class="qc-cal">${calOptions(d.calId)}</select></div>`}
        <div class="qc-actions"><button class="btn-text" data-act="more">Tùy chọn khác</button><button class="btn-primary" data-act="save">Lưu</button></div>
      </div>`, anchor);
    const t = $('.qc-title', pop);
    setTimeout(() => t.focus(), 0);
    t.addEventListener('keydown', e => { if (e.key === 'Enter') { collect(); commitDraft(); } });
    t.addEventListener('input', () => { d.title = t.value; $$('[data-key="__draft"] .ev-title, [data-key="__draft"] .ev-1line b').forEach(n => n.textContent = t.value || '(Không có tiêu đề)'); });
    const cal = $('.qc-cal', pop);
    if (cal) cal.addEventListener('change', () => { d.calId = cal.value; refreshEvents(); });
  };
  pop.onclick = e => {
    const tab = e.target.closest('[data-type]');
    if (tab) {
      collect(); d.type = tab.dataset.type;
      d.calId = d.type === 'task' ? 'tasks' : (d.calId === 'tasks' ? defaultCalId() : d.calId);
      refreshEvents(); return draw();
    }
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'close') closePop();
    if (a === 'save') { collect(); commitDraft(); }
    if (a === 'more') { collect(); const copy = { ...d }; pop.hidden = true; openEditor(copy, true); }
  };
  draw();
}
function commitDraft() {
  const d = state.draft; if (!d) return;
  const snap = snapshot();
  const ev = parseEvent({ ...d, id: uid(), reminders: d.type === 'task' || S().defaultReminder < 0 ? [] : [S().defaultReminder] });
  delete ev.draft; delete ev.key;
  state.events.push(ev); state.draft = null; save();
  pop.hidden = true; refreshEvents();
  toast(ev.type === 'task' ? 'Đã tạo việc cần làm' : 'Đã lưu sự kiện', () => restore(snap));
}

/* ---------- event details ---------- */
const RSVP = { accepted: ['check_circle', 'Đồng ý', '#188038'], declined: ['cancel', 'Từ chối', '#d93025'], tentative: ['help', 'Có thể', '#5f6368'], needsAction: ['schedule', 'Đang chờ', '#5f6368'] };
function openDetail(i, anchor) {
  if (!i) return;
  const m = i.readonly ? i : byId(i.masterId);
  if (!m) return;
  const cal = calOf(i), g = m.guests || [];
  const counts = g.reduce((a, x) => (a[x.rsvp] = (a[x.rsvp] || 0) + 1, a), {});
  showPop(`
    <div class="pop-bar">
      ${i.readonly ? '' : `
      <button class="icon-btn" data-act="edit" title="Chỉnh sửa sự kiện"><span class="mi">edit</span></button>
      <button class="icon-btn" data-act="del" title="Xóa"><span class="mi">delete</span></button>
      ${g.length ? `<button class="icon-btn" data-act="mail" title="Gửi email cho khách"><span class="mi">mail</span></button>` : ''}
      <button class="icon-btn" data-act="more" title="Tùy chọn" data-ctx-trigger><span class="mi">more_vert</span></button>`}
      <button class="icon-btn" data-act="close" title="Đóng"><span class="mi">close</span></button>
    </div>
    <div class="dt">
      <div class="dt-row"><span class="sw" style="background:${colorOf(i)}"></span><div>
        <div class="dt-title ${m.type === 'task' && m.done ? 'strike' : ''}">${titleOf(i)}</div>
        <div class="dt-sub">${whenText(i)}</div>
        ${m.recur ? `<div class="dt-sub">${recurText(m.recur)}</div>` : ''}
        ${m.type === 'appointment' ? '<div class="dt-sub">Lịch hẹn · Trang đặt lịch đang bật</div>' : ''}</div></div>
      ${m.type === 'task' ? `<div class="dt-row"><span class="mi"></span><button class="btn-tonal" data-act="done">${m.done ? 'Đánh dấu là chưa hoàn thành' : 'Đánh dấu là đã hoàn thành'}</button></div>` : ''}
      ${m.location ? `<div class="dt-row"><span class="mi">location_on</span><div class="dt-desc">${esc(m.location)}<br><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(m.location)}" target="_blank" rel="noopener">Xem bản đồ</a></div></div>` : ''}
      ${g.length ? `<div class="dt-row"><span class="mi">group</span><div style="flex:1"><div>${g.length + 1} khách</div>
        <div class="dt-sub">${[counts.accepted && `${counts.accepted} đồng ý`, counts.declined && `${counts.declined} từ chối`, counts.tentative && `${counts.tentative} có thể`, counts.needsAction && `${counts.needsAction} đang chờ`].filter(Boolean).join(', ')}</div>
        <div class="guest"><span class="av" style="background:#8e24aa">B</span><span>Bạn<small>Người tổ chức</small></span></div>
        ${g.map(x => `<div class="guest"><span class="av" style="background:${avColor(x.email)}">${esc(x.email[0].toUpperCase())}<span class="mi st" style="color:${RSVP[x.rsvp][2]}" title="${RSVP[x.rsvp][1]}">${RSVP[x.rsvp][0]}</span></span><span>${esc(x.email)}</span></div>`).join('')}</div></div>` : ''}
      ${m.desc ? `<div class="dt-row"><span class="mi">notes</span><div class="dt-desc">${esc(m.desc)}</div></div>` : ''}
      ${(m.reminders || []).length ? `<div class="dt-row"><span class="mi">notifications</span><div>${m.reminders.map(reminderText).join('<br>')}</div></div>` : ''}
      <div class="dt-row"><span class="mi">${i.readonly ? 'event' : 'calendar_today'}</span><div>${esc(cal.name)}</div></div>
      ${i.gtask ? '<div class="dt-row"><span class="mi">open_in_new</span><a href="https://tasks.google.com/" target="_blank" rel="noopener">Mở trong Google Tasks</a></div>' : ''}
      ${i.notion ? `<div class="dt-row"><span class="mi">open_in_new</span><a href="${esc(i.notion.url)}" target="_blank" rel="noopener">Mở trong Notion</a></div>` : ''}
      ${g.length && !i.readonly ? `<div class="dt-rsvp"><span>Tham gia?</span>${[['accepted', 'Có'], ['declined', 'Không'], ['tentative', 'Có thể']].map(([k, n]) => `<button data-rsvp="${k}" class="${m.selfRsvp === k ? 'on' : ''}">${n}</button>`).join('')}</div>` : ''}
    </div>`, anchor);
  pop.dataset.key = i.key;
  pop.onclick = e => {
    const r = e.target.closest('[data-rsvp]');
    if (r) { m.selfRsvp = r.dataset.rsvp; save(); return openDetail(i, anchor); }
    const btn = e.target.closest('[data-act]'); const a = btn?.dataset.act;
    if (a === 'close') closePop();
    if (a === 'del') { closePop(); deleteInst(i); }
    if (a === 'edit') { closePop(); openEditor(i, false); }
    if (a === 'done') { closePop(); toggleDone(i); }
    if (a === 'mail') location.href = `mailto:${g.map(x => x.email).join(',')}?subject=${encodeURIComponent(m.title)}`;
    if (a === 'more') openCtx(`<button data-a="dup"><span>Nhân bản</span></button><button data-a="ics"><span>Xuất tệp .ics</span></button><button data-a="color"><span>Đổi màu…</span></button>${typeof ntConnected === 'function' && ntConnected() ? `<button data-a="notion"><span>Thêm vào Notion (${esc(nt.cfg.dbTitle)})</span></button>` : ''}`, btn, x => {
      if (x === 'notion') { closePop(); ntExport(m, i); }
      if (x === 'dup') { closePop(); openEditor({ ...m, start: i.start, end: i.end, id: null, masterId: null, exdates: [] }, true); }
      if (x === 'ics') download(`${(m.title || 'su-kien').replace(/[^\w\u00C0-\u1EF9 -]/g, '')}.ics`, toICS([m]));
      if (x === 'color') openCtx(`<div class="ctx-colors">${COLORS.map(([n, c]) => `<button data-a="${c}" title="${n}" style="background:${c}">${m.color === c ? '<span class="mi">check</span>' : ''}</button>`).join('')}</div><button data-a="none"><span>Màu mặc định của lịch</span></button>`, btn, c => {
        m.color = c === 'none' ? null : c; save(); refreshEvents(); closePop();
      });
    });
  };
}

/* ---------- list of a day's events (month "more", year click) ---------- */
function openDayPop(d, anchor) {
  const list = instancesIn(d, addDays(d, 1)).sort((a, b) => (isAllDayRow(b) - isAllDayRow(a)) || (a.start - b.start));
  showPop(`<div class="pop-bar"><button class="icon-btn" data-act="close" title="Đóng"><span class="mi">close</span></button></div>
    <div class="daypop"><div class="dp-dow">${DOW_SHORT[d.getDay()]}</div><button class="dp-num ${sameDay(d, new Date()) ? 'today' : ''}" data-act="goto">${d.getDate()}</button>
    <div class="dp-list">${list.length ? list.map(chipHtml).join('') : '<div class="empty">Không có sự kiện nào được lên lịch vào ngày này.</div>'}</div>
    <button class="btn-text" data-act="new">Tạo sự kiện</button></div>`, anchor);
  pop.onclick = e => {
    const chip = e.target.closest('.mv-chip');
    if (chip) return openDetail(state.rendered.get(chip.dataset.key), anchor);
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'close') closePop();
    if (a === 'goto') { closePop(); state.cursor = d; state.view = 'day'; render(); }
    if (a === 'new') { closePop(); const s = new Date(d); s.setHours(9, 0, 0, 0); openEditor(mkDraft(s, addMin(s, S().defaultDur)), true); }
  };
}

/* =====================================================================
   Full editor
   ===================================================================== */
const modal = $('#modal');
function recurToSel(r, start) {
  if (!r) return 'none';
  if (r.until || r.count || (r.interval || 1) !== 1) return 'custom';
  if (r.freq === 'daily') return 'daily';
  if (r.freq === 'weekly') {
    const b = (r.byDay || [start.getDay()]).slice().sort().join();
    if (b === '1,2,3,4,5') return 'weekdays';
    if (b === String(start.getDay())) return 'weekly';
    return 'custom';
  }
  return r.freq;
}
function recurOptions(d, sel) {
  const o = [['none', 'Không lặp lại'], ['daily', 'Hằng ngày'], ['weekly', `Hằng tuần vào ${DOW_FULL[d.getDay()]}`],
    ['monthly', `Hằng tháng vào ngày ${d.getDate()}`], ['yearly', `Hằng năm vào ngày ${d.getDate()} tháng ${d.getMonth() + 1}`],
    ['weekdays', 'Mọi ngày trong tuần (Thứ Hai đến Thứ Sáu)'], ['custom', 'Tùy chỉnh…']];
  return o.map(([v, n]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${n}</option>`).join('');
}
function openEditor(ev, isNew) {
  const master = !isNew && ev.masterId ? byId(ev.masterId) : null;
  const src = master ? { ...master, start: ev.start, end: ev.end } : ev;
  const type = src.type || 'event';
  const isTask = type === 'task';
  const endDate = src.allDay ? addDays(src.end, -1) : src.end;
  let guests = (src.guests || []).map(g => ({ ...g }));
  let reminders = isNew && !(src.reminders || []).length && !isTask && S().defaultReminder >= 0 ? [S().defaultReminder] : [...(src.reminders || [])];
  let color = src.color || null;
  const r = src.recur || {};
  const rSel = recurToSel(src.recur, src.start);
  const rcDays = new Set(r.byDay || [src.start.getDay()]);
  modal.innerHTML = `<div class="dlg big" role="dialog">
    <div class="dlg-top">
      <button class="icon-btn" data-act="cancel" title="Đóng"><span class="mi">close</span></button>
      <input class="ttl" id="fTitle" placeholder="${isTask ? 'Thêm tiêu đề cho việc cần làm' : 'Thêm tiêu đề'}" value="${esc(src.title)}">
      <button class="btn-primary" data-act="save">Lưu</button>
    </div>
    <div class="dlg-line"><span class="mi">schedule</span>
      <input type="date" id="fSD" value="${toDateInput(src.start)}">
      <input type="time" id="fST" step="900" value="${toTimeInput(src.start)}">
      <span class="to">đến</span>
      <input type="time" id="fET" step="900" value="${toTimeInput(src.end)}">
      <input type="date" id="fED" value="${toDateInput(endDate)}">
    </div>
    <div class="dlg-line"><span class="mi"></span><label><input type="checkbox" id="fAD" ${src.allDay ? 'checked' : ''}> Cả ngày</label>
      <select id="fRec">${recurOptions(src.start, rSel)}</select></div>
    <div class="rec-custom" id="fRecCustom" ${rSel === 'custom' ? '' : 'hidden'}>
      <div class="dlg-line"><span class="mi"></span>Lặp lại mỗi <input type="number" id="rcInt" min="1" max="99" value="${r.interval || 1}">
        <select id="rcFreq">${[['daily', 'ngày'], ['weekly', 'tuần'], ['monthly', 'tháng'], ['yearly', 'năm']].map(([v, n]) => `<option value="${v}" ${(r.freq || 'weekly') === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="dlg-line" id="rcDaysLine"><span class="mi"></span>Lặp lại vào <div class="rc-days">${[0, 1, 2, 3, 4, 5, 6].map(d => `<button type="button" data-wd="${d}" class="${rcDays.has(d) ? 'on' : ''}">${DOW_MINI[d]}</button>`).join('')}</div></div>
      <div class="dlg-line rc-end"><span class="mi"></span><span>Kết thúc</span>
        <label><input type="radio" name="rcEnd" value="never" ${!r.until && !r.count ? 'checked' : ''}> Không bao giờ</label>
        <label><input type="radio" name="rcEnd" value="on" ${r.until ? 'checked' : ''}> Vào ngày <input type="date" id="rcUntil" value="${toDateInput(r.until || addDays(src.start, 90))}"></label>
        <label><input type="radio" name="rcEnd" value="after" ${r.count ? 'checked' : ''}> Sau <input type="number" id="rcCount" min="1" max="999" value="${r.count || 13}"> lần</label>
      </div>
    </div>
    <div class="dlg-cols ${isTask ? 'task' : ''}">
      <div class="dlg-left">
        ${isTask ? '' : `<div class="dlg-line"><span class="mi">location_on</span><input type="text" id="fLoc" placeholder="Thêm vị trí" value="${esc(src.location)}"></div>`}
        ${isTask ? '' : `<div class="dlg-line" style="align-items:flex-start"><span class="mi" style="margin-top:8px">notifications</span><div id="fRems" class="rems"></div></div>`}
        <div class="dlg-line"><span class="mi">calendar_today</span>
          ${isTask ? '<span>Việc cần làm của tôi</span>' : `<select id="fCal">${calOptions(src.calId)}</select>`}
          <div class="colors" id="fColors">
            <button type="button" data-c="" title="Màu mặc định của lịch" class="${!color ? 'on' : ''}" style="background:${calOf(src).color};box-shadow:0 0 0 2px #fff,0 0 0 3px #c4c7c5"><span class="mi">check</span></button>
            ${COLORS.map(([n, c]) => `<button type="button" data-c="${c}" title="${n}" class="${color === c ? 'on' : ''}" style="background:${c}"><span class="mi">check</span></button>`).join('')}
          </div></div>
        ${isTask ? '' : `<div class="dlg-line"><span class="mi">work</span>
          <select id="fBusy"><option value="busy" ${src.busy !== 'free' ? 'selected' : ''}>Bận</option><option value="free" ${src.busy === 'free' ? 'selected' : ''}>Rảnh</option></select>
          <select id="fVis">${[['default', 'Chế độ hiển thị mặc định'], ['public', 'Công khai'], ['private', 'Riêng tư']].map(([v, n]) => `<option value="${v}" ${(src.visibility || 'default') === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`}
        <div class="dlg-line" style="align-items:flex-start"><span class="mi" style="margin-top:8px">notes</span><textarea id="fDesc" placeholder="Thêm nội dung mô tả">${esc(src.desc)}</textarea></div>
      </div>
      ${isTask ? '' : `<div class="dlg-right">
        <div class="g-head">Khách</div>
        <input type="text" id="fGuest" list="fGuestList" placeholder="Thêm khách (nhập email rồi nhấn Enter)">
        <datalist id="fGuestList">${contacts().map(([em]) => `<option value="${esc(em)}">`).join('')}</datalist>
        <div id="fGuests"></div>
        <div class="g-head sm">Quyền của khách</div>
        <label class="perm"><input type="checkbox" id="pEdit" ${src.perms?.edit ? 'checked' : ''}> Sửa đổi sự kiện</label>
        <label class="perm"><input type="checkbox" id="pInvite" ${src.perms?.invite !== false ? 'checked' : ''}> Mời người khác</label>
        <label class="perm"><input type="checkbox" id="pSee" ${src.perms?.see !== false ? 'checked' : ''}> Xem danh sách khách</label>
      </div>`}
    </div>
    ${!isNew ? `<div class="dlg-actions"><button class="btn-text danger" data-act="delete">Xóa</button></div>` : ''}
  </div>`;
  modal.hidden = false;

  const renderGuests = () => {
    const box = $('#fGuests'); if (!box) return;
    box.innerHTML = guests.length ? `<div class="g-sum">${guests.length} khách</div>` + guests.map((g, k) => `<div class="guest"><span class="av" style="background:${avColor(g.email)}">${esc(g.email[0].toUpperCase())}<span class="mi st" style="color:${RSVP[g.rsvp][2]}">${RSVP[g.rsvp][0]}</span></span><span>${esc(g.email)}<small>${RSVP[g.rsvp][1]}</small></span><button class="icon-btn sm" data-rmg="${k}" title="Xóa"><span class="mi">close</span></button></div>`).join('') : '';
  };
  const addGuest = () => {
    const inp = $('#fGuest');
    const vals = inp.value.split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    const bad = vals.filter(v => !isEmail(v));
    vals.filter(isEmail).forEach(v => { if (!guests.some(g => g.email === v)) guests.push({ email: v, rsvp: 'needsAction' }); });
    inp.value = bad.join(', ');
    if (bad.length) toast('Địa chỉ email không hợp lệ: ' + bad.join(', '));
    renderGuests();
  };
  const renderRems = () => {
    const box = $('#fRems'); if (!box) return;
    box.innerHTML = reminders.map((m, k) => `<div class="rem"><select data-rem="${k}">${REMINDER_OPTS.map(o => `<option value="${o}" ${o === m ? 'selected' : ''}>${reminderText(o)}</option>`).join('')}${REMINDER_OPTS.includes(m) ? '' : `<option selected value="${m}">${reminderText(m)}</option>`}</select><button class="icon-btn sm" data-rmr="${k}" title="Xóa thông báo"><span class="mi">close</span></button></div>`).join('') +
      (reminders.length < 5 ? '<button class="btn-text" data-addrem>Thêm thông báo</button>' : '');
  };
  renderGuests(); renderRems();
  const syncAD = () => { const on = $('#fAD').checked; $('#fST').style.display = $('#fET').style.display = on ? 'none' : ''; };
  const syncRec = () => {
    $('#fRecCustom').hidden = $('#fRec').value !== 'custom';
    $('#rcDaysLine').style.display = $('#rcFreq').value === 'weekly' ? '' : 'none';
  };
  syncAD(); syncRec();
  $('#fAD').onchange = syncAD;
  $('#fRec').onchange = syncRec;
  $('#rcFreq').onchange = syncRec;
  $('#fSD').onchange = () => {
    const v = $('#fRec').value; $('#fRec').innerHTML = recurOptions(fromInputs($('#fSD').value), v);
    if ($('#fED').value < $('#fSD').value) $('#fED').value = $('#fSD').value;
  };
  if ($('#fGuest')) {
    $('#fGuest').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addGuest(); } });
    $('#fGuest').addEventListener('change', () => { if (isEmail($('#fGuest').value.trim())) addGuest(); });
  }
  $('#fTitle').focus();
  modal.onchange = e => { const s = e.target.closest('[data-rem]'); if (s) reminders[+s.dataset.rem] = +s.value; };
  modal.onclick = async e => {
    if (e.target === modal) return closeEditor();
    const c = e.target.closest('[data-c]');
    if (c && c.closest('#fColors')) { color = c.dataset.c || null; $$('#fColors button').forEach(x => x.classList.toggle('on', x === c)); return; }
    const wd = e.target.closest('[data-wd]');
    if (wd) { wd.classList.toggle('on'); if (!$$('.rc-days .on').length) wd.classList.add('on'); return; }
    const rmg = e.target.closest('[data-rmg]');
    if (rmg) { guests.splice(+rmg.dataset.rmg, 1); return renderGuests(); }
    const rmr = e.target.closest('[data-rmr]');
    if (rmr) { reminders.splice(+rmr.dataset.rmr, 1); return renderRems(); }
    if (e.target.closest('[data-addrem]')) { reminders.push(30); return renderRems(); }
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'cancel') closeEditor();
    if (a === 'delete') { closeEditor(); deleteInst(ev); }
    if (a === 'save') {
      if ($('#fGuest') && $('#fGuest').value.trim()) addGuest();
      const allDay = $('#fAD').checked;
      let start, end;
      if (allDay) { start = fromInputs($('#fSD').value); end = addDays(fromInputs($('#fED').value), 1); if (end <= start) end = addDays(start, 1); }
      else {
        start = fromInputs($('#fSD').value, $('#fST').value || '00:00');
        end = fromInputs($('#fED').value, $('#fET').value || '00:00');
        if (end <= start) end = addMin(start, S().defaultDur);
      }
      if (isNaN(start) || isNaN(end)) return toast('Ngày giờ không hợp lệ');
      const v = $('#fRec').value;
      let recur = null;
      if (v === 'daily') recur = { freq: 'daily', interval: 1 };
      else if (v === 'weekly') recur = { freq: 'weekly', interval: 1, byDay: [start.getDay()] };
      else if (v === 'weekdays') recur = { freq: 'weekly', interval: 1, byDay: [1, 2, 3, 4, 5] };
      else if (v === 'monthly') recur = { freq: 'monthly', interval: 1 };
      else if (v === 'yearly') recur = { freq: 'yearly', interval: 1 };
      else if (v === 'custom') {
        const freq = $('#rcFreq').value, endMode = $('input[name=rcEnd]:checked').value;
        recur = {
          freq, interval: clamp(+$('#rcInt').value || 1, 1, 99),
          byDay: freq === 'weekly' ? $$('.rc-days .on').map(b => +b.dataset.wd) : null,
          until: endMode === 'on' ? fromInputs($('#rcUntil').value, '23:59') : null,
          count: endMode === 'after' ? clamp(+$('#rcCount').value || 1, 1, 999) : null
        };
      }
      if (recur) recur = { until: null, count: null, byDay: null, ...recur };
      const data = {
        title: $('#fTitle').value.trim(), start, end, allDay, type,
        location: $('#fLoc') ? $('#fLoc').value.trim() : '', desc: $('#fDesc').value,
        calId: isTask ? 'tasks' : $('#fCal').value, color, guests, reminders: [...new Set(reminders)].sort((x, y) => x - y), recur,
        busy: $('#fBusy') ? $('#fBusy').value : 'busy', visibility: $('#fVis') ? $('#fVis').value : 'default',
        perms: $('#pEdit') ? { edit: $('#pEdit').checked, invite: $('#pInvite').checked, see: $('#pSee').checked } : undefined
      };
      closeEditor();
      if (isNew) {
        const snap = snapshot();
        state.events.push(parseEvent({ ...data, id: uid(), exdates: [], done: false }));
        save(); refreshEvents();
        toast(isTask ? 'Đã tạo việc cần làm' : 'Đã lưu sự kiện', () => restore(snap));
      } else {
        const recurChanged = JSON.stringify(master?.recur || null) !== JSON.stringify(recur);
        if (master && master.recur && ev.occ != null && recurChanged) {
          // Changing the rule itself applies to the whole series (from this occurrence on), like most calendars
          const snap = snapshot();
          if (ev.occ === +master.start) Object.assign(master, data);
          else { master.recur = { ...master.recur, until: new Date(ev.occ - 1), count: null }; state.events.push(parseEvent({ ...master, ...data, id: uid(), exdates: [] })); }
          save(); refreshEvents(); toast('Đã lưu sự kiện', () => restore(snap));
        } else {
          const { recur: _r, ...rest } = data;
          await applyChange(ev, master && master.recur ? rest : data);
        }
      }
      if (isGrid() && !visibleDays().some(d => sameDay(d, start))) { state.cursor = sod(start); render(); }
    }
  };
}
function closeEditor() {
  modal.hidden = true; modal.innerHTML = '';
  if (state.draft) { state.draft = null; refreshEvents(); }
}
function newOfType(type) {
  const s = new Date(state.cursor), now = new Date();
  s.setHours(now.getHours() + 1, 0, 0, 0);
  const d = mkDraft(s, addMin(s, type === 'task' ? 30 : S().defaultDur));
  d.type = type; if (type === 'task') d.calId = 'tasks';
  delete d.draft; delete d.key; d.id = null;
  openEditor(d, true);
}

/* =====================================================================
   Generic dialog
   ===================================================================== */
function dialog({ title, html, ok = 'OK', cancel = 'Hủy', danger = false, onOpen, wide = false }) {
  return new Promise(res => {
    const layer = document.createElement('div');
    layer.className = 'modal dlg-layer';
    layer.innerHTML = `<div class="dlg small ${wide ? 'wide' : ''}" role="dialog"><h2>${title}</h2><div class="dlg-body">${html}</div>
      <div class="dlg-actions">${cancel ? `<button class="btn-text" data-r="0">${cancel}</button>` : ''}<button class="${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${ok}</button></div></div>`;
    document.body.append(layer);
    onOpen && onOpen(layer);
    const done = v => { layer.remove(); res(v); };
    layer.addEventListener('mousedown', e => { if (e.target === layer) done(null); });
    layer.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1' ? layer : null); });
    layer.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.stopPropagation(); done(null); }
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); done(layer); }
    });
    setTimeout(() => ($('input:not([type=radio]):not([type=checkbox]),textarea', layer) || $('[data-r="1"]', layer)).focus());
  });
}

/* =====================================================================
   Toast & reminders
   ===================================================================== */
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button data-u>Hủy</button>' : ''}<button class="x" title="Đóng"><span class="mi" style="font-size:20px">close</span></button>`;
  t.hidden = false;
  t.onclick = e => {
    if (e.target.closest('[data-u]')) undo();
    if (e.target.closest('button')) t.hidden = true;
  };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 7000);
}
let lastCheck = Date.now();
function checkReminders() {
  const now = Date.now();
  for (const i of instancesIn(new Date(lastCheck - DAY), new Date(now + 8 * DAY), { all: true })) {
    for (const m of i.reminders || []) {
      const t = +i.start - m * 60000;
      if (t > lastCheck && t <= now) notify(i, m);
    }
  }
  lastCheck = now;
}
function notify(i, m) {
  const body = `${whenText(i)}${i.location ? ' · ' + i.location : ''}`;
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(i.title || '(Không có tiêu đề)', { body, tag: i.key + m }); } catch (e) { /* ignore */ }
  }
  toast(`Lời nhắc: ${i.title || '(Không có tiêu đề)'} – ${m ? reminderText(m).toLowerCase() : 'bắt đầu ngay bây giờ'}`);
}
setInterval(checkReminders, 15000);

/* =====================================================================
   Side panel (notes / tasks / contacts / maps)
   ===================================================================== */
const panel = $('#sidePanel');
function renderPanel() {
  $$('.rail-btn[data-panel]').forEach(b => b.classList.toggle('on', b.dataset.panel === state.panel));
  $('#segTasks').classList.toggle('on', state.panel === 'tasks');
  $('#segCal').classList.toggle('on', state.panel !== 'tasks');
  if (!state.panel) { panel.hidden = true; return; }
  panel.hidden = false;
  const titles = { notes: 'Ghi chú', tasks: 'Việc cần làm', contacts: 'Danh bạ', maps: 'Bản đồ' };
  let body = '';
  if (state.panel === 'notes') body = `<textarea class="notes" id="notesArea" placeholder="Tạo ghi chú…">${esc(state.notes)}</textarea><div class="sp-hint">Ghi chú được lưu tự động</div>`;
  if (state.panel === 'tasks' && state.tasksTab === 'google' && typeof gtPanelHtml === 'function') body = gtPanelHtml();
  else if (state.panel === 'tasks') {
    const tasks = state.events.filter(e => e.type === 'task').sort((a, b) => a.start - b.start);
    const open = tasks.filter(t => !t.done), done = tasks.filter(t => t.done);
    const today = sod(new Date());
    const row = t => `<div class="tk ${t.done ? 'done' : ''}" data-tid="${t.id}"><button class="tk-cb" data-tdone title="${t.done ? 'Đánh dấu là chưa hoàn thành' : 'Đánh dấu là đã hoàn thành'}"><span class="mi">${t.done ? 'check_circle' : 'radio_button_unchecked'}</span></button>
      <div class="tk-body" data-tgo><div class="tk-title">${titleOf(t)}</div><div class="tk-date ${!t.done && t.end < today ? 'late' : ''}">${sameDay(t.start, today) ? 'Hôm nay' : fmtDate(t.start)}${t.allDay ? '' : ', ' + fmtTime(t.start)}${t.recur ? ' · <span class="mi" style="font-size:14px;vertical-align:-2px">repeat</span>' : ''}</div></div>
      <button class="icon-btn sm" data-tdel title="Xóa"><span class="mi">delete</span></button></div>`;
    body = `<form class="tk-add" id="taskForm"><span class="mi">add_task</span><input id="taskTitle" placeholder="Thêm việc cần làm" autocomplete="off"><input type="date" id="taskDate" value="${toDateInput(new Date())}"></form>
      <div class="tk-list">${open.length ? open.map(row).join('') : '<div class="sp-empty"><span class="mi">task_alt</span><div>Đã hoàn thành tất cả việc cần làm</div></div>'}</div>
      ${done.length ? `<details class="tk-done"><summary>Đã hoàn thành (${done.length})</summary>${done.map(row).join('')}</details>` : ''}`;
  }
  if (state.panel === 'contacts') {
    const cs = contacts();
    body = cs.length ? cs.map(([em, n]) => `<button class="ct" data-person="${esc(em)}"><span class="av" style="background:${avColor(em)}">${esc(em[0].toUpperCase())}</span><span><b>${esc(em)}</b><small>${n} sự kiện</small></span></button>`).join('')
      : '<div class="sp-empty"><span class="mi">person_off</span><div>Chưa có liên hệ nào. Thêm khách vào sự kiện để xuất hiện ở đây.</div></div>';
  }
  if (state.panel === 'maps') {
    const now = new Date();
    const list = instancesIn(now, addDays(now, 60), { all: true }).filter(i => i.location).sort((a, b) => a.start - b.start).slice(0, 30);
    body = list.length ? list.map(i => `<a class="mp" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(i.location)}" target="_blank" rel="noopener"><span class="mi">location_on</span><span><b>${esc(i.location)}</b><small>${titleOf(i)} · ${whenText(i)}</small></span></a>`).join('')
      : '<div class="sp-empty"><span class="mi">map</span><div>Không có sự kiện sắp tới nào có vị trí</div></div>';
  }
  const tabs = state.panel === 'tasks' && typeof gtPanelHtml === 'function' ? `<div class="sp-tabs">${[['local', 'Lịch này'], ['google', 'Google Tasks']].map(([k, n]) => `<button data-ttab="${k}" class="${state.tasksTab === k ? 'on' : ''}">${n}</button>`).join('')}</div>` : '';
  panel.innerHTML = `<div class="sp-head"><span>${titles[state.panel]}</span><button class="icon-btn sm" data-closepanel title="Đóng"><span class="mi">close</span></button></div>${tabs}<div class="sp-body">${body}</div>`;
  if (state.panel === 'tasks' && state.tasksTab === 'google') gtBindPanel(panel);
  const na = $('#notesArea');
  if (na) na.addEventListener('input', () => { state.notes = na.value; save(); });
  const tf = $('#taskForm');
  if (tf) tf.addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#taskTitle').value.trim(); if (!title) return;
    const d = fromInputs($('#taskDate').value || toDateInput(new Date()));
    state.events.push(parseEvent({ id: uid(), title, type: 'task', calId: 'tasks', allDay: true, start: d, end: addDays(d, 1) }));
    save(); refreshEvents(); renderPanel(); $('#taskTitle').focus();
  });
}
panel.addEventListener('click', e => {
  if (e.target.closest('[data-closepanel]')) { state.panel = null; return renderPanel(); }
  const tt = e.target.closest('[data-ttab]');
  if (tt) { state.tasksTab = tt.dataset.ttab; return renderPanel(); }
  const p = e.target.closest('[data-person]');
  if (p) return setPerson(p.dataset.person);
  const row = e.target.closest('[data-tid]'); if (!row) return;
  const t = byId(row.dataset.tid);
  if (e.target.closest('[data-tdone]')) { t.done = !t.done; save(); refreshEvents(); renderPanel(); }
  else if (e.target.closest('[data-tdel]')) { const snap = snapshot(); state.events = state.events.filter(x => x !== t); save(); refreshEvents(); renderPanel(); toast('Đã xóa việc cần làm', () => { restore(snap); renderPanel(); }); }
  else if (e.target.closest('[data-tgo]')) { state.cursor = sod(t.start); if (!isGrid() && state.view !== 'month') state.view = 'week'; render(); }
});
function togglePanel(p) { state.panel = state.panel === p ? null : p; renderPanel(); }
$$('.rail-btn[data-panel]').forEach(b => b.addEventListener('click', () => togglePanel(b.dataset.panel)));
$('#segTasks').onclick = () => togglePanel('tasks');
$('#segCal').onclick = () => { if (state.panel === 'tasks') togglePanel('tasks'); };

/* =====================================================================
   ICS import / export
   ===================================================================== */
function toICS(events) {
  const f = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const fd = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const e8 = s => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lich Clone//VI', 'CALSCALE:GREGORIAN'];
  for (const e of events) {
    L.push('BEGIN:VEVENT', `UID:${e.id}@lich.local`, `DTSTAMP:${f(new Date())}`);
    if (e.allDay) L.push(`DTSTART;VALUE=DATE:${fd(e.start)}`, `DTEND;VALUE=DATE:${fd(e.end)}`);
    else L.push(`DTSTART:${f(e.start)}`, `DTEND:${f(e.end)}`);
    L.push(`SUMMARY:${e8(e.title)}`);
    if (e.desc) L.push(`DESCRIPTION:${e8(e.desc)}`);
    if (e.location) L.push(`LOCATION:${e8(e.location)}`);
    if (e.recur) {
      let rr = `RRULE:FREQ=${e.recur.freq.toUpperCase()};INTERVAL=${e.recur.interval || 1}`;
      if (e.recur.byDay && e.recur.freq === 'weekly') rr += `;BYDAY=${e.recur.byDay.map(d => ICS_DAYS[d]).join(',')}`;
      if (e.recur.until) rr += `;UNTIL=${f(e.recur.until)}`;
      if (e.recur.count) rr += `;COUNT=${e.recur.count}`;
      L.push(rr);
      for (const x of e.exdates || []) L.push(e.allDay ? `EXDATE;VALUE=DATE:${fd(new Date(x))}` : `EXDATE:${f(new Date(x))}`);
    }
    for (const g of e.guests || []) L.push(`ATTENDEE;PARTSTAT=${{ accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE' }[g.rsvp] || 'NEEDS-ACTION'}:mailto:${g.email}`);
    for (const m of e.reminders || []) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${e8(e.title)}`, `TRIGGER:-PT${m}M`, 'END:VALARM');
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.join('\r\n');
}
function parseICS(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = []; let cur = null, inAlarm = false;
  const pd = v => {
    if (/^\d{8}$/.test(v)) return { d: new Date(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8)), allDay: true };
    const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
    if (!m) return null;
    const a = m.slice(1, 7).map(Number);
    return { d: m[7] ? new Date(Date.UTC(a[0], a[1] - 1, a[2], a[3], a[4], a[5])) : new Date(a[0], a[1] - 1, a[2], a[3], a[4], a[5]), allDay: false };
  };
  const un = s => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { guests: [], reminders: [], exdates: [] }; continue; }
    if (line === 'END:VEVENT') {
      if (cur && cur.start) { if (!cur.end) cur.end = cur.allDay ? addDays(cur.start, 1) : addMin(cur.start, 60); out.push(cur); }
      cur = null; continue;
    }
    if (!cur) continue;
    if (line === 'BEGIN:VALARM') { inAlarm = true; continue; }
    if (line === 'END:VALARM') { inAlarm = false; continue; }
    const k = line.indexOf(':'); if (k < 0) continue;
    const [name, ...params] = line.slice(0, k).split(';'); const val = line.slice(k + 1);
    if (inAlarm) {
      if (name === 'TRIGGER') { const m = val.match(/-?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/); if (m) cur.reminders.push((+m[1] || 0) * 10080 + (+m[2] || 0) * 1440 + (+m[3] || 0) * 60 + (+m[4] || 0)); }
      continue;
    }
    if (name === 'SUMMARY') cur.title = un(val);
    else if (name === 'DESCRIPTION') cur.desc = un(val);
    else if (name === 'LOCATION') cur.location = un(val);
    else if (name === 'DTSTART') { const p = pd(val); if (p) { cur.start = p.d; cur.allDay = p.allDay; } }
    else if (name === 'DTEND') { const p = pd(val); if (p) cur.end = p.d; }
    else if (name === 'RRULE') {
      const o = Object.fromEntries(val.split(';').map(kv => kv.split('=')));
      const fm = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }[o.FREQ];
      if (fm) cur.recur = { freq: fm, interval: +o.INTERVAL || 1, byDay: o.BYDAY ? o.BYDAY.split(',').map(x => ICS_DAYS.indexOf(x.slice(-2))).filter(x => x >= 0) : null, until: o.UNTIL ? pd(o.UNTIL)?.d || null : null, count: o.COUNT ? +o.COUNT : null };
    } else if (name === 'EXDATE') val.split(',').forEach(v => { const p = pd(v); if (p) cur.exdates.push(+p.d); });
    else if (name === 'ATTENDEE') {
      const ps = (params.find(p => p.startsWith('PARTSTAT=')) || '=NEEDS-ACTION').split('=')[1];
      cur.guests.push({ email: val.replace(/^mailto:/i, '').toLowerCase(), rsvp: { ACCEPTED: 'accepted', DECLINED: 'declined', TENTATIVE: 'tentative' }[ps] || 'needsAction' });
    }
  }
  return out;
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#icsFile').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  const list = parseICS(await file.text());
  if (!list.length) return toast('Không tìm thấy sự kiện nào trong tệp');
  const snap = snapshot();
  list.forEach(x => state.events.push(parseEvent({ ...x, id: uid(), calId: defaultCalId(), title: x.title || '' })));
  save(); refreshEvents();
  toast(`Đã nhập ${list.length} sự kiện`, () => restore(snap));
});

/* =====================================================================
   Settings & help
   ===================================================================== */
async function openSettings() {
  const s = S();
  const l = await dialog({
    title: 'Cài đặt', ok: 'Lưu', wide: true,
    html: `<div class="set">
      <label>Ngày bắt đầu của tuần<select id="sWS">${[[0, 'Chủ Nhật'], [1, 'Thứ Hai'], [6, 'Thứ Bảy']].map(([v, n]) => `<option value="${v}" ${s.weekStart === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>Định dạng thời gian<select id="sH12"><option value="0" ${!s.h12 ? 'selected' : ''}>13:00</option><option value="1" ${s.h12 ? 'selected' : ''}>1:00 CH</option></select></label>
      <label>Thời lượng mặc định<select id="sDur">${[15, 30, 45, 60, 90, 120].map(v => `<option value="${v}" ${s.defaultDur === v ? 'selected' : ''}>${v} phút</option>`).join('')}</select></label>
      <label>Thông báo mặc định<select id="sRem"><option value="-1" ${s.defaultReminder < 0 ? 'selected' : ''}>Không có</option>${REMINDER_OPTS.map(v => `<option value="${v}" ${s.defaultReminder === v ? 'selected' : ''}>${reminderText(v)}</option>`).join('')}</select></label>
      <label class="ck"><input type="checkbox" id="sWE" ${s.showWeekends ? 'checked' : ''}> Hiển thị ngày cuối tuần</label>
      <label class="ck"><input type="checkbox" id="sWN" ${s.weekNumbers ? 'checked' : ''}> Hiển thị số tuần</label>
      <label class="ck"><input type="checkbox" id="sDim" ${s.dimPast ? 'checked' : ''}> Giảm độ sáng của các sự kiện đã qua</label>
      <div class="set-sec">Thông báo trên máy tính</div>
      <div class="set-row"><span id="notifState">${!('Notification' in window) ? 'Trình duyệt không hỗ trợ' : Notification.permission === 'granted' ? 'Đã bật' : Notification.permission === 'denied' ? 'Đã bị chặn trong trình duyệt' : 'Chưa bật'}</span><button type="button" class="btn-tonal" id="notifBtn">Bật thông báo</button></div>
      <div class="set-sec">Nhập và xuất</div>
      <div class="set-row"><button type="button" class="btn-tonal" id="impBtn"><span class="mi">upload</span> Nhập tệp .ics</button><button type="button" class="btn-tonal" id="expBtn"><span class="mi">download</span> Xuất tất cả (.ics)</button></div>
      ${useServer ? '<div class="set-sec">Tích hợp</div><div id="integrations"></div>' : ''}
      <div class="set-sec">Dữ liệu</div>
      <div class="set-row"><button type="button" class="btn-tonal danger" id="resetBtn">Khôi phục dữ liệu mẫu</button></div>
    </div>`,
    onOpen: l => {
      $('#notifBtn', l).onclick = async () => { if ('Notification' in window) { const p = await Notification.requestPermission(); $('#notifState', l).textContent = p === 'granted' ? 'Đã bật' : 'Chưa bật'; } };
      $('#impBtn', l).onclick = () => $('#icsFile').click();
      if ($('#integrations', l) && typeof ntSettingsRow === 'function') ntSettingsRow($('#integrations', l));
      $('#expBtn', l).onclick = () => download('lich.ics', toICS(state.events));
      $('#resetBtn', l).onclick = async () => {
        l.remove();
        const ok = await dialog({ title: 'Khôi phục dữ liệu mẫu?', html: '<p>Tất cả sự kiện, lịch và cài đặt hiện tại sẽ bị xóa.</p>', ok: 'Khôi phục', danger: true });
        if (!ok) return;
        localStorage.removeItem(KEY); localStorage.removeItem(OLD_KEY);
        loadSeed(); save(); render();
        toast('Đã khôi phục dữ liệu mẫu');
      };
    }
  });
  if (!l) return;
  Object.assign(state.settings, {
    weekStart: +$('#sWS', l).value, h12: $('#sH12', l).value === '1', defaultDur: +$('#sDur', l).value,
    defaultReminder: +$('#sRem', l).value, showWeekends: $('#sWE', l).checked, weekNumbers: $('#sWN', l).checked, dimPast: $('#sDim', l).checked
  });
  save(); state.miniMonth = null; render(); toast('Đã lưu cài đặt');
}
function openHelp() {
  const rows = [['T', 'Chuyển đến hôm nay'], ['J / N', 'Khoảng thời gian tiếp theo'], ['K / P', 'Khoảng thời gian trước'],
    ['D hoặc 1', 'Chế độ xem ngày'], ['W hoặc 0', 'Chế độ xem tuần'], ['M hoặc 2', 'Chế độ xem tháng'], ['Y', 'Chế độ xem năm'],
    ['A', 'Lịch biểu'], ['X', '4 ngày'], ['C', 'Tạo sự kiện'], ['E', 'Chỉnh sửa sự kiện đang mở'], ['Delete / Backspace', 'Xóa sự kiện đang mở'],
    ['/', 'Tìm kiếm'], ['S', 'Cài đặt'], ['?', 'Phím tắt'], ['Esc', 'Đóng']];
  dialog({ title: 'Phím tắt', ok: 'Đóng', cancel: null, html: `<table class="keys">${rows.map(([k, d]) => `<tr><td><kbd>${k}</kbd></td><td>${d}</td></tr>`).join('')}</table>` });
}

/* =====================================================================
   Navigation & header controls
   ===================================================================== */
function step(dir) {
  const c = state.cursor;
  if (state.view === 'search' || state.view === 'moments') return;
  if (state.view === 'blog') return blogStep(dir);
  if (state.view === 'month') state.cursor = new Date(c.getFullYear(), c.getMonth() + dir, 1);
  else if (state.view === 'year') state.cursor = new Date(c.getFullYear() + dir, 0, 1);
  else state.cursor = addDays(c, dir * ({ day: 1, '4day': 4, week: 7, schedule: 7 }[state.view]));
  state.miniMonth = null; closePop(); render();
}
function setView(v) {
  state.view = v; state.miniMonth = null; $('#viewMenu').hidden = true; closePop();
  if (v === 'schedule') state.schedDays = 30;
  render();
}
$('#prevBtn').onclick = () => step(-1);
$('#nextBtn').onclick = () => step(1);
$('#todayBtn').onclick = () => { state.cursor = sod(new Date()); state.miniMonth = null; state.scrollTop = null; if (isAux()) state.view = state.prevView; render(); };
$('#menuBtn').onclick = () => {
  if (window.innerWidth <= 900) return $('#app').classList.toggle('sb-open'); // phones: sidebar slides over the calendar
  state.collapsed = !state.collapsed; $('#app').classList.toggle('collapsed', state.collapsed); render();
};
$('#viewBtn').onclick = () => { $('#viewMenu').hidden = !$('#viewMenu').hidden; };
$('#viewMenu').onclick = e => {
  const t = e.target.closest('[data-toggle]');
  if (t) { S()[t.dataset.toggle] = !S()[t.dataset.toggle]; save(); $('#viewMenu').hidden = true; return render(); }
  const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view);
};
$('#createBtn').onclick = e => openCtx(`<button data-a="event"><span>Sự kiện</span></button><button data-a="task"><span>Việc cần làm</span></button><button data-a="appointment"><span>Lịch hẹn</span></button>`, e.currentTarget, newOfType);
$('#bookingBtn').onclick = () => newOfType('appointment');
$('#settingsBtn').onclick = openSettings;
$('#railSettings').onclick = openSettings;
$('#helpBtn').onclick = e => openCtx(`<button data-a="keys"><span>Phím tắt</span></button><button data-a="settings"><span>Cài đặt</span></button>`, e.currentTarget, a => a === 'keys' ? openHelp() : openSettings());
$('#helpBtn').setAttribute('data-ctx-trigger', '');
$('#avatarBtn').onclick = e => openCtx(`<div class="acct"><span class="av big" style="background:#8e24aa">H</span><b>Người dùng</b><small>Dữ liệu được lưu trên trình duyệt này</small></div><button data-a="settings"><span>Cài đặt</span></button><button data-a="export"><span>Xuất lịch (.ics)</span></button>`, e.currentTarget, a => a === 'settings' ? openSettings() : download('lich.ics', toICS(state.events)));
$('#appsBtn').onclick = e => openCtx(`<div class="apps">${[['notes', 'sticky_note_2', 'Ghi chú', '#f6bf26'], ['tasks', 'check_circle', 'Việc cần làm', '#1a73e8'], ['contacts', 'person', 'Danh bạ', '#1a73e8'], ['maps', 'location_on', 'Bản đồ', '#34a853'], ...(useServer ? [['blog', 'newspaper', 'Blog công nghệ', '#e8710a'], ['moments', 'photo_camera', 'Khoảnh khắc', '#f538a0']] : [])].map(([k, i, n, c]) => `<button data-a="${k}"><span class="mi" style="color:${c}">${i}</span><small>${n}</small></button>`).join('')}</div>`, e.currentTarget, a => a === 'blog' ? openBlog() : a === 'moments' ? openMoments() : togglePanel(a));

/* search */
$('#searchBtn').onclick = () => {
  const s = $('#search');
  if (s.classList.contains('open') && state.search.trim()) return runSearch();
  s.classList.add('open'); $('#searchInput').focus();
};
function runSearch() {
  if (!state.search.trim()) return;
  if (!isAux()) state.prevView = state.view;
  state.view = 'search'; closePop(); render();
}
$('#searchInput').oninput = e => { state.search = e.target.value; if (state.view === 'search' && !state.search.trim()) state.view = state.prevView; refreshEvents(); };
$('#searchInput').onkeydown = e => { if (e.key === 'Enter') runSearch(); };
$('#searchClose').onclick = () => {
  state.search = ''; $('#searchInput').value = ''; $('#search').classList.remove('open');
  if (state.view === 'search') { state.view = state.prevView; render(); } else refreshEvents();
};

/* keyboard */
document.addEventListener('keydown', e => {
  if ($('.dlg-layer')) return;
  if (e.key === 'Escape') {
    if (!ctx.hidden) return ctx.hidden = true;
    if (!modal.hidden) return closeEditor();
    if (!pop.hidden) return closePop();
    if ($('#search').classList.contains('open')) return $('#searchClose').click();
    if (state.panel) { state.panel = null; return renderPanel(); }
  }
  if (e.target.matches('input,textarea,select') || e.ctrlKey || e.metaKey || e.altKey || !modal.hidden) return;
  const k = e.key.toLowerCase();
  if ((k === 'delete' || k === 'backspace') && !pop.hidden && pop.dataset.key) {
    const i = state.rendered.get(pop.dataset.key); closePop(); if (i && !i.readonly) deleteInst(i); e.preventDefault(); return;
  }
  if (k === 'e' && !pop.hidden && pop.dataset.key) {
    const i = state.rendered.get(pop.dataset.key); closePop(); if (i && !i.readonly) openEditor(i, false); e.preventDefault(); return;
  }
  const map = {
    t: () => $('#todayBtn').click(), j: () => step(1), n: () => step(1), k: () => step(-1), p: () => step(-1),
    d: () => setView('day'), 1: () => setView('day'), w: () => setView('week'), 0: () => setView('week'),
    m: () => setView('month'), 2: () => setView('month'), y: () => setView('year'), a: () => setView('schedule'),
    x: () => setView('4day'), c: () => newOfType('event'), '/': () => $('#searchBtn').click(), s: openSettings, '?': openHelp
  };
  if (map[k]) { map[k](); e.preventDefault(); }
});
window.addEventListener('resize', () => { closePop(); if (isGrid()) renderTimeGridView(); });

/* =====================================================================
   Boot
   ===================================================================== */
$('#sbScrim').onclick = () => $('#app').classList.remove('sb-open');
$('#mini').addEventListener('click', e => { if (window.innerWidth <= 900 && e.target.closest('.mini-grid button')) $('#app').classList.remove('sb-open'); });
/* Boot lives in account.js (sign-in first, then load and render). */
