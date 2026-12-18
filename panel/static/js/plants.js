// Plants (Mi Flora over Bluetooth, via Theengs Gateway)

// state.plants holds one entry per plant (id, name, species, sensor, ref and the live values of its sensor),
// followed by the sensors heard now that no plant uses (id ''). Charts and colours go by plant
// id, or by sensor for the readings of no plant, so a plant keeps its history when its sensor moves to another one.
const PLANT_METRICS = {
  moisture: { unit: '%', dec: 0, icon: 'cil-drop', low: 'plant.water', high: 'plant.too_wet' },
  light: { unit: 'lux', dec: 0, icon: 'cil-sun' },   // instantaneous: low at night, so it raises no warning
  conductivity: { unit: 'µS/cm', dec: 0, icon: 'cil-leaf', low: 'plant.fertilize', high: 'plant.too_fertile' },
  temperature: { unit: '°C', dec: 1, icon: 'cil-plant', low: 'plant.too_cold', high: 'plant.too_hot' },
};
// Air around the plant, read from the room (or outdoors) where it stands and compared with the air ranges of
// its species. key is the field of that room reading.
const AIR_METRICS = {
  air_temperature: { unit: '°C', dec: 1, icon: 'cil-home', key: 'temperature', low: 'plant.air_cold', high: 'plant.air_hot' },
  air_humidity: { unit: '%', dec: 0, icon: 'cil-cloudy', key: 'humidity', low: 'plant.air_dry', high: 'plant.air_humid' },
};
const SPECIES_METRICS = { ...PLANT_METRICS, ...AIR_METRICS };
const PLANT_STALE_MS = 2 * 3600e3;   // same as VALID_READING_MINUTES in the backend
const colorPlant = {};   // plant id, or sensor without a plant -> colour
let plantData = null;
const plantKey = p => p.id || p.sensor;
const plantByKey = key => state.plants.find(p => plantKey(p) === key);
const plantName = key => plantByKey(key)?.name || `Mi Flora ${key.slice(-4)}`;
const plantPoint = key => `<span class="point" style="background:${colorPlant[key] || '#999'}"></span>`;
const plantStale = p => !p.last_reading || Date.now() - new Date(p.last_reading) > PLANT_STALE_MS;
const fmtPlantRange = (m, r) => `${num(r.min, SPECIES_METRICS[m].dec)}–${num(r.max, SPECIES_METRICS[m].dec)} ${SPECIES_METRICS[m].unit}`;
// Tooltip HTML with every ideal range of a plant or species (each line escaped)
const rangesTip = ref => Object.keys(SPECIES_METRICS).map(m => `${esc(t('plant.' + m))}: ${esc(fmtPlantRange(m, ref[m]))}`).join('<br>');

// Species: the preloaded ones bring name and notes as {lang: text}, the user's own ones as plain text
const loc = v => v && typeof v === 'object' ? (v[lang] || v.en || '') : (v || '');
const speciesById = id => (state.plant_species || []).find(f => f.id === id);
const speciesName = f => f ? loc(f.name) + (f.scientific_name ? ` · ${f.scientific_name}` : '') : '';
const locationName = id => id === 'outdoor' ? t('outdoor') : nameOf(id);
const sortedSpecies = () => [...(state.plant_species || [])].sort((a, b) => loc(a.name).localeCompare(loc(b.name), lang));

// Tooltips for content rendered on the fly: the CoreUI instance is created on the first hover or focus,
// and disposed before its container is redrawn so no orphan tooltip stays on screen
function showTip(e) {
  const el = e.target.closest?.('[data-tip]');
  if (!el || coreui.Tooltip.getInstance(el)) return;
  coreui.Tooltip.getOrCreateInstance(el, { title: el.dataset.tip, html: true, container: 'body' }).show();
}
document.addEventListener('mouseover', showTip);
document.addEventListener('focusin', showTip);
const disposeTips = box => box.querySelectorAll('[data-tip]').forEach(el => coreui.Tooltip.getInstance(el)?.dispose());

