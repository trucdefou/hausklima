// Pieces that several sections use: buttons, cells, cards, forms and dialogs

// ---------- HTML ----------
const iconButton = (color, icon, text, data, id, cls) =>
  `<button type="button" class="btn btn-sm btn-ghost-${color}${cls && ' ' + cls}" data-${data}="${esc(id)}" title="${esc(t(text))}" aria-label="${esc(t(text))}"><i class="${icon}"></i></button>`;
const editButton = (data, id, cls = '') => iconButton('secondary', 'cil-pencil', 'edit', data, id, cls);
const deleteButton = (data, id, cls = '') => iconButton('danger', 'cil-trash', 'delete', data, id, cls);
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
