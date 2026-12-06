'use strict';
/* =====================================================================
   Accounts: sign-in screen, profile, password, user management (admin).
   Loaded after app.js; uses its helpers ($, esc, dialog, toast, api, state…).
   ===================================================================== */
const authEl = $('#auth');
const initial = u => esc(((u && (u.name || u.username)) || '?').trim()[0].toUpperCase());

function showAuth(mode, msg = '') {
  const cfg = state.config;
  const first = !cfg.hasUsers;
  if (mode === 'register' && !cfg.allowSignup) mode = 'login';
  if (first) mode = 'register';
  const reg = mode === 'register';
  document.body.classList.add('signed-out');
  authEl.hidden = false;
  authEl.innerHTML = `
    <form class="auth-card" id="authForm" novalidate>
      <div class="brand"><div class="logo"><span>${new Date().getDate()}</span></div><span class="brand-name">Lịch</span></div>
      <h1>${first ? 'Tạo tài khoản quản trị' : reg ? 'Tạo tài khoản' : 'Đăng nhập'}</h1>
      <p class="auth-sub">${first ? 'Đây là lần chạy đầu tiên. Tài khoản này sẽ là quản trị viên và có thể tạo tài khoản cho người khác.' : reg ? 'Tạo tài khoản để dùng Lịch' : 'Tiếp tục tới Lịch'}</p>
      ${reg ? '<label class="fld"><span>Tên hiển thị</span><input name="name" autocomplete="name" maxlength="80"></label>' : ''}
      <label class="fld"><span>Tên đăng nhập</span><input name="username" autocomplete="username" required maxlength="32" autocapitalize="off" spellcheck="false"></label>
      <label class="fld"><span>Mật khẩu</span><input name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" required></label>
      ${reg ? '<label class="fld"><span>Nhập lại mật khẩu</span><input name="password2" type="password" autocomplete="new-password" required></label><div class="auth-hint">Ít nhất 8 ký tự</div>' : ''}
      <div class="auth-err" role="alert">${esc(msg)}</div>
      <div class="auth-actions">
        ${!first && cfg.allowSignup ? `<button type="button" class="btn-text" data-mode="${reg ? 'login' : 'register'}">${reg ? 'Đã có tài khoản? Đăng nhập' : 'Tạo tài khoản'}</button>` : '<span></span>'}
        <button class="btn-primary" type="submit">${reg ? 'Tạo tài khoản' : 'Đăng nhập'}</button>
      </div>
    </form>`;
  const f = $('#authForm');
  setTimeout(() => $('input', f).focus());
  f.onclick = e => { const b = e.target.closest('[data-mode]'); if (b) showAuth(b.dataset.mode); };
  f.onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const err = $('.auth-err', f), btn = $('button[type=submit]', f);
    if (reg && v.password !== v.password2) { err.textContent = 'Hai mật khẩu không khớp'; return; }
    btn.disabled = true; err.textContent = '';
    try {
      await api('POST', reg ? '/api/auth/register' : '/api/auth/login', { username: v.username, password: v.password, name: v.name });
      await startSession();
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
  };
}
function hideAuth() { authEl.hidden = true; authEl.innerHTML = ''; document.body.classList.remove('signed-out'); }

