// Thermostats tab, its dialog and the log of changes

// Fields that a change of the log modified, as "before → after"
function changeDetail(c) {
  const show = { level: v => fmtLevel(v, false), sensor: nameOf, note: v => v, timestamp: fmtDateTime, start_at: fmtDateTime, end_at: fmtDateTime };
  const label = { level: 'thermo.level', sensor: 'room', note: 'note', timestamp: 'since', start_at: 'since', end_at: 'until' };
  const text = (k, v) => v == null || v === '' ? '–' : show[k](v);
  return Object.keys(show).filter(k => (c.old_value[k] ?? '') !== (c.new_value[k] ?? '')).filter(k => {
    // Already said by the other columns: the room, and the date of what is recorded at the moment
    if (k === 'sensor') return c.action === 'edit';
    return !['timestamp', 'start_at', 'end_at'].includes(k) || ['edit', 'delete'].includes(c.action)
      || (c.new_value[k] && Math.abs(new Date(c.new_value[k]) - new Date(c.timestamp)) > 5000);
  }).map(k => {
    const before = text(k, c.old_value[k]), after = text(k, c.new_value[k]);
    return `${t(label[k])}: ${c.action === 'delete' ? before : c.old_value[k] == null ? after : `${before} → ${after}`}`;
  }).join(' · ');
}
function renderChangeLog(changes) {
  $('#log-table').innerHTML = `<thead><tr><th>${t('log.when')}</th><th>${t('log.who')}</th><th>${t('room')}</th><th>${t('log.what')}</th><th>${t('log.detail')}</th></tr></thead><tbody>` +
    (changes.length ? changes.map(c => `<tr>
      <td class="text-nowrap">${fmtDateTime(c.timestamp)}</td>
      <td class="fw-semibold">${esc(c.username || t('sensor'))}</td>
      <td>${roomLabel(c.sensor)}</td>
      <td>${t(`log.${c.entity}_${c.action}`)}</td>
      <td>${esc(changeDetail(c))}</td>
    </tr>`).join('') : emptyRow(5)) + '</tbody>';
  paginateTable('#log-table');
}

let thermostatList = [];
async function loadThermostats() {
  const p = paramsRange('#tm-since', '#tm-until');
  if ($('#tm-sensor').value) p.set('sensor', $('#tm-sensor').value);
  $('#tm-download').href = '/api/thermostats.csv?' + p + '&lang=' + lang;
  let items, changes;
  try { [items, changes] = await Promise.all([api('/api/thermostats?' + p), api('/api/change_log?' + p)]); } catch (err) { return toast(err.message); }
  renderChangeLog(changes);

  // Current level of each room
  const withLevel = state.sensors.filter(s => s.thermostat);
  $('#tm-summary').innerHTML = withLevel.map(s => `<div class="col-6 col-md-4 col-xl-2"><div class="card h-100" style="border-top:3px solid ${colorDe[s.id] || '#999'}">
    <div class="card-body py-3"><div class="small text-body-secondary text-truncate">${esc(nameOf(s.id))}</div>
    <div class="fs-4 fw-semibold">${fmtLevel(s.thermostat.level)}</div>
    <div class="small text-body-secondary">${t('thermo.changed', { h: ago(s.thermostat.since) })}</div></div></div></div>`).join('');

  thermostatList = items;
  const rows = items.slice().reverse();
  $('#tm-table').innerHTML = `<thead><tr><th>${t('room')}</th><th class="text-end">${t('thermo.level')}</th><th>${t('since')}</th><th>${t('until')}</th><th class="text-end">${t('duration')}</th><th></th></tr></thead><tbody>` +
    (rows.length ? rows.map(r => `<tr>
      <td>${roomLabel(r.sensor)}</td>
      <td class="text-end fw-semibold">${fmtLevel(r.level)}</td>
      <td>${fmtDateTime(r.timestamp)}</td>
      <td>${r.until ? fmtDateTime(r.until) : `<span class="badge text-bg-danger">${t('thermo.now')}</span>`}</td>
      <td class="text-end">${duration(r.timestamp, r.until)}</td>
      <td class="text-end text-nowrap">${editButton('edit-thermo', r.id)}${deleteButton('delete-thermo', r.id)}</td>
    </tr>`).join('') : emptyRow(6)) + '</tbody>';
  paginateTable('#tm-table');
}
$('#tm-apply').addEventListener('click', loadThermostats);
$('#tm-table').addEventListener('click', e => {
  const b = e.target.closest('[data-edit-thermo], [data-delete-thermo]');
  if (b?.dataset.editThermo) openThermoDialog(thermostatList.find(r => r.id === b.dataset.editThermo));
  else if (b) askAndDelete(`/api/thermostats/${b.dataset.deleteThermo}`, refresh);
});
// Without argument: log a new change. With a table record: correct it (level and time; the room cannot be changed).
function openThermoDialog(r) {
  if (!r && !state.sensors.length) return toast(t('no_rooms'), 'warning');
  $('#dlgt-form').dataset.id = r?.id || '';
  $('#dlgt-title').textContent = t(r ? 'thermo.dlg_edit' : 'thermo.dlg');
  if (r && !state.sensors.some(s => s.id === r.sensor))
    $('#dlgt-sensor').insertAdjacentHTML('beforeend', `<option value="${esc(r.sensor)}">${esc(nameOf(r.sensor))}</option>`);
  $('#dlgt-sensor').value = r?.sensor || $('#tm-sensor').value || state.sensors[0].id;
  $('#dlgt-sensor').disabled = !!r;
  const current = state.sensors.find(s => s.id === $('#dlgt-sensor').value)?.thermostat;
  $('#dlgt-level').value = r ? String(Number(r.level)) : current ? String(Number(current.level)) : '3';
  $('#dlgt-date').value = (r ? r.timestamp : isoLocal(new Date())).slice(0, 16);
  openDialogForm('dlgt', modalThermo);
}
$('#tm-new').addEventListener('click', () => openThermoDialog());
const editedThermo = () => $('#dlgt-form').dataset.id;
dialogForm('dlgt', modalThermo, {
  read: () => ({ sensor: $('#dlgt-sensor').value, level: Number($('#dlgt-level').value), timestamp: $('#dlgt-date').value }),
  question: body => t(editedThermo() ? 'conf.changes' : 'conf.thermo', { h: nameOf(body.sensor), n: fmtLevel(body.level, false) }),
  detail: body => `${nameOf(body.sensor)} · ${fmtLevel(body.level, false)} · ${fmtDateTime(body.timestamp)}`,
  send: body => saveItem('/api/thermostats', editedThermo(), body),
  message: 'thermo.saved',
  after: () => refresh(),
});