// Value of a measurement: soil ones come from the plant's sensor, air ones from the room where it stands
const plantValue = (p, m) => AIR_METRICS[m] ? p.air?.[AIR_METRICS[m].key] : p[m];
// Measurements outside their ideal range that call for an action (water, fertilise, move it...).
// soil = false leaves out the sensor values (when they are too old to trust).
function plantWarnings(p, soil = true) {
  const out = [];
  for (const [m, met] of Object.entries(SPECIES_METRICS)) {
    if (!soil && PLANT_METRICS[m]) continue;
    const v = plantValue(p, m), ref = p.ref?.[m];
    if (v == null || !ref || !met.low) continue;
    if (v < ref.min) out.push(t(met.low));
    else if (v > ref.max) out.push(t(met.high));
  }
  return out;
}
function plantCls(p, m) {
  const v = plantValue(p, m), ref = p.ref?.[m];
  if (v == null || !ref || !SPECIES_METRICS[m].low) return '';
  return v < ref.min || v > ref.max ? 'text-danger' : 'text-success';
}

function plantCard(p) {
  const color = colorPlant[plantKey(p)] || '#999';
  // A sensor that no plant uses: a small card that invites to create the plant
  if (!p.id) return `<div class="col"><div class="card h-100" style="border-top:3px dashed ${color}">
    <div class="card-body d-flex flex-column">
      <div class="d-flex align-items-center gap-2 fw-semibold">${plantPoint(p.sensor)}<span>${t('plant.unassigned_sensor')}</span></div>
      <div class="small text-body-secondary tabular mt-1">${esc(p.sensor)}</div>
      <div class="small text-body-secondary mt-2"><i class="cil-drop"></i> ${num(p.moisture, 0)} % · <i class="cil-sun"></i> ${num(p.light, 0)} lux</div>
      <div class="small text-body-secondary">${p.last_reading ? t('last_reading', { h: ago(p.last_reading) }) : t('no_readings')}</div>
      <div class="mt-auto pt-3 d-grid"><button class="btn btn-outline-success" data-new-plant="${esc(p.sensor)}"><i class="cil-plus me-1"></i>${t('plant.create_for_sensor')}</button></div>
    </div></div></div>`;
  const stale = plantStale(p), warnings = plantWarnings(p, !!p.sensor && !stale), sp = speciesById(p.species);
  // Each measurement arrives at its own time, so the tooltip tells the one of that value
  const tip = m => {
    const time = plantValue(p, m) == null ? null : AIR_METRICS[m] ? p.air?.last_reading : p.times?.[m];
    return t('plant.ideal_tip', { v: fmtPlantRange(m, p.ref[m]) }) + (time ? `<br>${t('plant.measured_tip', { d: fmtDateTime(time) })}` : '');
  };
  const value = m => `<span class="${plantCls(p, m)}" tabindex="0" data-tip="${esc(tip(m))}">${num(plantValue(p, m), SPECIES_METRICS[m].dec)} ${SPECIES_METRICS[m].unit}</span>`;
  // Where it stands, with the air there: temperature and humidity of the room or outdoors
  const air = p.location ? `<div class="small text-body-secondary mt-1"><i class="cil-location-pin"></i> ${esc(locationName(p.location))}
      ${p.air ? ` · <i class="${AIR_METRICS.air_temperature.icon}"></i> ${value('air_temperature')} · <i class="${AIR_METRICS.air_humidity.icon}"></i> ${value('air_humidity')}` : ' · –'}</div>`
    : `<div class="small text-body-secondary mt-1"><i class="cil-location-pin"></i> ${t('plant.no_location_short')}</div>`;
  const status = warnings.length ? warnings.map(w => `<span class="badge text-bg-warning">${esc(w)}</span>`).join('')
    : p.moisture != null ? `<span class="badge text-bg-success">${t('plant.ok')}</span>` : '';
  return `<div class="col"><div class="card h-100 card-room" style="border-top-color:${color}">
    <div class="card-body d-flex flex-column">
      <div class="d-flex align-items-center flex-wrap gap-2 fw-semibold"><i class="cil-leaf text-success"></i><span class="text-truncate">${esc(p.name)}</span>
        ${p.sensor && stale && p.last_reading ? `<span class="badge text-bg-danger"><i class="cil-warning me-1"></i>${t('plant.no_signal')}</span>` : ''}
        <button class="btn btn-sm btn-ghost-secondary py-0 ms-auto" data-edit-plant="${esc(p.id)}" title="${esc(t('edit'))}" aria-label="${esc(t('edit'))}"><i class="cil-pencil"></i></button></div>
      ${sp ? `<a class="small text-body-secondary text-decoration-none" href="#encyclopedia/${esc(sp.id)}"
          data-tip="${esc(`<strong>${t('species.ideal')}</strong><br>${rangesTip(sp)}`)}"><i class="cil-book me-1"></i>${esc(loc(sp.name))}${sp.scientific_name ? ` · <em>${esc(sp.scientific_name)}</em>` : ''}</a>`
        : `<span class="small text-body-secondary">${t('plant.no_species_short')}</span>`}
      ${air}
      ${p.sensor ? `
      <div class="temp-large my-2"><i class="cil-drop fs-4"></i> ${value('moisture')}</div>
      <div class="small text-body-secondary"><i class="cil-sun"></i> ${value('light')} · <i class="cil-leaf"></i> ${value('conductivity')}</div>
      <div class="small text-body-secondary"><i class="cil-plant"></i> ${value('temperature')}${p.battery != null ? ` · <i class="cil-battery-full"></i> ${p.battery} %` : ''}</div>
      <div class="small text-body-secondary">${p.last_reading ? t('last_reading', { h: ago(p.last_reading) }) : t('no_readings')}</div>
      <div class="mt-auto pt-3 d-flex flex-wrap gap-1">${status}</div>`
      : `<div class="text-body-secondary my-3"><i class="cil-link-broken me-1"></i>${t('plant.no_sensor_card')}</div>
      <div class="mt-auto d-flex flex-wrap gap-1 align-items-center">${warnings.map(w => `<span class="badge text-bg-warning">${esc(w)}</span>`).join('')}
        <button class="btn btn-sm btn-outline-primary" data-edit-plant="${esc(p.id)}">${t('plant.assign_sensor')}</button></div>`}
    </div></div></div>`;
}