async function refreshStatus() {
  state.config = await api('GET', '/api/auth/status');
  state.user = state.config.user;
  return state.config;
}
async function startSession() {
  await refreshStatus();
  if (!state.user) return showAuth('login');
  await load();
  hideAuth();
  $('#blogBtn').hidden = $('#momentsBtn').hidden = false;
  $('#sbApps').hidden = false;
  renderAvatar();
  render();
  checkReminders();
  if (typeof gtInit === 'function') gtInit();
  if (typeof ntInit === 'function') ntInit();
}
function sessionExpired() {
  if (!state.user) return;
  state.user = null;
  closePop();
  refreshStatus().catch(() => {}).finally(() => showAuth('login', 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.'));
}
async function logout() {
  if (saveTimer) await flushSave();
  try { await api('POST', '/api/auth/logout'); } catch (e) { /* ignore */ }
  if (typeof gtDisconnect === 'function') gtDisconnect(true);
  if (typeof nt !== 'undefined') { nt.cfg = null; nt.items = []; nt.from = nt.to = null; }
  state.user = null; state.events = []; state.cals = []; state.notes = ''; state.panel = null;
  if (isAux()) state.view = state.prevView;
  renderPanel();
  await refreshStatus().catch(() => {});
  showAuth('login');
}

/* ---------- avatar & account menu ---------- */
function renderAvatar() {
  const a = $('#avatarBtn');
  if (!state.user) { a.textContent = 'H'; a.title = 'Tài khoản'; return; }
  a.innerHTML = initial(state.user);
  a.style.background = avColor(state.user.username);
  a.title = `${state.user.name} (${state.user.username})`;
}
$('#avatarBtn').onclick = e => {
  const u = state.user;
  if (!u) return openCtx(`<div class="acct"><span class="av big" style="background:#8e24aa">H</span><b>Người dùng</b><small>Dữ liệu được lưu trên trình duyệt này</small></div><button data-a="settings"><span>Cài đặt</span></button><button data-a="export"><span>Xuất lịch (.ics)</span></button>`,
    e.currentTarget, a => a === 'settings' ? openSettings() : download('lich.ics', toICS(state.events)));
  openCtx(`<div class="acct"><span class="av big" style="background:${avColor(u.username)}">${initial(u)}</span><b>${esc(u.name)}</b><small>@${esc(u.username)} · ${u.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}</small></div>
    <button data-a="account"><span class="mi">manage_accounts</span><span>Quản lý tài khoản</span></button>
    ${u.role === 'admin' ? '<button data-a="users"><span class="mi">group</span><span>Quản lý người dùng</span></button>' : ''}
    <button data-a="settings"><span class="mi">settings</span><span>Cài đặt</span></button>
    <button data-a="export"><span class="mi">download</span><span>Xuất lịch (.ics)</span></button>
    <div class="menu-sep"></div>
    <button data-a="logout"><span class="mi">logout</span><span>Đăng xuất</span></button>`, e.currentTarget, a => {
    if (a === 'account') openAccount();
    if (a === 'users') openUsers();
    if (a === 'settings') openSettings();
    if (a === 'export') download('lich.ics', toICS(state.events));
    if (a === 'logout') logout();
  });
};

/* ---------- own account: name and password ---------- */
async function openAccount() {
  const u = state.user;
  const l = await dialog({
    title: 'Quản lý tài khoản', ok: 'Lưu', html: `
      <label class="fld"><span>Tên đăng nhập</span><input value="${esc(u.username)}" disabled></label>
      <label class="fld"><span>Tên hiển thị</span><input id="acName" value="${esc(u.name)}" maxlength="80"></label>
      <div class="set-sec">Đổi mật khẩu</div>
      <label class="fld"><span>Mật khẩu hiện tại</span><input id="acCur" type="password" autocomplete="current-password"></label>
      <label class="fld"><span>Mật khẩu mới</span><input id="acNew" type="password" autocomplete="new-password"></label>
      <label class="fld"><span>Nhập lại mật khẩu mới</span><input id="acNew2" type="password" autocomplete="new-password"></label>
      <div class="auth-hint">Để trống nếu không muốn đổi mật khẩu. Khi đổi mật khẩu, các thiết bị khác sẽ bị đăng xuất.</div>`
  });
  if (!l) return;
  const name = $('#acName', l).value.trim(), cur = $('#acCur', l).value, nw = $('#acNew', l).value, nw2 = $('#acNew2', l).value;
  try {
    if (name && name !== u.name) { await api('PATCH', '/api/auth/me', { name }); u.name = name; renderAvatar(); }
    if (nw || cur) {
      if (nw !== nw2) throw new Error('Hai mật khẩu mới không khớp');
      await api('POST', '/api/auth/password', { current: cur, next: nw });
      toast('Đã đổi mật khẩu');
    } else toast('Đã lưu tài khoản');
  } catch (e) { toast(e.message); setTimeout(openAccount, 0); }
}

/* ---------- user management (admin) ---------- */
async function openUsers() {
  let users, settings;
  try { [{ users }, settings] = await Promise.all([api('GET', '/api/admin/users'), api('GET', '/api/admin/settings')]); }
  catch (e) { return toast(e.message); }
  const fmt = s => s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : 'Chưa đăng nhập';
  const layer = document.createElement('div');
  layer.className = 'modal dlg-layer';
  layer.innerHTML = `<div class="dlg small wide users-dlg" role="dialog">
    <h2>Quản lý người dùng</h2>
    <label class="ck"><input type="checkbox" id="uSignup" ${settings.allowSignup ? 'checked' : ''}> Cho phép mọi người tự tạo tài khoản ở màn hình đăng nhập</label>
    <div class="users">${users.map(x => `<div class="urow ${x.disabled ? 'off' : ''}" data-uid="${x.id}">
      <span class="av" style="background:${avColor(x.username)}">${initial(x)}</span>
      <span class="uinfo"><b>${esc(x.name)}${x.id === state.user.id ? ' (bạn)' : ''}</b><small>@${esc(x.username)} · ${x.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}${x.disabled ? ' · Đã khóa' : ''}<br>Đăng nhập gần nhất: ${fmt(x.lastLogin)}</small></span>
      <button class="icon-btn sm" data-umore data-ctx-trigger title="Tùy chọn"><span class="mi">more_vert</span></button></div>`).join('')}</div>
    <div class="dlg-actions"><button class="btn-tonal" data-new><span class="mi">person_add</span> Thêm người dùng</button><span style="flex:1"></span><button class="btn-primary" data-close>Xong</button></div></div>`;
  document.body.append(layer);
  const close = () => layer.remove();
  layer.addEventListener('mousedown', e => { if (e.target === layer) close(); });
  layer.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  $('#uSignup', layer).onchange = async e => {
    try { await api('PUT', '/api/admin/settings', { allowSignup: e.target.checked }); toast(e.target.checked ? 'Đã bật tự đăng ký' : 'Đã tắt tự đăng ký'); }
    catch (ex) { toast(ex.message); e.target.checked = !e.target.checked; }
  };
  const again = () => { close(); openUsers(); };
  layer.addEventListener('click', async e => {
    if (e.target.closest('[data-close]')) return close();
    if (e.target.closest('[data-new]')) { close(); return addUser(); }
    const b = e.target.closest('[data-umore]'); if (!b) return;
    const x = users.find(u => u.id === +b.closest('[data-uid]').dataset.uid), self = x.id === state.user.id;
    openCtx(`<button data-a="name"><span>Đổi tên hiển thị</span></button>
      <button data-a="pw"><span>Đặt lại mật khẩu</span></button>
      ${self ? '' : `<button data-a="role"><span>${x.role === 'admin' ? 'Chuyển thành người dùng' : 'Chuyển thành quản trị viên'}</span></button>
      <button data-a="lock"><span>${x.disabled ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}</span></button>
      <div class="menu-sep"></div><button data-a="del" class="danger"><span>Xóa tài khoản…</span></button>`}`, b, async a => {
      try {
        if (a === 'name') {
          const d = await dialog({ title: 'Đổi tên hiển thị', ok: 'Lưu', html: `<input class="dlg-input" id="nn" value="${esc(x.name)}" maxlength="80">` });
          if (!d) return;
          await api('PATCH', `/api/admin/users/${x.id}`, { name: $('#nn', d).value });
          if (self) { state.user.name = $('#nn', d).value.trim() || state.user.name; renderAvatar(); }
        }
        if (a === 'pw') {
          const d = await dialog({ title: `Đặt lại mật khẩu cho @${esc(x.username)}`, ok: 'Đặt lại', html: `<input class="dlg-input" id="np" type="password" autocomplete="new-password" placeholder="Mật khẩu mới (ít nhất 8 ký tự)"><p>Người này sẽ bị đăng xuất khỏi mọi thiết bị.</p>` });
          if (!d) return;
          await api('PATCH', `/api/admin/users/${x.id}`, { password: $('#np', d).value });
          if (self) return sessionExpired();
          toast('Đã đặt lại mật khẩu');
        }
        if (a === 'role') await api('PATCH', `/api/admin/users/${x.id}`, { role: x.role === 'admin' ? 'user' : 'admin' });
        if (a === 'lock') await api('PATCH', `/api/admin/users/${x.id}`, { disabled: !x.disabled });
        if (a === 'del') {
          const d = await dialog({ title: `Xóa tài khoản @${esc(x.username)}?`, html: '<p>Tài khoản cùng toàn bộ lịch và sự kiện của người này sẽ bị xóa vĩnh viễn, không thể khôi phục.</p>', ok: 'Xóa vĩnh viễn', danger: true });
          if (!d) return;
          await api('DELETE', `/api/admin/users/${x.id}`);
          toast('Đã xóa tài khoản');
        }
        again();
      } catch (ex) { toast(ex.message); }
    });
  });
}
async function addUser() {
  const l = await dialog({
    title: 'Thêm người dùng', ok: 'Tạo', html: `
      <label class="fld"><span>Tên hiển thị</span><input id="nuName" maxlength="80"></label>
      <label class="fld"><span>Tên đăng nhập</span><input id="nuUser" maxlength="32" autocapitalize="off" spellcheck="false"></label>
      <label class="fld"><span>Mật khẩu</span><input id="nuPw" type="password" autocomplete="new-password"></label>
      <label class="fld"><span>Vai trò</span><select id="nuRole"><option value="user">Người dùng</option><option value="admin">Quản trị viên</option></select></label>
      <div class="auth-hint">Gửi tên đăng nhập và mật khẩu cho người dùng. Họ có thể đổi mật khẩu trong "Quản lý tài khoản".</div>`
  });
  if (!l) return openUsers();
  try {
    await api('POST', '/api/admin/users', { name: $('#nuName', l).value, username: $('#nuUser', l).value, password: $('#nuPw', l).value, role: $('#nuRole', l).value });
    toast('Đã tạo người dùng');
  } catch (e) { toast(e.message); }
  openUsers();
}

/* =====================================================================
   Boot: with a server, sign in first; without one (file://), browser-only mode.
   ===================================================================== */
(async () => {
  try { await refreshStatus(); useServer = true; }
  catch (e) { useServer = false; }
  if (!useServer) { await load(); render(); checkReminders(); return; }
  if (state.user) startSession().catch(e => showAuth('login', e.message));
  else showAuth('login');
})();
