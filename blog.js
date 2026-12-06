'use strict';
/* =====================================================================
   Blog công nghệ: reads issues (blog/YYYY-MM-DD.json) written by a scheduled Claude task,
   via /api/blog. Shown as its own view inside #main; ‹ › move between issues.
   ===================================================================== */
const blog = { issues: [], current: null, issue: null, filter: 'Tất cả', loading: false, error: '' };

async function openBlog() {
  if (state.view !== 'blog' && state.view !== 'search') state.prevView = state.view;
  state.view = 'blog'; closePop();
  $('#app').classList.remove('sb-open');
  render();
  await blogLoadList();
}
async function blogLoadList() {
  blog.loading = true; blog.error = ''; renderMain();
  try {
    blog.issues = (await api('GET', '/api/blog')).issues;
    if (!blog.issues.some(i => i.id === blog.current)) blog.current = blog.issues[0]?.id || null;
    if (blog.current) await blogLoadIssue(blog.current, true);
  } catch (e) { blog.error = e.message; }
  blog.loading = false;
  if (state.view === 'blog') { renderHeader(); renderMain(); }
}
async function blogLoadIssue(id, quiet) {
  blog.current = id; blog.filter = 'Tất cả';
  try { blog.issue = await api('GET', `/api/blog/${id}`); blog.error = ''; }
  catch (e) { blog.issue = null; blog.error = e.message; }
  if (!quiet && state.view === 'blog') { renderHeader(); renderMain(); $('#main .blog-main')?.scrollTo(0, 0); }
}
function blogStep(dir) {
  const i = blog.issues.findIndex(x => x.id === blog.current);
  const next = blog.issues[i - dir]; // list is newest first: "›" goes to a newer issue
  if (next) blogLoadIssue(next.id);
}
const blogDate = id => { const [y, m, d] = id.split('-').map(Number); const dt = new Date(y, m - 1, d); return `${DOW_FULL[dt.getDay()]}, ${d} tháng ${m}, ${y}`; };
const blogTitle = () => blog.issue ? `Blog công nghệ · ${blogDate(blog.issue.id).replace(/^[^,]+, /, '')}` : 'Blog công nghệ';

function renderBlogView() {
  const main = $('#main');
  if (blog.loading && !blog.issue) { main.innerHTML = '<div class="blog"><div class="sp-empty"><span class="mi spin">progress_activity</span><div>Đang tải…</div></div></div>'; return; }
  if (!blog.issues.length) {
    main.innerHTML = `<div class="blog"><div class="sp-empty blog-empty"><span class="mi">newspaper</span>
      <div><b>Chưa có bài blog nào</b></div>
      <div>${blog.error ? esc(blog.error) : 'Bài được tạo tự động mỗi sáng bởi lịch trình “Blog công nghệ” trong Claude desktop và lưu vào thư mục <code>blog/</code> của ứng dụng.'}</div>
      <button class="btn-tonal" data-blog="reload"><span class="mi">refresh</span> Tải lại</button></div></div>`;
    return bindBlog(main);
  }
  const is = blog.issue;
  const cats = is ? ['Tất cả', ...new Set(is.items.map(i => i.category))] : [];
  const items = is ? is.items.filter(i => blog.filter === 'Tất cả' || i.category === blog.filter) : [];
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
  main.innerHTML = `<div class="blog">
    <aside class="blog-list">
      <div class="blog-list-h">Các số</div>
      ${blog.issues.map(i => `<button class="${i.id === blog.current ? 'on' : ''}" data-issue="${i.id}"><b>${esc(blogDate(i.id))}</b><small>${i.count} tin</small></button>`).join('')}
    </aside>
    <select class="blog-pick" data-blog="pick">${blog.issues.map(i => `<option value="${i.id}" ${i.id === blog.current ? 'selected' : ''}>${esc(blogDate(i.id))} · ${i.count} tin</option>`).join('')}</select>
    <article class="blog-main">
      ${!is ? `<div class="sp-empty"><div>${esc(blog.error || 'Không đọc được số này')}</div></div>` : `
      <header class="blog-head">
        <div class="blog-date">${esc(blogDate(is.id))}</div>
        <h2>${esc(is.title)}</h2>
        ${is.intro ? `<p class="blog-intro">${esc(is.intro)}</p>` : ''}
        ${is.highlights.length ? `<ul class="blog-hl">${is.highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
      </header>
      <div class="blog-cats">${cats.map(c => `<button class="${c === blog.filter ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="blog-items">${items.map(it => `<section class="blog-item">
        <div class="blog-meta"><span class="blog-cat">${esc(it.category)}</span>${it.source ? `<span>${esc(it.source)}</span>` : ''}${it.publishedAt ? `<span>${esc(it.publishedAt)}</span>` : ''}</div>
        <h3>${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a>` : esc(it.title)}</h3>
        <p>${esc(it.summary)}</p>
        <div class="blog-foot">${it.tags.map(t => `<span class="blog-tag">#${esc(t)}</span>`).join('')}${it.url ? `<a class="blog-src" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(host(it.url))} <span class="mi">open_in_new</span></a>` : ''}</div>
      </section>`).join('')}</div>
      <footer class="blog-gen">Tổng hợp tự động bằng Claude${is.generatedAt ? ` lúc ${esc(new Date(is.generatedAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }))}` : ''}. Hãy mở bài gốc để kiểm tra thông tin.</footer>`}
    </article></div>`;
  bindBlog(main);
}
function bindBlog(main) {
  main.onclick = e => {
    const iss = e.target.closest('[data-issue]'); if (iss) return blogLoadIssue(iss.dataset.issue);
    const c = e.target.closest('[data-cat]'); if (c) { blog.filter = c.dataset.cat; return renderBlogView(); }
    if (e.target.closest('[data-blog="reload"]')) return blogLoadList();
  };
  const pick = $('[data-blog="pick"]', main);
  if (pick) pick.onchange = () => blogLoadIssue(pick.value);
}

$('#blogBtn').onclick = openBlog;
