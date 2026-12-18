// Settings: general, rooms, manual sensors and place

function renderSettings() {
  renderAccess();
  fillBackup();
  renderTelegramToken();
  renderSensorSettings();
  loadHome().catch(err => toast(err.message));
  loadReferences().catch(err => toast(err.message));
  $('#a-rooms').innerHTML = state.sensors.length ? state.sensors.map(s => `<div class="mb-3">
      <div class="input-group">
        <span class="input-group-text">${point(s.id)}</span>
        <input class="form-control" data-id="${esc(s.id)}" value="${esc(s.configured_name)}" placeholder="${esc(t('sensor'))} ${esc(s.id.slice(-4))}" maxlength="40" aria-label="${esc(s.id)}">
      </div>
      <div class="form-text tabular">${esc(s.id)} · ${num(s.temperature)} °C · ${s.last_reading ? t('settings.last', { h: ago(s.last_reading) }) : t('settings.no_readings')}
        ${s.manual ? '' : `· <a href="#" data-a-manual="${esc(s.id)}">${t('manual.switch_manual')}</a>`}
        ${s.manual && state.sensors.some(x => !x.manual) ? `<select class="form-select form-select-sm mt-1" data-target="${esc(s.id)}" aria-label="${esc(t('manual.link'))}">
          <option value="">${esc(t('manual.link'))}…</option>
          ${state.sensors.filter(x => !x.manual).map(x => `<option value="${esc(x.id)}">${esc(x.configured_name || x.id)} (${esc(x.id.slice(-4))})</option>`).join('')}
        </select>` : ''}</div>
    </div>`).join('') : `<p class="text-body-secondary">${t('settings.no_sensors')}</p>`;
  const ms = manual_sensors();
  const autos = state.sensors.filter(x => !x.manual);
  $('#a-manual_sensors').innerHTML = ms.length ? ms.map(s => `<li class="list-group-item d-flex align-items-center gap-2 flex-wrap">
      ${point(s.id)}<span class="flex-grow-1 text-truncate">${esc(nameOf(s.id))}</span>
      ${autos.length ? `<select class="form-select form-select-sm w-auto" data-target="${esc(s.id)}" aria-label="${esc(t('manual.link'))}">
        <option value="">${esc(t('manual.link'))}…</option>
        ${autos.map(x => `<option value="${esc(x.id)}">${esc(x.configured_name || x.id)} (${esc(x.id.slice(-4))})</option>`).join('')}
      </select>` : ''}
      ${deleteButton('delete-manual', s.id)}
    </li>`).join('') : `<li class="list-group-item small text-body-secondary">${t('manual.none')}</li>`;
  clearTariffForm();
  loadTariffs().catch(err => toast(err.message));
  $('#a-interval').value = state.interval_minutes;
  $('#a-live').value = state.live_seconds;
  $('#a-move-in').value = state.move_in_date || '';
  $('#a-temp-min').value = state.temp_ref?.min ?? 18;
  $('#a-temp-max').value = state.temp_ref?.max ?? 22;
  $('#a-hum-min').value = state.humidity_ref?.min ?? 40;
  $('#a-hum-max').value = state.humidity_ref?.max ?? 60;
  $('#a-place-current').textContent = placeName();
  $('#a-results').innerHTML = '';
  pendingPlace = null;
}

async function searchPlace() {
  const q = $('#a-search').value.trim();
  if (q.length < 2) return;
  $('#a-results').innerHTML = `<div class="list-group-item text-body-secondary">${t('settings.searching')}</div>`;
  try {
    const res = await api('/api/search_place?' + new URLSearchParams({ q, lang }));
    $('#a-results').innerHTML = res.length
      ? res.map((r, n) => `<button type="button" class="list-group-item list-group-item-action" data-n="${n}"><i class="cil-location-pin me-2"></i>${esc(r.name)}</button>`).join('')
      : `<div class="list-group-item text-body-secondary">${t('settings.no_results')}</div>`;
    $('#a-results').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      pendingPlace = res[b.dataset.n];
      $('#a-place-current').innerHTML = `${esc(pendingPlace.name)} <span class="badge text-bg-warning">${t('settings.no_save')}</span>`;
      $('#a-results').innerHTML = '';
    };
  } catch (err) { $('#a-results').innerHTML = `<div class="list-group-item text-danger">${esc(err.message)}</div>`; }
}
$('#a-search-btn').addEventListener('click', searchPlace);

