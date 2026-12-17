// Messages, questions, requests and table pages

function toast(msg, kind = 'danger') {
  const el = document.createElement('div');
  el.className = `toast align-items-center text-bg-${kind} border-0`;
  el.setAttribute('role', 'alert');
  el.innerHTML = `<div class="d-flex"><div class="toast-body">${esc(msg)}</div><button type="button" class="btn-close btn-close-white me-2 m-auto" data-coreui-dismiss="toast" aria-label="${esc(t('close'))}"></button></div>`;
  $('#toasts').append(el);
  el.addEventListener('hidden.coreui.toast', () => el.remove());
  coreui.Toast.getOrCreateInstance(el, { delay: 4000 }).show();
}

// Confirmation modal: returns a promise with true (confirmed) or false (cancelled).
// Resolves only once the modal has finished closing, so it does not clash with other modals.
const modalConfirm = coreui.Modal.getOrCreateInstance($('#dlg-confirm'));
let confirmPending = null;
// One at a time: a question asked while another one is open (or closing) waits for its turn.
let confirmQueue = Promise.resolve();
function confirm(message, options) {
  return confirmQueue = confirmQueue.then(() => showConfirm(message, options));
}
function showConfirm(message, { detail = '', danger = false } = {}) {
  $('#dlgc-message').textContent = message;
  $('#dlgc-detail').textContent = detail;
  $('#dlgc-detail').hidden = !detail;
  $('#dlgc-ok').textContent = t(danger ? 'delete' : 'conf.yes');
  $('#dlgc-ok').className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  return new Promise(resolver => {
    confirmPending = { resolver, ok: false };
    modalConfirm.show();
  });
}
$('#dlgc-ok').addEventListener('click', () => { if (confirmPending) confirmPending.ok = true; modalConfirm.hide(); });
$('#dlg-confirm').addEventListener('show.coreui.modal', () => setTimeout(() => {
  // in case it opens on top of another modal: its backdrop has to stay above the first one
  const backgrounds = document.querySelectorAll('.modal-backdrop');
  backgrounds[backgrounds.length - 1]?.classList.add('conf-backdrop');
}));
$('#dlg-confirm').addEventListener('shown.coreui.modal', () => $('#dlgc-ok').focus());
$('#dlg-confirm').addEventListener('hidden.coreui.modal', () => {
  if (document.querySelector('.modal.show')) document.body.classList.add('modal-open');   // the one below is still open
  const p = confirmPending;
  confirmPending = null;
  p?.resolver(p.ok);
});

// Loading bar: only appears if a request takes more than a moment, to avoid flicker on fast ones
let requests = 0, loadTimer = null;
function loadMore(n) {
  requests = Math.max(0, requests + n);
  if (requests > 0) clearTimeout(outlineTimer);
  if (requests > 0 && !loadTimer) {
    loadTimer = setTimeout(() => {
      $('#bar-load')?.classList.add('active');
      const outlines = showOutlines();   // an empty tab shows outlines; one with data is dimmed
      if (!outlines && currentTab() !== 'panel') document.body.classList.add('loading');
    }, 150);
  } else if (requests === 0) {
    clearTimeout(loadTimer); loadTimer = null;
    $('#bar-load')?.classList.remove('active');
    document.body.classList.remove('loading');
    hideOutlines();
  }
}
async function api(url, { silent, ...opts } = {}) {
  if (!silent) loadMore(1);
  try {
    const r = await fetch(url, {
      ...opts,
      headers: { 'Content-Type': 'application/json' },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }).catch(() => { throw new Error(t('err.network')); });
    if (r.status === 401) { location.href = '/login'; throw new Error(t('err.session')); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error ? t(d.error) : t('err.http', { n: r.status }));
    return d;
  } finally { if (!silent) loadMore(-1); }
}

// ======================================================================
//  Table pagination
// ======================================================================
const ROWS_PER_PAGE = 25;
const currentPage = {};   // table id -> page (from 0); kept when the data is refreshed

function pageOf(id, total) {
  const last = Math.max(Math.ceil(total / ROWS_PER_PAGE) - 1, 0);
  return currentPage[id] = Math.min(currentPage[id] || 0, last);
}

function drawPaginator(id, table, total, onChange) {
  const page = pageOf(id, total), pages = Math.ceil(total / ROWS_PER_PAGE);
  let nav = document.getElementById(`page-${id}`);
  if (!nav) {
    nav = document.createElement('div');
    nav.id = `page-${id}`;
    nav.className = 'd-flex flex-wrap justify-content-between align-items-center gap-2 px-3 py-2 small text-body-secondary border-top';
    (table.closest('.table-responsive') || table).after(nav);
    nav.addEventListener('click', e => {
      const b = e.target.closest('button[data-page]');
      if (!b || b.disabled) return;
      currentPage[id] = Number(b.dataset.page);
      nav.onChange();
    });
  }
  nav.onChange = onChange;
  nav.classList.toggle('d-none', total <= ROWS_PER_PAGE);
  nav.classList.toggle('d-flex', total > ROWS_PER_PAGE);
  const button = (text, key, target, active) => `<li class="page-item ${active ? '' : 'disabled'}">
    <button class="page-link" type="button" data-page="${target}" aria-label="${esc(t(key))}" title="${esc(t(key))}" ${active ? '' : 'disabled'}>${text}</button></li>`;
  nav.innerHTML = `<span class="tabular">${t('page.range', { a: whole(page * ROWS_PER_PAGE + 1), b: whole(Math.min((page + 1) * ROWS_PER_PAGE, total)), n: whole(total) })}</span>
    <ul class="pagination pagination-sm mb-0">
      ${button('«', 'page.first', 0, page > 0)}${button('‹', 'page.prev', page - 1, page > 0)}
      <li class="page-item disabled"><span class="page-link tabular">${t('page.page', { p: whole(page + 1), n: whole(pages) })}</span></li>
      ${button('›', 'page.next', page + 1, page < pages - 1)}${button('»', 'page.last', pages - 1, page < pages - 1)}
    </ul>`;
}

// For already drawn tables: hides the rows of the other pages (full table or its <tbody> directly)
function paginateTable(selector) {
  const el = $(selector), body = el.tagName === 'TBODY' ? el : el.tBodies[0], table = body.closest('table');
  const id = selector.slice(1), rows = [...body.rows];
  const show = () => {
    const since = pageOf(id, rows.length) * ROWS_PER_PAGE;
    rows.forEach((f, i) => { f.hidden = i < since || i >= since + ROWS_PER_PAGE; });
    drawPaginator(id, table, rows.length, show);
  };
  show();
}

// A new filter goes back to the first page
const resetPages = () => Object.keys(currentPage).forEach(k => delete currentPage[k]);
document.addEventListener('click', e => { if (e.target.closest('[id$="-apply"]')) resetPages(); }, true);
document.addEventListener('change', e => { if (e.target.matches('#md-filter, #en-meter, #en-period')) resetPages(); }, true);
