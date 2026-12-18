// Windows tab and its dialog

function windowEffect(i) {
  if (!i) return `<span class="text-body-secondary">${t('window.no_data')}</span>`;
  const cls = i.drop >= 2 ? 'text-danger' : i.drop >= 0.5 ? 'text-warning' : 'text-body-secondary';
  const approx = i.approximate ? `<span title="${esc(t('window.approx_help'))}">≈</span>` : '';
  return `${approx}${num(i.temp_before)} → ${num(i.temp_min)} °C <span class="fw-semibold ${cls}">(${i.drop > 0 ? '−' : '+'}${num(Math.abs(i.drop))})</span>
    <span class="small text-body-secondary">· ${minutesText(i.minutes_to_min)}</span>`;
}

async function loadWindows() {
  syncPreset('v');
  const p = paramsRange('#v-since', '#v-until');
  if ($('#v-sensor').value) p.set('sensor', $('#v-sensor').value);
  $('#v-download').href = '/api/windows.csv?' + p + '&lang=' + lang;
  try { windowList = await api('/api/windows?' + p); } catch (err) { return toast(err.message); }

  const totals = {};
  for (const v of windowList) {
    const x = (totals[v.sensor] ??= { n: 0, min: 0 });
    x.n++; x.min += ((v.end_at ? new Date(v.end_at) : new Date()) - new Date(v.start_at)) / 6e4;
  }
  const totalMin = Object.values(totals).reduce((s, x) => s + x.min, 0);
  const widget = (...card) => summaryCard(...card, 'fs-5 fw-semibold');
  const drops = windowList.filter(v => v.impact).map(v => v.impact.drop);
  const avgDrop = drops.length ? drops.reduce((a, b) => a + b, 0) / drops.length : null;
  const humDrops = windowList.map(v => v.impact?.hum_drop).filter(x => x != null);
  const avgHumDrop = humDrops.length ? humDrops.reduce((a, b) => a + b, 0) / humDrops.length : null;
  $('#v-summary').innerHTML = widget(t('total'), t('n_openings', { n: count('v-n', windowList.length, 0) }), t('open_total', { d: minutesText(totalMin) }), 'var(--cui-primary)') +
    widget(t('window.avg_drop'), avgDrop == null ? '–' : `−${count('v-drop', avgDrop)} °C`, t('window.avg_drop_sub'), 'var(--cui-info)') +
    widget(t('window.avg_hum_drop'), avgHumDrop == null ? '–' : `−${count('v-hum-drop', avgHumDrop)} ${t('met.points')}`, t('window.hum_drop_sub', { n: humDrops.length }), 'var(--cui-info)') +
    Object.entries(totals).map(([sid, x]) => widget(esc(nameOf(sid)), t('n_openings', { n: count('v-n-' + sid, x.n, 0) }), minutesText(x.min), colorDe[sid] || '#999')).join('');

  $('#v-table').innerHTML = `<thead><tr><th>${t('room')}</th><th>${t('opening')}</th><th>${t('closing')}</th><th class="text-end">${t('duration')}</th><th class="col-effect" title="${esc(t('window.effect_help'))}">${t('window.effect')} <i class="cil-info ms-1 text-body-secondary" role="img" tabindex="0" title="${esc(t('window.precision'))}" aria-label="${esc(t('window.precision'))}"></i></th><th>${t('note')}</th><th class="text-end col-actions">${t('actions')}</th></tr></thead><tbody>` +
    (windowList.length ? windowList.map(v => `<tr data-swipe-row>
      <td class="c-room">${roomLabel(v.sensor)}</td>
      <td class="c-start" data-label="${esc(t('opening'))}">${fmtDateTime(v.start_at)}</td>
      <td class="c-end" data-label="${esc(t('closing'))}">${v.end_at ? fmtDateTime(v.end_at) : `<span class="badge text-bg-warning">${t('open_min')}</span>`}</td>
      <td class="text-end c-dur">${duration(v.start_at, v.end_at)}</td>
      <td class="tabular col-effect c-effect" data-label="${esc(t('window.effect'))}">${windowEffect(v.impact)}</td>
      <td class="note c-note"><span class="note-short" title="${esc(v.note)}">${esc(v.note)}</span></td>
      <td class="text-end col-actions">
        ${v.end_at || state.sensors.find(s => s.id === v.sensor)?.window_sensor ? '' : `<button class="btn btn-sm btn-warning" data-close="${esc(v.id)}">${t('close_btn')}</button>`}
        ${editButton('edit', v.id)}
        ${deleteButton('delete', v.id)}
      </td></tr>`).join('')
    : emptyRow(7)) + '</tbody>';
  paginateTable('#v-table');
}

$('#v-table').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.edit) return openDialog(windowList.find(v => v.id === b.dataset.edit));
  if (b.dataset.delete) return askAndDelete(`/api/windows/${b.dataset.delete}`, refresh);
  if (!b.dataset.close || !await confirm(t('conf.close', { h: nameOf(windowList.find(v => v.id === b.dataset.close)?.sensor) }))) return;
  try {
    await api(`/api/windows/${b.dataset.close}/close`, { method: 'POST' });
    await refresh();
  } catch (err) { toast(err.message); }
});
$('#v-new').addEventListener('click', () => openDialog());
$('#p-manual').addEventListener('click', () => openDialog());
document.querySelectorAll('[data-save-now]').forEach(b => b.addEventListener('click', async () => {
  if (!await confirm(t('conf.save_now'))) return;
  b.disabled = true;
  try {
    const r = await api('/api/save_now', { method: 'POST' });
    toast(t('panel.logged', { n: r.saved }), 'success');
    temperaturesLoaded = false;
    await refresh();
  } catch (err) { toast(err.message); }
  finally { b.disabled = false; }
}));

let editing = null;
function openDialog(v) {
  if (!state.sensors.length) return toast(t('no_rooms'), 'warning');
  editing = v?.id || null;
  $('#dlg-title').textContent = t(v ? 'dlg.edit' : 'dlg.new');
  $('#dlg-sensor').value = v?.sensor || $('#v-sensor').value || state.sensors[0].id;
  $('#dlg-start_at').value = v ? v.start_at.slice(0, 16) : isoLocal(new Date(Date.now() - 15 * 6e4)).slice(0, 16);
  $('#dlg-end_at').value = v ? (v.end_at || '').slice(0, 16) : isoLocal(new Date()).slice(0, 16);
  $('#dlg-note').value = v?.note || '';
  openDialogForm('dlg', modal);
}
dialogForm('dlg', modal, {
  read: () => ({ sensor: $('#dlg-sensor').value, start_at: $('#dlg-start_at').value, end_at: $('#dlg-end_at').value, note: $('#dlg-note').value }),
  question: () => t(editing ? 'conf.changes' : 'conf.new'),
  detail: body => `${nameOf(body.sensor)} · ${fmtDateTime(body.start_at)}` + (body.end_at ? ` – ${fmtDateTime(body.end_at)}` : ''),
  send: body => saveItem('/api/windows', editing, body),
  message: 'saved',
  after: () => refresh(),
});
