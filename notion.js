'use strict';
/* =====================================================================
   Notion integration: show pages of a Notion database (with a Date column) on the calendar,
   and copy calendar events into it. The integration secret stays on the server (/api/notion/*).
   ===================================================================== */
const NT_COLOR = '#37352f';
const nt = { cfg: null, items: [], from: null, to: null, loading: false, error: '' };
const ntConnected = () => !!nt.cfg?.connected;
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function ntEnsureCal() {
  let c = state.cals.find(x => x.id === 'notion');
  if (ntConnected()) {
    if (!c) { c = { id: 'notion', name: nt.cfg.dbTitle, color: NT_COLOR, visible: true, group: 'other', fixed: true }; state.cals.push(c); save(); }
    else if (c.name !== nt.cfg.dbTitle) { c.name = nt.cfg.dbTitle; save(); }
  } else if (c) { state.cals = state.cals.filter(x => x !== c); save(); }
  renderCals();
}
async function ntInit() {
  nt.items = []; nt.from = nt.to = null;
  try { nt.cfg = await api('GET', '/api/notion'); } catch (e) { nt.cfg = null; }
  ntEnsureCal();
  if (ntConnected()) refreshEvents();
}
async function ntFetch(rs, re) {
  if (nt.loading) return;
  nt.loading = true;
  // Fetch a wide window so normal navigation stays inside it.
  const from = addDays(rs, -62), to = addDays(re, 62);
  try {
    const { items } = await api('GET', `/api/notion/events?from=${ymd(from)}&to=${ymd(to)}`);
    nt.items = items; nt.from = from; nt.to = to; nt.error = '';
  } catch (e) {
    nt.error = e.message; nt.from = from; nt.to = to; // don't retry in a loop; "Đồng bộ lại" retries
    toast('Notion: ' + e.message);
  }
  nt.loading = false;
  refreshEvents();
}
function ntParse(it) {
  const allDay = !it.start.includes('T');
  let s, e;
  if (allDay) {
    const [y, m, d] = it.start.split('-').map(Number); s = new Date(y, m - 1, d);
    if (it.end) { const [y2, m2, d2] = it.end.slice(0, 10).split('-').map(Number); e = addDays(new Date(y2, m2 - 1, d2), 1); } else e = addDays(s, 1);
  } else { s = new Date(it.start); e = it.end ? new Date(it.end) : addMin(s, 60); }
  return { s, e, allDay };
}
function ntInstances(rs, re) {
  const cal = state.cals.find(c => c.id === 'notion');
  if (!ntConnected() || !cal || !cal.visible) return [];
  if (!nt.from || rs < nt.from || re > nt.to) setTimeout(() => ntFetch(rs, re));
  return nt.items.map(it => {
    const { s, e, allDay } = ntParse(it);
    return { id: 'nt-' + it.id, key: 'nt-' + it.id, masterId: null, title: it.title, start: s, end: e, allDay, calId: 'notion', readonly: true,
      type: 'event', notion: { url: it.url }, guests: [], reminders: [], desc: '', location: '' };
  }).filter(i => i.start < re && i.end > rs);
}
function ntResync() { nt.from = nt.to = null; nt.items = []; refreshEvents(); }

