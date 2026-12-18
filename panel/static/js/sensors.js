// Settings of the sensors: signal, outages and names of the plugs

// Settings > Sensors: the Mi Flora sensors heard, with their signal and the plant each one measures
function renderPlantSettings() {
  const sensors = state.plant_sensors || [];
  $('#a-plants').innerHTML = sensors.length ? `<div class="table-responsive"><table class="table table-sm align-middle mb-0 tabular">
    <thead><tr><th>${t('plant.sensor')}</th><th>${t('plant.plant')}</th><th>${t('plant.rssi')}</th><th>${t('plant.last_col')}</th></tr></thead><tbody>
    ${sensors.map(s => {
      const live = state.plants.find(p => p.sensor === s), plant = live?.id ? live : null;
      return `<tr><td class="text-nowrap">${plantPoint(plant?.id || s)} ${esc(s)}</td>
        <td>${plant ? esc(plant.name) : `<span class="text-body-secondary">${t('plant.unassigned_sensor')}</span>`}</td>
        <td>${live?.rssi != null ? `${whole(live.rssi)} dBm` : '–'}</td>
        <td>${live?.last_reading ? esc(agoText(live.last_reading)) : '–'}</td></tr>`;
    }).join('')}</tbody></table></div>` : `<p class="text-body-secondary mb-0">${t('plant.none')}</p>`;
}

// ======================================================================
//  Settings
// ======================================================================
// Signal levels (linkquality from 0 to 255): green from 100, yellow from 40, red below
function signalIcon(lq) {
  if (lq == null) return '–';
  const bars = lq >= 150 ? 4 : lq >= 100 ? 3 : lq >= 60 ? 2 : lq >= 30 ? 1 : 0;
  const color = lq >= 100 ? 'text-success' : lq >= 40 ? 'text-warning' : 'text-danger';
  return `<span class="tabular text-nowrap"><i class="cil-wifi-signal-${bars} ${color} me-1"></i>${whole(lq)}</span>`;
}