// Plants dashboard: how many plants there are and which ones need something, above the cards
function renderPlantSummary() {
  const plants = state.plants.filter(p => p.id);
  const unassigned = state.plants.length - plants.length;
  $('#pl-summary').hidden = !state.plants.length;
  if (!state.plants.length) return;
  const names = list => list.length ? list.map(p => p.name).join(', ') : t('plant.sum_none');
  const measured = plants.filter(p => p.sensor);
  const live = measured.filter(p => !plantStale(p));
  const thirsty = live.filter(p => p.moisture != null && p.moisture < p.ref.moisture.min);
  // Other alerts: the rest of the soil values (if recent) and the air of the room
  const others = plants.filter(p => !thirsty.includes(p) && plantWarnings(p, live.includes(p)).length);
  const stale = measured.filter(plantStale);
  const widget = (title, v, sub, color) => `<div class="col-6 col-lg-3"><div class="card h-100" style="border-top:3px solid ${color}">
    <div class="card-body py-3"><div class="small text-body-secondary">${esc(title)}</div>
    <div class="fs-4 fw-semibold tabular">${v}</div>
    <div class="small text-body-secondary text-truncate" title="${esc(sub)}">${esc(sub)}</div></div></div></div>`;
  $('#pl-summary').innerHTML =
    widget(t('plant.sum_total'), plants.length, unassigned ? t('plant.sum_unassigned', { n: unassigned })
      : t('plant.sum_species', { n: plants.filter(p => speciesById(p.species)).length }), 'var(--cui-success)') +
    widget(t('plant.sum_water'), thirsty.length, names(thirsty), thirsty.length ? 'var(--cui-danger)' : 'var(--cui-success)') +
    widget(t('plant.sum_alerts'), others.length, names(others), others.length ? 'var(--cui-warning)' : 'var(--cui-success)') +
    widget(t('plant.sum_stale'), stale.length, names(stale), stale.length ? 'var(--cui-secondary)' : 'var(--cui-success)');
}