/* ---------- connect / settings ---------- */
async function ntOpenConnect() {
  const c = nt.cfg || {};
  const l = await dialog({
    title: ntConnected() ? 'Cài đặt Notion' : 'Kết nối Notion', ok: ntConnected() ? 'Lưu' : 'Kết nối', wide: true, html: `
      <ol class="nt-steps">
        <li>Vào <a href="https://www.notion.so/profile/integrations" target="_blank" rel="noopener">notion.so/profile/integrations</a> → <b>New integration</b> (loại Internal) → sao chép <b>Internal Integration Secret</b>.</li>
        <li>Mở database chứa công việc/sự kiện trong Notion → <b>⋯</b> → <b>Connections</b> → thêm tích hợp vừa tạo. Database cần có một cột kiểu <b>Date</b>.</li>
        <li>Sao chép đường link của database (<b>⋯</b> → <b>Copy link</b>) và dán vào dưới đây.</li>
      </ol>
      <label class="fld"><span>Internal Integration Secret</span><input id="ntToken" type="password" autocomplete="off" placeholder="${ntConnected() ? 'Đã lưu – để trống nếu không đổi' : 'ntn_…'}"></label>
      <label class="fld"><span>Link hoặc ID của database</span><input id="ntDb" value="${esc(c.databaseId || '')}" placeholder="https://www.notion.so/…"></label>
      ${c.dateProps?.length > 1 ? `<label class="fld"><span>Cột ngày dùng để hiện lên lịch</span><select id="ntProp">${c.dateProps.map(p => `<option ${p === c.dateProp ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>` : ''}
      <div class="auth-hint">Mã tích hợp chỉ được lưu trên máy chủ của bạn, không gửi lại trình duyệt.</div>`
  });
  if (!l) return;
  try {
    nt.cfg = await api('PUT', '/api/notion', { token: $('#ntToken', l).value, database: $('#ntDb', l).value, dateProp: $('#ntProp', l)?.value });
    ntEnsureCal(); ntResync();
    toast(`Đã kết nối Notion: ${nt.cfg.dbTitle}`);
  } catch (e) { toast(e.message); }
}
async function ntDisconnect() {
  const ok = await dialog({ title: 'Ngắt kết nối Notion?', html: '<p>Các trang Notion sẽ không còn hiện trên lịch. Dữ liệu trong Notion không bị ảnh hưởng.</p>', ok: 'Ngắt kết nối', danger: true });
  if (!ok) return;
  try { await api('DELETE', '/api/notion'); } catch (e) { return toast(e.message); }
  nt.cfg = { connected: false }; nt.items = []; ntEnsureCal(); refreshEvents();
  toast('Đã ngắt kết nối Notion');
}
function ntMenu(anchor) {
  if (!ntConnected()) return ntOpenConnect();
  openCtx(`<button data-a="sync"><span>Đồng bộ lại</span></button><button data-a="open"><span>Mở database trong Notion</span></button>
    <button data-a="edit"><span>Cài đặt Notion…</span></button><button data-a="off"><span>Ngắt kết nối</span></button>`, anchor, a => {
    if (a === 'sync') ntResync();
    if (a === 'open') window.open(nt.cfg.dbUrl, '_blank', 'noopener');
    if (a === 'edit') ntOpenConnect();
    if (a === 'off') ntDisconnect();
  });
}
async function ntExport(m, i) {
  const allDay = i.allDay || m.allDay;
  const iso = d => { const o = -d.getTimezoneOffset(), sg = o >= 0 ? '+' : '-'; return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sg}${pad(Math.floor(Math.abs(o) / 60))}:${pad(Math.abs(o) % 60)}`; };
  const start = allDay ? ymd(i.start) : iso(i.start);
  const lastDay = addDays(i.end, -1);
  const end = allDay ? (sameDay(i.start, lastDay) ? null : ymd(lastDay)) : iso(i.end);
  try {
    const r = await api('POST', '/api/notion/pages', { title: m.title || '(Không có tiêu đề)', start, end, desc: m.desc });
    ntResync();
    toast(`Đã thêm “${m.title || 'sự kiện'}” vào ${nt.cfg.dbTitle}`);
    return r;
  } catch (e) { toast(e.message); }
}
function ntSettingsRow(box) {
  const gtOn = !!state.config.googleClientId;
  box.innerHTML = `
    <div class="int-row"><span class="int-ic" style="background:#fff;border:1px solid #e0e3e7;color:${NT_COLOR}">N</span>
      <span class="int-txt"><b>Notion</b><small>${ntConnected() ? `Đã kết nối: ${esc(nt.cfg.dbTitle)} (cột ${esc(nt.cfg.dateProp)})` : 'Hiện các trang trong database Notion lên lịch'}</small></span>
      <button type="button" class="btn-tonal" id="ntSetBtn">${ntConnected() ? 'Quản lý' : 'Kết nối'}</button></div>
    <div class="int-row"><span class="int-ic" style="background:#1a73e8"><span class="mi">task_alt</span></span>
      <span class="int-txt"><b>Google Tasks</b><small>${!gtOn ? 'Chưa bật trên máy chủ (cần GOOGLE_CLIENT_ID)' : gtConnected() ? 'Đã kết nối' : 'Quản lý trong panel Việc cần làm'}</small></span>
      ${gtOn ? '<button type="button" class="btn-tonal" id="gtSetBtn">Mở</button>' : ''}</div>`;
  $('#ntSetBtn', box).onclick = e => { box.closest('.dlg-layer').remove(); ntConnected() ? ntMenu(document.querySelector('#settingsBtn')) : ntOpenConnect(); };
  const g = $('#gtSetBtn', box);
  if (g) g.onclick = () => { box.closest('.dlg-layer').remove(); state.panel = 'tasks'; state.tasksTab = 'google'; renderPanel(); };
}
