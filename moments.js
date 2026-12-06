'use strict';
/* =====================================================================
   Khoảnh khắc: a Locket-style page. Take a square photo (camera or file), add a short caption,
   share it with friends (other accounts on this server), react with emoji.
   ===================================================================== */
const MO_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];
const mo = { items: [], friends: [], incoming: [], outgoing: [], filter: 'all', stream: null, facing: 'user', shot: null, sending: false, timer: null, more: true };

async function openMoments() {
  if (!isAux()) state.prevView = state.view;
  state.view = 'moments'; closePop();
  $('#app').classList.remove('sb-open');
  render();
  await Promise.all([moLoadFriends(), moLoadFeed()]);
  clearInterval(mo.timer);
  mo.timer = setInterval(() => { if (state.view === 'moments' && !document.hidden) moLoadFeed(true); else if (state.view !== 'moments') clearInterval(mo.timer); }, 60e3);
}
async function moLoadFeed(quiet) {
  try { const { moments } = await api('GET', '/api/moments'); mo.items = moments; mo.more = moments.length === 60; }
  catch (e) { if (!quiet) toast(e.message); }
  moRenderFeed();
}
async function moLoadMore() {
  const last = mo.items[mo.items.length - 1]; if (!last) return;
  try { const { moments } = await api('GET', `/api/moments?before=${last.createdAt}`); mo.items.push(...moments); mo.more = moments.length === 60; }
  catch (e) { toast(e.message); }
  moRenderFeed();
}
async function moLoadFriends() {
  try { Object.assign(mo, await api('GET', '/api/friends')); } catch (e) { /* ignore */ }
  moRenderBar();
}
const moAgo = ts => {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'vừa xong';
  if (s < 3600) return `${Math.floor(s / 60)} phút`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ`;
  if (s < 172800) return 'hôm qua';
  const d = new Date(ts); return `${d.getDate()}/${d.getMonth() + 1}${d.getFullYear() !== new Date().getFullYear() ? '/' + d.getFullYear() : ''}`;
};
const moPhoto = id => `/api/moments/${encodeURIComponent(id)}/photo`;
const moAvatar = u => `<span class="av" style="background:${avColor(u.username)}">${esc((u.name || u.username)[0].toUpperCase())}</span>`;

/* ---------- layout ---------- */
function renderMomentsView() {
  const main = $('#main');
  if (!$('.mo', main)) {
    main.innerHTML = `<div class="mo">
      <div class="mo-top">
        <div class="mo-cam" id="moCam"></div>
        <div class="mo-side">
          <h2>Khoảnh khắc</h2>
          <p class="mo-sub">Chụp một tấm ảnh và gửi ngay cho bạn bè trên Lịch. Chỉ bạn bè đã kết nối mới thấy ảnh của bạn.</p>
          <div class="mo-bar" id="moBar"></div>
        </div>
      </div>
      <div class="mo-grid" id="moGrid"></div>
    </div>`;
    main.onclick = moClick;
  }
  moRenderCam(); moRenderBar(); moRenderFeed();
}
function moRenderCam() {
  const c = $('#moCam'); if (!c) return;
  if (mo.shot) {
    c.innerHTML = `<img src="${mo.shot}" alt="">
      <input class="mo-cap" id="moCap" maxlength="80" placeholder="Thêm chú thích…" autocomplete="off">
      <div class="mo-cam-act"><button class="mo-round" data-mo="retake" title="Chụp lại"><span class="mi">close</span></button>
      <button class="mo-send" data-mo="send" ${mo.sending ? 'disabled' : ''}><span class="mi">send</span></button>
      <span class="mo-round ghost"></span></div>`;
    setTimeout(() => $('#moCap')?.focus());
    $('#moCap').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); moSend(); } e.stopPropagation(); };
  } else if (mo.stream) {
    c.innerHTML = `<video autoplay playsinline muted class="${mo.facing === 'user' ? 'mirror' : ''}"></video>
      <div class="mo-cam-act"><button class="mo-round" data-mo="close" title="Tắt camera"><span class="mi">videocam_off</span></button>
      <button class="mo-shutter" data-mo="shoot" title="Chụp"></button>
      <button class="mo-round" data-mo="flip" title="Đổi camera"><span class="mi">flip_camera_ios</span></button></div>`;
    $('video', c).srcObject = mo.stream;
  } else {
    c.innerHTML = `<div class="mo-cam-idle"><span class="mi">photo_camera</span>
      <button class="btn-primary" data-mo="open">Mở camera</button>
      <button class="btn-tonal" data-mo="file"><span class="mi">image</span> Chọn ảnh</button>
      <input type="file" accept="image/*" id="moFile" hidden></div>`;
    $('#moFile').onchange = e => { const f = e.target.files[0]; if (f) moFromFile(f); };
  }
}
function moRenderBar() {
  const b = $('#moBar'); if (!b) return;
  const chip = (k, label, extra = '') => `<button class="mo-chip ${mo.filter === k ? 'on' : ''}" data-filter="${k}">${extra}${esc(label)}</button>`;
  b.innerHTML = `${chip('all', 'Tất cả')}${chip('me', 'Của tôi')}${mo.friends.map(f => chip(String(f.id), f.name, moAvatar(f))).join('')}
    <button class="mo-chip add" data-mo="friends"><span class="mi">person_add</span>Bạn bè${mo.incoming.length ? `<span class="mo-badge">${mo.incoming.length}</span>` : ''}</button>`;
}
function moVisible() {
  return mo.items.filter(m => mo.filter === 'all' || (mo.filter === 'me' ? m.mine : String(m.user.id) === mo.filter));
}
function moRenderFeed() {
  const g = $('#moGrid'); if (!g) return;
  const list = moVisible();
  if (!list.length) {
    g.innerHTML = `<div class="sp-empty mo-empty"><span class="mi">photo_library</span><div>${mo.friends.length || mo.items.length ? 'Chưa có khoảnh khắc nào ở đây' : 'Chưa có khoảnh khắc nào. Hãy chụp tấm đầu tiên, rồi bấm <b>Bạn bè</b> để kết nối với mọi người.'}</div></div>`;
    return;
  }
  // group by day, like a photo history
  let html = '', day = '';
  for (const m of list) {
    const d = new Date(m.createdAt), key = d.toDateString();
    if (key !== day) { day = key; html += `<div class="mo-day">${sameDay(d, new Date()) ? 'Hôm nay' : sameDay(d, addDays(new Date(), -1)) ? 'Hôm qua' : fmtDate(d)}</div>`; }
    const counts = MO_REACTIONS.map(e => [e, m.reactions.filter(r => r.emoji === e).length]).filter(x => x[1]);
    html += `<button class="mo-card" data-mid="${esc(m.id)}">
      <img src="${moPhoto(m.id)}" loading="lazy" alt="${esc(m.caption)}">
      ${m.caption ? `<span class="mo-capt">${esc(m.caption)}</span>` : ''}
      <span class="mo-who">${moAvatar(m.user)}<span>${m.mine ? 'Bạn' : esc(m.user.name)} · ${moAgo(m.createdAt)}</span></span>
      ${counts.length ? `<span class="mo-rx">${counts.map(([e, n]) => `${e}${n > 1 ? n : ''}`).join(' ')}</span>` : ''}
    </button>`;
  }
  if (mo.more) html += '<div class="mo-moreb"><button class="btn-tonal" data-mo="more">Xem thêm</button></div>';
  g.innerHTML = html;
}

/* ---------- camera & photo ---------- */
async function moOpenCam() {
  if (!navigator.mediaDevices?.getUserMedia) { toast('Trình duyệt không hỗ trợ camera ở đây (cần https). Hãy dùng “Chọn ảnh”.'); return $('#moFile')?.click(); }
  try {
    moStopCam();
    mo.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: mo.facing, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
  } catch (e) {
    toast(e.name === 'NotAllowedError' ? 'Bạn chưa cho phép dùng camera' : 'Không mở được camera. Hãy dùng “Chọn ảnh”.');
    mo.stream = null;
  }
  moRenderCam();
}
function moStopCam() { if (mo.stream) { mo.stream.getTracks().forEach(t => t.stop()); mo.stream = null; } }
// Center-crop to a square and scale to at most 1080px; JPEG keeps uploads small.
function moSquare(src, w, h, mirror) {
  const side = Math.min(w, h), out = Math.min(1080, side);
  const cv = document.createElement('canvas'); cv.width = cv.height = out;
  const ctx = cv.getContext('2d');
  if (mirror) { ctx.translate(out, 0); ctx.scale(-1, 1); }
  ctx.drawImage(src, (w - side) / 2, (h - side) / 2, side, side, 0, 0, out, out);
  return cv.toDataURL('image/jpeg', 0.85);
}
function moShoot() {
  const v = $('#moCam video'); if (!v || !v.videoWidth) return;
  mo.shot = moSquare(v, v.videoWidth, v.videoHeight, mo.facing === 'user');
  moStopCam(); moRenderCam();
}
function moFromFile(file) {
  if (!file.type.startsWith('image/')) return toast('Hãy chọn một tệp ảnh');
  const img = new Image(), url = URL.createObjectURL(file);
  img.onload = () => { mo.shot = moSquare(img, img.naturalWidth, img.naturalHeight, false); URL.revokeObjectURL(url); moStopCam(); moRenderCam(); };
  img.onerror = () => { URL.revokeObjectURL(url); toast('Không đọc được ảnh này'); };
  img.src = url;
}
async function moSend() {
  if (!mo.shot || mo.sending) return;
  mo.sending = true;
  const caption = $('#moCap')?.value || '';
  $('[data-mo="send"]')?.setAttribute('disabled', '');
  try {
    await api('POST', '/api/moments', { image: mo.shot, caption });
    mo.shot = null; toast(mo.friends.length ? `Đã gửi tới ${mo.friends.length} người bạn` : 'Đã lưu khoảnh khắc. Kết bạn để chia sẻ với mọi người.');
    await moLoadFeed();
  } catch (e) { toast(e.message); }
  mo.sending = false; moRenderCam();
}

/* ---------- viewer ---------- */
function moOpenViewer(id) {
  const list = moVisible();
  let idx = list.findIndex(m => m.id === id); if (idx < 0) return;
  const layer = document.createElement('div');
  layer.className = 'modal dlg-layer mo-viewer';
  const draw = () => {
    const m = list[idx], mine = m.reactions.find(r => r.userId === state.user.id);
    layer.innerHTML = `<div class="mo-v">
      <div class="mo-v-head">${moAvatar(m.user)}<span><b>${m.mine ? 'Bạn' : esc(m.user.name)}</b><small>${moAgo(m.createdAt)} · ${new Date(m.createdAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</small></span>
        ${m.mine ? '<button class="icon-btn" data-v="del" title="Xóa"><span class="mi">delete</span></button>' : ''}
        <button class="icon-btn" data-v="close" title="Đóng"><span class="mi">close</span></button></div>
      <div class="mo-v-img"><img src="${moPhoto(m.id)}" alt="">${m.caption ? `<span class="mo-capt">${esc(m.caption)}</span>` : ''}
        ${idx > 0 ? '<button class="mo-nav l" data-v="prev"><span class="mi">chevron_left</span></button>' : ''}
        ${idx < list.length - 1 ? '<button class="mo-nav r" data-v="next"><span class="mi">chevron_right</span></button>' : ''}</div>
      <div class="mo-v-rx">${MO_REACTIONS.map(e => `<button class="${mine?.emoji === e ? 'on' : ''}" data-rx="${e}">${e}</button>`).join('')}</div>
      ${m.reactions.length ? `<div class="mo-v-who">${m.reactions.map(r => `<span>${r.emoji} ${esc(r.userId === state.user.id ? 'Bạn' : r.name)}</span>`).join('')}</div>` : ''}
    </div>`;
  };
  draw();
  document.body.append(layer);
  const close = () => { layer.remove(); document.removeEventListener('keydown', key, true); moRenderFeed(); };
  const key = e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'ArrowLeft' && idx > 0) { idx--; draw(); }
    if (e.key === 'ArrowRight' && idx < list.length - 1) { idx++; draw(); }
  };
  document.addEventListener('keydown', key, true);
  layer.addEventListener('mousedown', e => { if (e.target === layer) close(); });
  layer.addEventListener('click', async e => {
    const v = e.target.closest('[data-v]')?.dataset.v, rx = e.target.closest('[data-rx]')?.dataset.rx, m = list[idx];
    if (v === 'close') return close();
    if (v === 'prev') { idx--; return draw(); }
    if (v === 'next') { idx++; return draw(); }
    if (v === 'del') {
      const ok = await dialog({ title: 'Xóa khoảnh khắc này?', html: '<p>Ảnh sẽ bị xóa với cả bạn bè của bạn.</p>', ok: 'Xóa', danger: true });
      if (!ok) return;
      try { await api('DELETE', `/api/moments/${m.id}`); } catch (ex) { return toast(ex.message); }
      mo.items = mo.items.filter(x => x.id !== m.id); list.splice(idx, 1);
      toast('Đã xóa khoảnh khắc');
      if (!list.length) return close();
      idx = Math.min(idx, list.length - 1); return draw();
    }
    if (rx) {
      const cur = m.reactions.find(r => r.userId === state.user.id), next = cur?.emoji === rx ? '' : rx;
      try { await api('POST', `/api/moments/${m.id}/react`, { emoji: next }); } catch (ex) { return toast(ex.message); }
      m.reactions = m.reactions.filter(r => r.userId !== state.user.id);
      if (next) m.reactions.push({ emoji: next, userId: state.user.id, name: state.user.name });
      draw();
    }
  });
}

/* ---------- friends ---------- */
async function moFriendsDialog() {
  await moLoadFriends();
  const row = (u, btns) => `<div class="urow">${moAvatar(u)}<span class="uinfo"><b>${esc(u.name)}</b><small>@${esc(u.username)}</small></span>${btns}</div>`;
  const layer = document.createElement('div');
  layer.className = 'modal dlg-layer';
  const draw = () => {
    layer.innerHTML = `<div class="dlg small wide" role="dialog"><h2>Bạn bè</h2>
      <form class="mo-addf" id="moAddF"><input class="dlg-input" id="moFUser" placeholder="Nhập tên đăng nhập của bạn bè" autocomplete="off" autocapitalize="off"><button class="btn-primary" type="submit">Kết bạn</button></form>
      ${mo.incoming.length ? `<div class="set-sec">Lời mời kết bạn</div><div class="users">${mo.incoming.map(u => row(u, `<button class="btn-tonal" data-fa="${u.id}">Chấp nhận</button><button class="btn-text" data-fd="${u.id}">Từ chối</button>`)).join('')}</div>` : ''}
      ${mo.outgoing.length ? `<div class="set-sec">Đã gửi lời mời</div><div class="users">${mo.outgoing.map(u => row(u, `<button class="btn-text" data-fd="${u.id}">Hủy</button>`)).join('')}</div>` : ''}
      <div class="set-sec">Bạn bè (${mo.friends.length})</div>
      ${mo.friends.length ? `<div class="users">${mo.friends.map(u => row(u, `<button class="icon-btn sm" data-fd="${u.id}" data-confirm title="Hủy kết bạn"><span class="mi">person_remove</span></button>`)).join('')}</div>` : '<p class="mo-sub">Chưa có bạn bè. Bạn bè phải có tài khoản trên Lịch này.</p>'}
      <div class="dlg-actions"><button class="btn-primary" data-close>Xong</button></div></div>`;
    $('#moAddF', layer).onsubmit = async e => {
      e.preventDefault();
      const u = $('#moFUser', layer).value.trim(); if (!u) return;
      try { const r = await api('POST', '/api/friends', { username: u }); toast(r.status === 'accepted' ? 'Đã trở thành bạn bè' : 'Đã gửi lời mời kết bạn'); }
      catch (ex) { return toast(ex.message); }
      await moLoadFriends(); draw(); moLoadFeed(true);
    };
    setTimeout(() => $('#moFUser', layer)?.focus());
  };
  draw();
  document.body.append(layer);
  const close = () => layer.remove();
  layer.addEventListener('mousedown', e => { if (e.target === layer) close(); });
  layer.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } e.stopPropagation(); });
  layer.addEventListener('click', async e => {
    if (e.target.closest('[data-close]')) return close();
    const a = e.target.closest('[data-fa]'), d = e.target.closest('[data-fd]');
    try {
      if (a) { await api('POST', `/api/friends/${a.dataset.fa}/accept`); toast('Đã trở thành bạn bè'); }
      else if (d) {
        if (d.hasAttribute('data-confirm') && !(await dialog({ title: 'Hủy kết bạn?', html: '<p>Hai bạn sẽ không còn thấy khoảnh khắc của nhau.</p>', ok: 'Hủy kết bạn', danger: true }))) return;
        await api('DELETE', `/api/friends/${d.dataset.fd}`);
      } else return;
    } catch (ex) { return toast(ex.message); }
    await moLoadFriends(); draw(); moLoadFeed(true);
  });
}

function moClick(e) {
  const a = e.target.closest('[data-mo]')?.dataset.mo;
  if (a === 'open') return moOpenCam();
  if (a === 'file') return $('#moFile').click();
  if (a === 'close') { moStopCam(); return moRenderCam(); }
  if (a === 'flip') { mo.facing = mo.facing === 'user' ? 'environment' : 'user'; return moOpenCam(); }
  if (a === 'shoot') return moShoot();
  if (a === 'retake') { mo.shot = null; return moRenderCam(); }
  if (a === 'send') return moSend();
  if (a === 'friends') return moFriendsDialog();
  if (a === 'more') return moLoadMore();
  const f = e.target.closest('[data-filter]'); if (f) { mo.filter = f.dataset.filter; moRenderBar(); return moRenderFeed(); }
  const c = e.target.closest('[data-mid]'); if (c) return moOpenViewer(c.dataset.mid);
}

$('#momentsBtn').onclick = openMoments;
$('#sbApps').onclick = e => { const b = e.target.closest('[data-open]'); if (b) (b.dataset.open === 'blog' ? openBlog : openMoments)(); };
