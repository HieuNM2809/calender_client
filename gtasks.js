'use strict';
/* =====================================================================
   Google Tasks integration (Google Identity Services token flow + Tasks REST API).
   Needs GOOGLE_CLIENT_ID on the server. The access token stays in memory only;
   after a reload the user clicks "Kết nối lại" (Google remembers the consent).
   ===================================================================== */
const GT_SCOPE = 'https://www.googleapis.com/auth/tasks';
const GT_API = 'https://tasks.googleapis.com/tasks/v1';
const GT_CAL = { id: 'gtasks', name: 'Google Tasks', color: '#1a73e8', visible: true, group: 'other', fixed: true };
const gt = { token: null, exp: 0, client: null, lists: [], items: [], loading: false, error: '', pending: null };

const gtConfigured = () => !!state.config.googleClientId;
const gtConnected = () => !!gt.token && Date.now() < gt.exp;
const gtPrefs = () => (state.settings.gtasks = state.settings.gtasks || { listId: null, linked: false });

function gtLoadScript() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = res; s.onerror = () => rej(new Error('Không tải được thư viện đăng nhập Google'));
    document.head.append(s);
  });
}
async function gtAuthorize(interactive) {
  await gtLoadScript();
  return new Promise((resolve, reject) => {
    if (!gt.client) {
      gt.client = google.accounts.oauth2.initTokenClient({
        client_id: state.config.googleClientId, scope: GT_SCOPE,
        callback: r => {
          const p = gt.pending; gt.pending = null;
          if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, GT_SCOPE)) return p?.reject(new Error(r.error_description || 'Bạn chưa cấp quyền truy cập Google Tasks'));
          gt.token = r.access_token; gt.exp = Date.now() + (r.expires_in - 60) * 1000;
          p?.resolve();
        },
        error_callback: e => { const p = gt.pending; gt.pending = null; p?.reject(new Error(e.type === 'popup_closed' ? 'Bạn đã đóng cửa sổ đăng nhập Google' : 'Không mở được cửa sổ đăng nhập Google')); }
      });
    }
    gt.pending = { resolve, reject };
    gt.client.requestAccessToken({ prompt: interactive ? (gtPrefs().linked ? '' : 'consent') : '' });
  });
}
async function gtFetch(path, opts = {}) {
  if (!gtConnected()) throw Object.assign(new Error('Cần kết nối lại Google Tasks'), { reauth: true });
  const r = await fetch(GT_API + path, { ...opts, headers: { Authorization: `Bearer ${gt.token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (r.status === 401) { gt.token = null; throw Object.assign(new Error('Phiên Google đã hết hạn, hãy kết nối lại'), { reauth: true }); }
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `Google Tasks trả về lỗi ${r.status}`);
  return j;
}

/* ---------- data ---------- */
// Google stores a task's due date as midnight UTC of that day; show it on that calendar day.
const gtDue = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const gtDueStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T00:00:00.000Z`;
async function gtSync() {
  gt.loading = true; gt.error = ''; gtRefreshUi();
  try {
    gt.lists = (await gtFetch('/users/@me/lists?maxResults=100')).items || [];
    const pr = gtPrefs();
    if (!gt.lists.some(l => l.id === pr.listId)) pr.listId = gt.lists[0]?.id || null;
    gt.items = [];
    if (pr.listId) {
      let token = '';
      do {
        const j = await gtFetch(`/lists/${encodeURIComponent(pr.listId)}/tasks?showCompleted=true&showHidden=true&maxResults=100${token ? '&pageToken=' + encodeURIComponent(token) : ''}`);
        gt.items.push(...(j.items || []).filter(t => !t.deleted && t.title));
        token = j.nextPageToken;
      } while (token);
    }
  } catch (e) { gt.error = e.message; if (e.reauth) gt.token = null; }
  gt.loading = false; gtRefreshUi();
}
async function gtConnect() {
  try {
    await gtAuthorize(true);
    const pr = gtPrefs(); pr.linked = true;
    if (!state.cals.some(c => c.id === 'gtasks')) state.cals.push({ ...GT_CAL });
    save(); renderCals();
    await gtSync();
    toast('Đã kết nối Google Tasks');
  } catch (e) { gt.error = e.message; gtRefreshUi(); }
}
function gtDisconnect(silent) {
  if (gt.token && window.google?.accounts?.oauth2 && !silent) google.accounts.oauth2.revoke(gt.token, () => {});
  gt.token = null; gt.items = []; gt.lists = []; gt.client = null; gt.error = '';
  if (!silent) {
    gtPrefs().linked = false;
    state.cals = state.cals.filter(c => c.id !== 'gtasks');
    save(); renderCals(); refreshEvents(); renderPanel();
    toast('Đã ngắt kết nối Google Tasks');
  }
}
function gtInit() {
  // Keep the calendar entry while linked, so its colour/visibility survive reloads.
  if (gtPrefs().linked && gtConfigured() && !state.cals.some(c => c.id === 'gtasks')) { state.cals.push({ ...GT_CAL }); renderCals(); }
}
async function gtRun(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); }
  catch (e) { toast(e.message); if (e.reauth) gtRefreshUi(); }
}
function gtToggle(id) {
  const t = gt.items.find(x => x.id === id); if (!t) return;
  const done = t.status !== 'completed';
  closePop();
  gtRun(async () => {
    const r = await gtFetch(`/lists/${encodeURIComponent(gtPrefs().listId)}/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: JSON.stringify(done ? { status: 'completed' } : { status: 'needsAction', completed: null })
    });
    Object.assign(t, r); gtRefreshUi();
  }, done ? 'Đã đánh dấu là hoàn thành' : 'Đã đánh dấu là chưa hoàn thành');
}
function gtDelete(id) {
  gtRun(async () => {
    await gtFetch(`/lists/${encodeURIComponent(gtPrefs().listId)}/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
    gt.items = gt.items.filter(x => x.id !== id); gtRefreshUi();
  }, 'Đã xóa khỏi Google Tasks');
}
function gtAdd(title, date) {
  gtRun(async () => {
    const body = { title }; if (date) body.due = gtDueStr(date);
    const r = await gtFetch(`/lists/${encodeURIComponent(gtPrefs().listId)}/tasks`, { method: 'POST', body: JSON.stringify(body) });
    gt.items.unshift(r); gtRefreshUi();
  }, 'Đã thêm vào Google Tasks');
}

/* ---------- calendar integration ---------- */
function gtInstances(rs, re) {
  const cal = state.cals.find(c => c.id === 'gtasks');
  if (!cal || !cal.visible || !gt.items.length) return [];
  return gt.items.filter(t => t.due).map(t => {
    const s = gtDue(t.due);
    return { id: 'gt-' + t.id, key: 'gt-' + t.id, masterId: null, title: t.title, start: s, end: addDays(s, 1), allDay: true,
      calId: 'gtasks', readonly: true, type: 'task', done: t.status === 'completed', gtask: { id: t.id },
      guests: [], reminders: [], desc: t.notes || '', location: '' };
  }).filter(i => i.start < re && i.end > rs);
}

/* ---------- side panel (Việc cần làm → Google Tasks tab) ---------- */
function gtRefreshUi() {
  refreshEvents();
  if (state.panel === 'tasks' && state.tasksTab === 'google') renderPanel();
}
function gtPanelHtml() {
  if (!gtConfigured()) return `<div class="sp-empty"><span class="mi">link_off</span><div>Google Tasks chưa được bật trên máy chủ này.<br><small>Quản trị viên cần đặt biến môi trường <code>GOOGLE_CLIENT_ID</code> (xem tài liệu hướng dẫn).</small></div></div>`;
  if (!gtConnected()) return `<div class="sp-empty gt-connect"><span class="mi" style="color:#1a73e8">add_task</span>
    <div>${gtPrefs().linked ? 'Phiên Google đã hết hạn hoặc trang vừa được tải lại.' : 'Xem và quản lý việc cần làm trong Google Tasks ngay trên lịch.'}</div>
    ${gt.error ? `<div class="gt-err">${esc(gt.error)}</div>` : ''}
    <button class="btn-primary" data-gt="connect">${gtPrefs().linked ? 'Kết nối lại' : 'Kết nối Google Tasks'}</button>
    ${gtPrefs().linked ? '<button class="btn-text" data-gt="unlink">Ngắt kết nối</button>' : ''}</div>`;
  const pr = gtPrefs(), today = sod(new Date());
  const open = gt.items.filter(t => t.status !== 'completed'), done = gt.items.filter(t => t.status === 'completed');
  const row = t => { const d = t.due && gtDue(t.due); return `<div class="tk ${t.status === 'completed' ? 'done' : ''}" data-gtid="${esc(t.id)}">
    <button class="tk-cb" data-gt="done" title="${t.status === 'completed' ? 'Đánh dấu là chưa hoàn thành' : 'Đánh dấu là đã hoàn thành'}"><span class="mi">${t.status === 'completed' ? 'check_circle' : 'radio_button_unchecked'}</span></button>
    <div class="tk-body" data-gt="go"><div class="tk-title">${esc(t.title)}</div>${d ? `<div class="tk-date ${t.status !== 'completed' && d < today ? 'late' : ''}">${sameDay(d, today) ? 'Hôm nay' : fmtDate(d)}</div>` : ''}${t.notes ? `<div class="tk-date">${esc(t.notes)}</div>` : ''}</div>
    <button class="icon-btn sm" data-gt="del" title="Xóa"><span class="mi">delete</span></button></div>`; };
  return `<div class="gt-bar"><select id="gtList" title="Danh sách">${gt.lists.map(l => `<option value="${esc(l.id)}" ${l.id === pr.listId ? 'selected' : ''}>${esc(l.title)}</option>`).join('')}</select>
      <button class="icon-btn sm" data-gt="sync" title="Đồng bộ lại"><span class="mi ${gt.loading ? 'spin' : ''}">sync</span></button>
      <button class="icon-btn sm" data-gt="menu" data-ctx-trigger title="Tùy chọn"><span class="mi">more_vert</span></button></div>
    ${gt.error ? `<div class="gt-err">${esc(gt.error)}</div>` : ''}
    <form class="tk-add" id="gtForm"><span class="mi">add_task</span><input id="gtTitle" placeholder="Thêm vào Google Tasks" autocomplete="off"><input type="date" id="gtDate" value="${toDateInput(new Date())}"></form>
    <div class="tk-list">${gt.loading && !gt.items.length ? '<div class="sp-empty"><div>Đang tải…</div></div>' : open.length ? open.map(row).join('') : '<div class="sp-empty"><span class="mi">task_alt</span><div>Không còn việc nào trong danh sách này</div></div>'}</div>
    ${done.length ? `<details class="tk-done"><summary>Đã hoàn thành (${done.length})</summary>${done.map(row).join('')}</details>` : ''}`;
}
function gtBindPanel(root) {
  const f = $('#gtForm', root);
  if (f) f.onsubmit = e => {
    e.preventDefault();
    const title = $('#gtTitle', root).value.trim(); if (!title) return;
    const dv = $('#gtDate', root).value;
    gtAdd(title, dv ? fromInputs(dv) : null);
  };
  const sel = $('#gtList', root);
  if (sel) sel.onchange = () => { gtPrefs().listId = sel.value; save(); gtSync(); };
  $$('[data-gt]', root).forEach(b => b.onclick = e => {
    const a = b.dataset.gt, id = b.closest('[data-gtid]')?.dataset.gtid;
    if (a === 'connect') gtConnect();
    if (a === 'unlink') gtDisconnect(false);
    if (a === 'sync') gtSync();
    if (a === 'done') gtToggle(id);
    if (a === 'del') gtDelete(id);
    if (a === 'go') { const t = gt.items.find(x => x.id === id); if (t?.due) { state.cursor = gtDue(t.due); if (!isGrid() && state.view !== 'month') state.view = 'week'; render(); } }
    if (a === 'menu') openCtx(`<button data-a="open"><span>Mở Google Tasks</span></button><button data-a="unlink"><span>Ngắt kết nối</span></button>`, b, x => {
      if (x === 'open') window.open('https://tasks.google.com/', '_blank', 'noopener');
      if (x === 'unlink') gtDisconnect(false);
    });
    e.stopPropagation();
  });
}
// Refresh every 5 minutes while connected.
setInterval(() => { if (gtConnected() && !gt.loading) gtSync(); }, 5 * 60e3);