// After a change that affects rooms or sensors. The temperatures are loaded again the next time their tab is opened
async function settingsChanged(message) {
  await loadState();
  renderSettings();
  temperaturesLoaded = false;
  if (message) toast(t(message), 'success');
}

async function createManual() {
  const name = $('#a-manual-name').value.trim();
  if (!name) return $('#a-manual-name').focus();
  if (!await confirm(t('conf.new'), { detail: name })) return;
  try {
    await api('/api/manual_sensors', { method: 'POST', body: { name } });
    $('#a-manual-name').value = '';
    await settingsChanged('manual.created');
  } catch (err) { toast(err.message); }
}
$('#a-manual-create').addEventListener('click', createManual);
$('#a-manual-name').addEventListener('keydown', e => { if (e.key === 'Enter') createManual(); });
$('#a-manual_sensors').addEventListener('click', e => {
  const id = e.target.closest('[data-delete-manual]')?.dataset.deleteManual;
  if (id) askAndDelete(`/api/manual_sensors/${id}`, () => settingsChanged(),
                       { question: t('manual.confirm_delete', { n: nameOf(id) }), message: 'manual.deleted' });
});
const linkManual = async e => {
  const sel = e.target.closest('[data-target]');
  if (!sel || !sel.value) return;
  const source = sel.dataset.target, target = sel.value;
  if (!await confirm(t('manual.confirm_link', { n: nameOf(source), d: target }))) { sel.value = ''; return; }
  try {
    await api(`/api/manual_sensors/${source}/automatic`, { method: 'POST', body: { target } });
    await settingsChanged('manual.linked');
  } catch (err) { toast(err.message); }
};
$('#a-manual_sensors').addEventListener('change', linkManual);
$('#a-rooms').addEventListener('change', linkManual);
$('#a-rooms').addEventListener('click', async e => {
  const a = e.target.closest('[data-a-manual]');
  if (!a) return;
  e.preventDefault();
  const id = a.dataset.aManual;
  if (!await confirm(t('manual.confirm_switch', { n: nameOf(id) }))) return;
  try {
    await api(`/api/manual_sensors/convert/${id}`, { method: 'POST' });
    await settingsChanged('manual.switched');
  } catch (err) { toast(err.message); }
});
$('#a-search').addEventListener('keydown', e => { if (e.key === 'Enter') searchPlace(); });

async function saveSettings(body) {
  if (!await confirm(t('conf.settings'))) return;
  try {
    await api('/api/config', { method: 'PUT', body });
    await settingsChanged('settings.saved');
    redrawCharts();
    if (body.place) setTimeout(() => loadState().catch(() => {}), 3000);
  } catch (err) { toast(err.message); }
}
$('#a-save').addEventListener('click', () =>
  saveSettings({ interval_minutes: Number($('#a-interval').value), live_seconds: Number($('#a-live').value) }));
$('#c-save').addEventListener('click', () => {
  const rooms = {};
  document.querySelectorAll('#a-rooms input').forEach(i => { if (i.value.trim()) rooms[i.dataset.id] = i.value.trim(); });
  saveSettings({ rooms, move_in_date: $('#a-move-in').value,
                 humidity_ref: { min: Number($('#a-hum-min').value), max: Number($('#a-hum-max').value) },
                 temp_ref: { min: Number($('#a-temp-min').value), max: Number($('#a-temp-max').value) },
                 ...(pendingPlace ? { place: pendingPlace } : {}) });
});