function renderSignals() {
  const badge = { online: ['success', 'sensor.connected'] };
  const zigbee = state.sensors.filter(s => !s.manual);
  $('#a-signals').innerHTML = zigbee.length ? zigbee.map(s => {
    const [color, text] = badge[s.connection] || ['secondary', 'sensor.unknown'];
    const last = s.outage?.last_reading || s.last_reading;
    return `<tr>
      <td class="text-nowrap">${point(s.id)} ${esc(nameOf(s.id))}</td>
      <td>${s.connection === 'offline' ? noSignalBadge() : `<span class="badge text-bg-${color}">${t(text)}</span>`}</td>
      <td>${signalIcon(s.outage?.linkquality ?? s.linkquality)}</td>
      <td class="tabular d-none d-md-table-cell">${s.battery != null ? `${whole(s.battery)} %` : '–'}</td>
      <td class="small text-nowrap" title="${esc(fmtDateTime(last))}">${last ? ago(last) : '–'}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="5" class="text-body-secondary">${t('settings.no_sensors')}</td></tr>`;
}

// Contact sensors: their state and the room whose window each one opens and closes
function renderContacts() {
  const contacts = state.window_sensors || [];
  $('#a-contacts-card').hidden = !contacts.length;
  $('#a-contacts').innerHTML = contacts.map(c => {
    const badge = c.is_open == null ? ['secondary', 'sensor.unknown'] : c.is_open ? ['warning', 'open'] : ['success', 'contact.closed_short'];
    return `<tr>
      <td>${esc(c.name || '–')}<div class="small text-body-secondary tabular">${esc(c.id)}</div></td>
      <td><select class="form-select form-select-sm w-auto" data-contact="${esc(c.id)}" aria-label="${esc(t('room'))}">${optionList(state.sensors, s => nameOf(s.id), t('contact.no_room'))}</select></td>
      <td>${c.connection === 'offline' ? noSignalBadge() : `<span class="badge text-bg-${badge[0]}">${t(badge[1])}</span>`}</td>
      <td>${signalIcon(c.linkquality)}</td>
      <td class="tabular d-none d-md-table-cell">${c.battery != null ? `${whole(c.battery)} %` : '–'}</td>
      <td class="small text-nowrap" title="${esc(fmtDateTime(c.last_reading))}">${c.last_reading ? ago(c.last_reading) : '–'}</td>
    </tr>`;
  }).join('');
  contacts.forEach(c => { $(`[data-contact="${CSS.escape(c.id)}"]`).value = c.room; });
}
$('#a-contacts').addEventListener('change', async e => {
  const select = e.target.closest('[data-contact]');
  if (!select) return;
  try {
    await api(`/api/window_sensors/${encodeURIComponent(select.dataset.contact)}`, { method: 'PUT', body: { room: select.value } });
    toast(t('saved'), 'success');
  } catch (err) { toast(err.message); }
  select.blur();   // the live refresh waits while it has the focus
  await loadState().catch(err => toast(err.message));
});

function renderPlugSignals() {
  $('#pw-signals').innerHTML = state.plugs.length ? state.plugs.map(p => `<tr>
      <td class="text-nowrap"><span class="point" style="background:${colorPlug[p.id]}"></span> ${esc(p.name)}
        <button type="button" class="btn btn-sm btn-ghost-secondary py-0" data-rename-plug="${esc(p.id)}" title="${esc(t('power.rename'))}" aria-label="${esc(t('power.rename'))}"><i class="cil-pencil"></i></button>
        <div class="small text-body-secondary tabular">${esc(p.id)}</div></td>
      <td><select class="form-select form-select-sm" style="min-width:9rem" data-plug-room="${esc(p.id)}" aria-label="${esc(t('power.room'))}">
        <option value="">${esc(t('power.no_room'))}</option>${state.sensors.map(r =>
          `<option value="${esc(r.id)}" ${r.id === p.room ? 'selected' : ''}>${esc(nameOf(r.id))}</option>`).join('')}</select></td>
      <td>${plugStale(p) ? noSignalBadge() : `<span class="badge text-bg-success">${t('sensor.connected')}</span>`}</td>
      <td>${signalIcon(p.linkquality)}</td>
      <td class="small text-nowrap" title="${esc(fmtDateTime(p.last_reading))}">${p.last_reading ? ago(p.last_reading) : '–'}</td>
    </tr>`).join('') : `<tr><td colspan="5" class="text-body-secondary">${t('power.empty_help')}</td></tr>`;
}
// The room of a plug: chosen, it is saved at once. The floor plan shows the plug in that room.
$('#pw-signals').addEventListener('change', async e => {
  const select = e.target.closest('[data-plug-room]');
  if (!select) return;
  try {
    await api(`/api/plugs/${encodeURIComponent(select.dataset.plugRoom)}`, { method: 'PUT', body: { room: select.value } });
    select.blur();
    toast(t('power.room_saved'), 'success');
    await loadState();
  } catch (err) { toast(err.message); }
});

// The pencil turns the name into a field: Enter or the button saves, Escape cancels. The live refresh waits while it has the focus.
$('#pw-signals').addEventListener('click', e => {
  const b = e.target.closest('[data-rename-plug]');
  if (!b) return;
  const plug = state.plugs.find(p => p.id === b.dataset.renamePlug);
  const form = document.createElement('form');
  form.className = 'input-group input-group-sm';
  form.style.minWidth = '14rem';
  form.innerHTML = `<input class="form-control" maxlength="40" value="${esc(plug.name)}" aria-label="${esc(t('power.rename'))}"><button class="btn btn-primary">${t('save')}</button>`;
  b.closest('td').replaceChildren(form);
  const input = form.querySelector('input');
  input.select();
  input.addEventListener('keydown', ev => { if (ev.key === 'Escape') renderPlugSignals(); });
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    try {
      await api(`/api/plugs/${encodeURIComponent(plug.id)}`, { method: 'PUT', body: { name: input.value } });
      input.blur();
      toast(t('power.renamed'), 'success');
      await loadState();
    } catch (err) { toast(err.message); }
  });
});

// The log holds the outages of every Zigbee device: each space lists its own
async function loadOutages() {
  const outages = await api('/api/outages?limit=1000'), plugs = new Set(state.plugs.map(p => p.id));
  renderOutages('#a-outages', outages.filter(c => !plugs.has(c.sensor)));
  renderOutages('#pw-outages', outages.filter(c => plugs.has(c.sensor)));
}
function renderOutages(table, outages) {
  $(table).innerHTML = outages.length ? outages.map(c => {
    const start_at = c.last_reading || c.since;
    return `<tr>
      <td class="text-nowrap"><span class="point" style="background:${colorPlug[c.sensor] || colorDe[c.sensor] || '#999'}"></span> ${esc(nameOf(c.sensor))}</td>
      <td class="small text-nowrap tabular">${esc(fmtDateTime(c.last_reading)) || '–'}</td>
      <td class="small text-nowrap tabular">${esc(fmtDateTime(c.since))}</td>
      <td class="small text-nowrap tabular">${c.until ? esc(fmtDateTime(c.until)) : `<span class="text-danger">${t('sensor.continues')}</span>`}</td>
      <td class="small text-nowrap">${duration(start_at, c.until)}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="5" class="text-body-secondary">${t('sensor.no_outages')}</td></tr>`;
  paginateTable(table);
}

function renderSensorSettings() {
  renderSignals();
  renderContacts();
  renderPlantSettings();
  renderPlugSignals();
  loadOutages().catch(() => {});
}