function renderPlantCards() {
  renderPlantSummary();
  disposeTips($('#pl-cards'));
  $('#pl-cards').innerHTML = state.plants.map(plantCard).join('');
  $('#pl-empty').hidden = state.plants.length > 0;
  // Chart filter: every plant, even without a sensor now, and the sensors that no plant uses
  const sel = $('#pl-plant'), current = sel.value;
  const taken = new Set(state.plants.filter(p => p.id).map(p => p.sensor));
  const keys = [...state.plants.map(p => p.id).filter(Boolean), ...(state.plant_sensors || []).filter(s => !taken.has(s))]
    .sort((a, b) => plantName(a).localeCompare(plantName(b), lang));
  sel.innerHTML = `<option value="">${t('all')}</option>` + keys.map(k => `<option value="${esc(k)}">${esc(plantName(k))}</option>`).join('');
  sel.value = keys.includes(current) ? current : '';
}

async function loadPlants() {
  const p = paramsRange('#pl-since', '#pl-until');
  if ($('#pl-plant').value) p.set('plants', $('#pl-plant').value);
  $('#pl-download').href = '/api/plant_readings.csv?' + p + '&lang=' + lang;
  try { plantData = await api('/api/plant_readings?' + p); } catch (err) { return toast(err.message); }
  plantData.range = inputRange('#pl-since', '#pl-until', 7);
  drawPlants();
}
$('#pl-apply').addEventListener('click', loadPlants);

// One chart per measurement, one line per plant. The ideal band only makes sense with a single plant.
function drawPlants() {
  const { columns, rows, range } = plantData;
  const col = Object.fromEntries(columns.map((c, i) => [c, i]));
  const theme = chartTheme();
  for (const [m, met] of Object.entries(PLANT_METRICS)) {
    const series = {};
    for (const r of rows) {
      if (r[col[m]] != null) (series[r[col.plant]] ??= []).push({ x: new Date(r[col.timestamp]).getTime(), y: r[col[m]] });
    }
    const ids = Object.keys(series);
    const datasets = ids.map(id => ({
      label: plantName(id), borderColor: colorPlant[id] || '#999', backgroundColor: colorPlant[id] || '#999', data: series[id],
      borderWidth: 2, pointRadius: 0, pointHoverRadius: 3, tension: 0.2,
    }));
    const ref = ids.length === 1 && met.low ? plantByKey(ids[0])?.ref?.[m] : null;
    const fmt = v => `${num(v, Number.isInteger(v) ? 0 : 1)} ${met.unit}`;
    renderChart('chart-plant-' + m, 'line', { datasets }, {
      parsing: false, normalized: true,
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      scales: {
        x: timeAxis(theme, range[0], range[1]),
        y: valueAxis(theme, null, { beginAtZero: m !== 'temperature', ticks: { callback: fmt } }),
      },
      plugins: {
        decimation: { enabled: true, algorithm: 'lttb' },
        legend: { labels: lineLegend(theme) },
        tooltip: { callbacks: { title: tooltipTimeTitle, label: it => `${it.dataset.label}: ${num(it.parsed.y, met.dec)} ${met.unit}` } },
        references: ref ? { range: ref, textMin: t('plant.ideal_min', { v: fmt(ref.min) }), textMax: t('plant.ideal_max', { v: fmt(ref.max) }) } : {},
        zoom: {
          limits: { x: { min: range[0], max: range[1], minRange: 15 * 6e4 } },
          pan: { enabled: true, mode: 'x' }, zoom: zoomGestures('x'),
        },
      },
    });
  }
}

