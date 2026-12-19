// Pieces that several sections use: buttons, cells, cards, forms and dialogs

// ---------- HTML ----------
const iconButton = (color, icon, text, data, id, cls, extra = '') =>
  `<button type="button" class="btn btn-sm btn-ghost-${color}${cls && ' ' + cls}" data-${data}="${esc(id)}"${extra} title="${esc(t(text))}" aria-label="${esc(t(text))}"><i class="${icon}"></i></button>`;
const editButton = (data, id, cls = '') => iconButton('secondary', 'cil-pencil', 'edit', data, id, cls);
// Deleting is done by holding the button (hold.js)
const deleteButton = (data, id, cls = '') => iconButton('danger', 'cil-trash', 'delete', data, id, cls, ' data-hold');
// Row of a table without data
const emptyRow = (columns, text = t('no_records')) => `<tr><td colspan="${columns}" class="text-center text-body-secondary py-4">${text}</td></tr>`;
// Text (HTML) after the colored dot of a room or a meter
const dotted = (dot, html) => `<span class="d-inline-flex align-items-center gap-2">${dot}${html}</span>`;
const roomLabel = id => dotted(point(id), esc(nameOf(id)));
// Options of a <select>. `first` is the text of the one without value
const optionList = (items, text, first) => (first == null ? '' : `<option value="">${first}</option>`) +
  items.map(x => `<option value="${esc(x.id)}">${esc(text(x))}</option>`).join('');
// Card of a summary: a small title, the value and a line below
const summaryCard = (title, value, sub, color, valueClass = 'fs-4 fw-semibold tabular') => `<div class="col-6 col-lg-3"><div class="card h-100" style="border-top:3px solid ${color}">
  <div class="card-body py-3"><div class="small text-body-secondary text-truncate">${title}</div>
  <div class="${valueClass}">${value}</div><div class="small text-body-secondary">${sub}</div></div></div></div>`;

// ---------- Saving and deleting ----------
// Creates an item or, with an id, changes it
const saveItem = (url, id, body) => api(id ? `${url}/${encodeURIComponent(id)}` : url, { method: id ? 'PUT' : 'POST', body });

// Asks, deletes and then runs `after`, which reloads what changed
async function askAndDelete(url, after, { question = t('confirm_delete'), detail, message = 'deleted' } = {}) {
  if (!await confirm(question, { detail, danger: true })) return;
  try {
    await api(url, { method: 'DELETE' });
    toast(t(message), 'success');
    await after();
  } catch (err) { toast(err.message); }
}

// Form of a tab that creates items and also edits them. Its elements are #<prefix>-form, -editing (id of the item being
// edited), -title, -name, -save and -cancel. `fill` receives the item, or nothing to empty the fields.
function editForm(prefix, { url, texts, messages = texts, read, fill, after }) {
  const el = name => $(`#${prefix}-${name}`);
  const form = {
    get editing() { return el('editing').value; },
    showTexts() {
      el('title').textContent = t(texts + (form.editing ? '.edit' : '.new'));
      el('save').textContent = t(form.editing ? 'save' : 'create');
    },
    open(item) {
      el('editing').value = item?.id || '';
      fill(item);
      form.showTexts();
      el('cancel').hidden = !item;
      if (item) el('name').focus();
    },
    clear: () => form.open(),
  };
  el('form').addEventListener('submit', async e => {
    e.preventDefault();
    const id = form.editing, body = read();
    if (!await confirm(t(id ? 'conf.changes' : 'conf.new'), { detail: body.name })) return;
    try {
      await saveItem(url, id, body);
      toast(t(messages + (id ? '.updated' : '.created')), 'success');
      form.clear();
      await after();
    } catch (err) { toast(err.message); }
  });
  el('cancel').addEventListener('click', form.clear);
  return form;
}

