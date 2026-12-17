// Billing periods

async function showPeriods() {
  try { await loadMeters(); } catch (err) { return toast(err.message); }
  renderPeriods();
}

function renderPeriods() {
  const today = dateInput(new Date());
  if (!periods.length && !periodForm.editing && !$('#pe-name').value) {   // suggestion: the current year
    const y = new Date().getFullYear();
    $('#pe-name').value = String(y);
    $('#pe-start_at').value = `${y}-01-01`;
    $('#pe-end_at').value = `${y}-12-31`;
  }
  const state = p => p.end_at < today ? ['secondary', 'period.state_closed'] : p.start_at > today ? ['light border', 'period.state_future'] : ['info', 'period.state_progress'];
  $('#pe-table').innerHTML = `<thead><tr><th>${t('meter.name')}</th><th>${t('since')}</th><th>${t('until')}</th><th class="text-end">${t('meter.days')}</th><th></th><th></th></tr></thead><tbody>` +
    (periods.length ? periods.slice().reverse().map(p => {
      const [cls, key] = state(p);
      const days = Math.round((new Date(p.end_at) - new Date(p.start_at)) / DAY) + 1;
      const loaded = closings.filter(c => c.period === p.id).length;
      return `<tr>
        <td class="fw-semibold">${esc(p.name)}</td><td>${fmtDay(p.start_at)}</td><td>${fmtDay(p.end_at)}</td>
        <td class="text-end">${days}</td>
        <td><span class="badge text-bg-${cls}">${t(key)}</span></td>
        <td class="text-end text-nowrap">
          <button class="btn btn-sm btn-outline-primary" data-period-closings="${esc(p.id)}">${t('period.final_values')} <span class="badge text-bg-light border">${loaded}/${meters.length}</span></button>
          ${editButton('edit-period', p.id)}
          ${deleteButton('delete-period', p.id)}
        </td></tr>`;
    }).join('') : emptyRow(6, t('period.none'))) + '</tbody>';
  paginateTable('#pe-table');
  if ($('#pe-closings-form').dataset.id) openClosings($('#pe-closings-form').dataset.id);
  if (periodForm.editing) periodForm.showTexts();
}

function openClosings(id) {
  const p = periods.find(x => x.id === id);
  if (!p) { $('#pe-closings-card').hidden = true; delete $('#pe-closings-form').dataset.id; return; }
  $('#pe-closings-form').dataset.id = id;
  $('#pe-closings-title').textContent = t('period.closings_title', { n: p.name });
  $('#pe-closings').innerHTML = meters.length ? meters.map(m => {
    const c = closings.find(x => x.period === id && x.meter === m.id);
    return `<div class="col"><label class="form-label d-flex align-items-center gap-2" for="closing-${esc(m.id)}">${meterPoint(m.id)}${esc(m.name)}</label>
      <div class="input-group"><input type="number" class="form-control" id="closing-${esc(m.id)}" data-meter="${esc(m.id)}" step="any" min="0" inputmode="decimal" value="${c ? c.value : ''}">
      <span class="input-group-text">${esc(unitOf(m))}</span></div></div>`;
  }).join('') : `<div class="col text-body-secondary">${t('period.no_meters')}</div>`;
  $('#pe-closings-card').hidden = false;
}

const periodForm = editForm('pe', {
  url: '/api/periods', texts: 'period', after: () => showPeriods(),
  read: () => ({ name: $('#pe-name').value, start_at: $('#pe-start_at').value, end_at: $('#pe-end_at').value }),
  fill: p => { for (const field of ['name', 'start_at', 'end_at']) $('#pe-' + field).value = p?.[field] || ''; },
});
$('#pe-table').addEventListener('click', e => {
  const b = e.target.closest('[data-period-closings], [data-edit-period], [data-delete-period]');
  if (!b) return;
  const { periodClosings, editPeriod, deletePeriod } = b.dataset;
  if (periodClosings) {
    openClosings(periodClosings);
    return $('#pe-closings-card').scrollIntoView({ behavior: 'smooth' });
  }
  const p = periods.find(x => x.id === (editPeriod || deletePeriod));
  if (editPeriod) return periodForm.open(p);
  askAndDelete(`/api/periods/${p.id}`, () => {
    if (periodForm.editing === p.id) periodForm.clear();
    return showPeriods();
  }, { question: t('period.confirm_delete', { n: p.name }) });
});
$('#pe-closings-form').addEventListener('submit', async e => {
  e.preventDefault();
  const values = {};
  document.querySelectorAll('#pe-closings input[data-meter]').forEach(i => { values[i.dataset.meter] = i.value; });
  if (!await confirm(t('conf.changes'))) return;
  try {
    await api(`/api/periods/${$('#pe-closings-form').dataset.id}/closings`, { method: 'PUT', body: { values } });
    toast(t('period.closings_saved'), 'success');
    await showPeriods();
  } catch (err) { toast(err.message); }
});