// ---------- plant dialog: name, species and sensor ----------
const plantDialog = () => coreui.Modal.getOrCreateInstance($('#dlg-plant'));
function speciesInfo(id) {
  const f = speciesById(id);
  return f ? `<div class="tabular">${Object.keys(SPECIES_METRICS).map(m => `${esc(t('plant.' + m))}: ${esc(fmtPlantRange(m, f[m]))}`).join('<br>')}</div>
    <a href="#encyclopedia/${esc(f.id)}" data-coreui-dismiss="modal">${t('species.open')}</a>` : esc(t('plant.species_help'));
}
function openPlantDialog(p, sensor = '') {
  $('#dlgp-id').value = p?.id || '';
  $('#dlgp-title').textContent = t(p ? 'plant.edit' : 'plant.new');
  $('#dlgp-name').value = p?.name || '';
  $('#dlgp-species').innerHTML = `<option value="">${t('plant.no_species')}</option>` +
    sortedSpecies().map(f => `<option value="${esc(f.id)}">${esc(speciesName(f))}</option>`).join('');
  $('#dlgp-species').value = p?.species || '';
  $('#dlgp-species-info').innerHTML = speciesInfo($('#dlgp-species').value);
  // Sensors: the free ones and the one this plant already has
  const own = p?.sensor || sensor;
  const taken = new Set(state.plants.filter(x => x.id && x.sensor && x.sensor !== own).map(x => x.sensor));
  const free = (state.plant_sensors || []).filter(s => !taken.has(s));
  $('#dlgp-sensor').innerHTML = `<option value="">${t('plant.no_sensor')}</option>` + free.map(s => {
    const live = state.plants.find(x => x.sensor === s);
    return `<option value="${esc(s)}">Mi Flora ${esc(s)}${live?.last_reading ? ` · ${esc(agoText(live.last_reading))}` : ''}</option>`;
  }).join('');
  $('#dlgp-sensor').value = own;
  // Location: a room (any sensor, Zigbee or manual) or outdoors
  $('#dlgp-location').innerHTML = `<option value="">${t('plant.no_location')}</option>` +
    state.sensors.map(r => `<option value="${esc(r.id)}">${esc(nameOf(r.id))}</option>`).join('') +
    `<option value="outdoor">${t('outdoor')}</option>`;
  $('#dlgp-location').value = p?.location || '';
  $('#dlgp-delete').hidden = !p;
  plantDialog().show();
}
$('#dlgp-species').addEventListener('change', () => $('#dlgp-species-info').innerHTML = speciesInfo($('#dlgp-species').value));
$('#pl-new').addEventListener('click', () => openPlantDialog(null));
$('#pl-cards').addEventListener('click', e => {
  const ed = e.target.closest('[data-edit-plant]');
  if (ed) return openPlantDialog(state.plants.find(p => p.id === ed.dataset.editPlant));
  const nw = e.target.closest('[data-new-plant]');
  if (nw) openPlantDialog(null, nw.dataset.newPlant);
});
$('#dlgp-form').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#dlgp-id').value;
  const body = { name: $('#dlgp-name').value, species: $('#dlgp-species').value, sensor: $('#dlgp-sensor').value,
                 location: $('#dlgp-location').value };
  try {
    await saveItem('/api/plants', id, body);
    plantDialog().hide();
    toast(t(id ? 'plant.updated' : 'plant.created'), 'success');
    await loadState();
  } catch (err) { toast(err.message); }
});
$('#dlgp-delete').addEventListener('click', () => {
  const p = state.plants.find(x => x.id === $('#dlgp-id').value);
  if (p) askAndDelete(`/api/plants/${encodeURIComponent(p.id)}`, () => { plantDialog().hide(); return loadState(); },
                      { question: t('plant.confirm_delete', { n: p.name }) });
});