// A form of editForm kept folded away (#<prefix>-panel) until its "New" button (#<prefix>-new) or an edit opens it;
// saving or cancelling folds it again
function foldedForm(prefix, form) {
  const panel = $(`#${prefix}-panel`), button = $(`#${prefix}-new`);
  const show = open => {
    const shown = !panel.hidden && panel.dataset.closing !== '1';
    button.setAttribute('aria-expanded', open);
    if (open !== shown) roller(panel, open);
    if (open) {
      panel.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      $(`#${prefix}-name`).focus({ preventScroll: true });
    }
  };
  const open = form.open;
  form.open = item => { open(item); if (item) show(true); };
  form.clear = () => { open(); show(false); };
  button.addEventListener('click', () => { form.clear(); $(`#${prefix}-cancel`).hidden = false; show(true); });
  $(`#${prefix}-cancel`).addEventListener('click', () => show(false));
}

// Form of a dialog (#<prefix>-form): asks, sends and closes. An error is shown inside the dialog, which stays open
function dialogForm(prefix, dialog, { read, question, detail, send, message, after }) {
  $(`#${prefix}-form`).addEventListener('submit', async e => {
    e.preventDefault();
    const body = read();
    if (!await confirm(question(body), { detail: detail(body) })) return;
    try {
      await send(body);
      dialog.hide();
      toast(t(message), 'success');
      await after();
    } catch (err) {
      $(`#${prefix}-error`).textContent = err.message;
      $(`#${prefix}-error`).classList.remove('d-none');
    }
  });
}
function openDialogForm(prefix, dialog) {
  $(`#${prefix}-error`).classList.add('d-none');
  dialog.show();
}

// ---------- Menus ----------
// Every dropdown opens from the button that opened it: it scales up from 95 % with its origin at the point of the menu
// nearest the button (top right under a button on the right, bottom when it opens upwards), so it reads as coming out
// of it. The `scale` property is animated, not `transform`: Popper places the menu with a transform.
document.addEventListener('shown.coreui.dropdown', e => {
  const toggle = e.target, menu = toggle.parentElement?.querySelector(':scope > .dropdown-menu');
  if (!menu || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  menu.getAnimations().forEach(a => a.cancel());
  const anim = menu.animate([{ opacity: 0, scale: .95 }, { opacity: 1, scale: 1 }], { duration: 170, easing: 'cubic-bezier(.2, 0, 0, 1)' });
  menu.classList.add('menu-opening');
  anim.onfinish = anim.oncancel = () => menu.classList.remove('menu-opening');
  // After Popper has placed it (its update waits for a microtask queued before this event)
  const aim = () => {
    const b = toggle.getBoundingClientRect(), m = menu.getBoundingClientRect();
    const x = Math.min(Math.max(b.left + b.width / 2 - m.left, 0), m.width);
    const y = b.top + b.height / 2 < m.top + m.height / 2 ? 0 : m.height;
    menu.style.transformOrigin = `${x}px ${y}px`;
  };
  aim();
  Promise.resolve().then(aim);
});

// ---------- Folding panels ----------
// Opens or closes a panel like a roller blind: it grows (so what is below moves down smoothly instead of jumping)
// while its content is uncovered from the top down; closing rolls it back up, faster
function roller(panel, open) {
  panel.getAnimations({ subtree: true }).forEach(a => a.cancel());
  delete panel.dataset.closing;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { panel.hidden = !open; return; }
  panel.hidden = false;
  const h = panel.offsetHeight + 'px', duration = open ? 280 : 200;
  const easing = open ? 'cubic-bezier(.2, 0, 0, 1)' : 'cubic-bezier(.3, 0, 1, 1)';
  const shown = { height: h, clipPath: 'inset(0 0 0 0)' }, rolled = { height: '0px', clipPath: 'inset(0 0 100% 0)',
    marginTop: '0px', paddingTop: '0px', borderTopWidth: '0px', marginBottom: '0px', paddingBottom: '0px', borderBottomWidth: '0px' };
  const anim = panel.animate(open ? [rolled, shown] : [shown, rolled], { duration, easing });
  if (!open) {
    panel.dataset.closing = '1';
    anim.onfinish = () => { if (panel.dataset.closing === '1') { panel.hidden = true; delete panel.dataset.closing; } };
  }
}
