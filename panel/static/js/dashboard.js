// Dashboard of the house and the state that every tab shares

let stateLoaded = false;
// Color of each room, plant and plug. By id, so that renaming or filtering doesn't change them
function assignColors() {
  state.sensors.map(s => s.id).sort().forEach((id, i) => colorDe[id] = COLORS[i % COLORS.length]);
  [...state.plants.map(p => p.id).filter(Boolean).sort(), ...state.plant_sensors].forEach((id, i) => colorPlant[id] = COLORS[(i + 3) % COLORS.length]);
  state.plugs.map(p => p.id).sort().forEach((id, i) => colorPlug[id] = COLORS[i % COLORS.length]);
}
async function loadState(silent = false) {
  state = await api('/api/state', { silent });
  for (const list of ['plants', 'plant_sensors', 'plugs']) state[list] ||= [];
  assignColors();
  stateLoaded = true;
  state.sensors.sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id), lang));
  // If someone opened or closed a window (from this or another device), the chart is redrawn
  const signature = state.sensors.map(s => s.open_window?.id || '').join(',');
  if (signatureWindows !== null && signature !== signatureWindows && currentTab() === 'panel') loadPanelChart().catch(() => {});
  signatureWindows = signature;
  renderCards();
  renderPlantCards();
  renderPlugCards();
  fillSelects();
  footerAndHeader();
  if (currentTab() === 'settings') renderSensorSettings();
  if (currentTab() === 'encyclopedia') renderEncyclopedia();
}

// Real time: every live_seconds (Settings) a lightweight version is polled and it refreshes only if new data arrived.
// At least every 30 s it reloads anyway, for what does not bump the version (weather, windows opened from another device).
// Paused while a modal is open, during a click or drag and while typing in a field, so nothing moves under the user.
const MIN_RELOAD_MS = 30000;
let liveVersion = null, lastReload = Date.now(), pointerPressed = false;
document.addEventListener('pointerdown', () => { pointerPressed = true; }, true);
for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { pointerPressed = false; }, true);

async function followLive() {
  if (document.hidden || pointerPressed || document.querySelector('.modal.show')
      || document.activeElement?.matches('select, textarea, input:not([type=range])')) return;
  try {
    const { version } = await api('/api/live', { silent: true });
    const change = version !== liveVersion;
    if (!change && Date.now() - lastReload < MIN_RELOAD_MS) return;
    await loadState(true);
    liveVersion = version;
    lastReload = Date.now();
    if (change && currentTab() === 'panel' && lastDraw['chart-panel']) draw('chart-panel', ...lastDraw['chart-panel']);
  } catch { /* retried on the next pass */ }
}

// Chained setTimeout: picks up a new interval immediately and two queries never overlap
function scheduleLive() {
  setTimeout(async () => { await followLive(); scheduleLive(); }, (state?.live_seconds || 10) * 1000);
}

function footerAndHeader() {
  const a = state.outdoor || {};
  $('#time-outdoor').innerHTML = a.temperature != null ? `<i class="cil-location-pin me-1"></i>${esc(placeName().split(',')[0])} ${num(a.temperature)} °C` : '';
  $('#footer-interval').textContent = state.interval_minutes ? t('footer.saving', { n: state.interval_minutes }) : '';
  renderNotifications();
}

const noSignalBadge = () => `<span class="badge text-bg-danger"><i class="cil-warning me-1"></i>${t('sensor.no_signal')}</span>`;

function renderNotifications() {
  const dropped = state.sensors.filter(s => s.connection === 'offline');
  const counter = $('#bell-counter');
  counter.hidden = !dropped.length;
  counter.textContent = dropped.length || '';
  $('#bell').setAttribute('aria-label', `${t('sensor.notifications')}: ${dropped.length}`);
  $('#bell-items').innerHTML = dropped.length ? dropped.map(s => {
    const last = s.outage?.last_reading || s.last_reading;
    return `<a class="dropdown-item d-flex align-items-start gap-2" href="#settings/sensors">
      <i class="cil-warning text-danger mt-1"></i>
      <span class="text-wrap"><strong>${esc(nameOf(s.id))}</strong>
        <span class="d-block small text-body-secondary">${t('sensor.no_signal')}${last ? ` · ${t('sensor.last')} ${ago(last)}` : ''}</span></span>
    </a>`;
  }).join('') : `<div class="px-3 py-2 small text-body-secondary">${t('sensor.no_notifications')}</div>`;
}

// Color by distance to the recommended range: inside = green, up to the tolerance = yellow, further = red
const REF_TOLERANCE = { temperature: 2, humidity: 10 };
function clsRange(metric, value) {
  if (value == null) return '';
  const met = METRICS[metric], ref = state[met.ref] || met.refDef;
  const dist = value < ref.min ? ref.min - value : value > ref.max ? value - ref.max : 0;
  return dist === 0 ? 'text-success' : dist <= REF_TOLERANCE[metric] ? 'text-warning' : 'text-danger';
}

function renderCards() {
  if (Object.keys(pendingThermo).length) return;
  const a = state.outdoor || {};
  let html = `<div class="col"><div class="card h-100 text-white bg-info border-0"><div class="card-body">
      <div class="d-flex align-items-center gap-2 fw-semibold"><i class="cil-cloud"></i> ${t('outdoor')}</div>`;
  if (a.temperature != null) {
    html += `<div class="temp-large my-2">${num(a.temperature)} °C</div>
      <div class="small">${weather(a.code)} · ${t('feels_like')} ${num(a.feels_like)} °C</div>
      <div class="small"><i class="cil-drop"></i> ${num(a.humidity, 0)} % · ${t('wind')} ${num(a.wind, 0)} km/h</div>
      <div class="small text-white-50 mt-1"><i class="cil-location-pin"></i> ${esc(placeName())} · ${ago(a.time)}</div>`;
    if (a.error) html += `<div class="small mt-1">⚠ ${t('weather.last_error')}</div>`;
  } else {
    html += `<div class="small mt-2">${a.error ? t('weather.fetch_failed') : t('loading')}</div>`;
  }
  html += '</div></div></div>';
  for (const s of state.sensors) {
    const v = s.open_window, manual = s.manual;
    html += `<div class="col"><div class="card h-100 card-room ${v ? 'open' : ''}" style="border-top-color:${colorDe[s.id]}">
      <div class="card-body d-flex flex-column">
        <div class="d-flex align-items-center flex-wrap gap-2 fw-semibold">${point(s.id)}<span class="text-truncate">${esc(nameOf(s.id))}</span>
          ${manual ? `<span class="badge text-bg-secondary fw-normal">${t('manual')}</span>` : ''}
          ${s.connection === 'offline' ? noSignalBadge() : ''}
          ${v ? `<span class="badge text-bg-warning ms-auto">${t('open')}</span>` : ''}</div>
        <div class="temp-large my-2 ${clsRange('temperature', s.temperature)}">${num(s.temperature)} °C</div>
        <div class="small text-body-secondary"><i class="cil-drop"></i> <span class="fw-semibold ${clsRange('humidity', s.humidity)}">${num(s.humidity, 0)} %</span>${manual ? '' : ` · <i class="cil-battery-full"></i> ${s.battery ?? '–'} %`}</div>
        <div class="small text-body-secondary">${s.last_reading ? t(manual ? 'manual.last' : 'last_reading', { h: ago(s.last_reading) }) : t('no_readings')}</div>
        ${htmlSelectorThermostat(s)}
        <div class="mt-auto pt-3 d-grid gap-2">
          ${manual ? `<button class="btn btn-outline-secondary" data-reading="${esc(s.id)}"><i class="cil-plus me-1"></i>${t('manual.add')}</button>` : ''}
          ${s.window_sensor ? htmlWindowIndicator(s) : v ? `<button class="btn btn-warning" data-close="${esc(v.id)}"><i class="cil-window me-1"></i>${t('close_open', { d: duration(v.start_at) })}</button>`
              : `<button class="btn btn-outline-primary" data-open="${esc(s.id)}"><i class="cil-window me-1"></i>${t('open_window')}</button>`}
        </div>
      </div></div></div>`;
  }
  $('#cards').innerHTML = html;
}

// Instead of the button, in the rooms whose window is opened and closed by a sensor
function htmlWindowIndicator(s) {
  const v = s.open_window, contacts = state.window_sensors.filter(c => c.room === s.id);
  const offline = contacts.some(c => c.connection === 'offline'), names = contacts.map(c => c.name).filter(Boolean).join(', ');
  return `<div class="rounded border text-center px-2 py-1 ${v ? 'border-warning bg-warning-subtle' : ''}">
    <div class="fw-semibold"><i class="cil-window me-1"></i>${v ? t('contact.open', { d: duration(v.start_at) }) : t('contact.closed')}</div>
    <div class="small text-body-secondary"><i class="cil-wifi-signal-4 me-1"></i>${names ? t('contact.detected_by', { n: esc(names) }) : t('contact.detected')}${offline ? ` ${noSignalBadge()}` : ''}</div></div>`;
}

function htmlSelectorThermostat(s) {
  const tm = s.thermostat;
  const current = tm ? Number(tm.level) : null;
  // position of each mark aligned with the center of the slider "thumb" (1rem wide)
  const pos = n => `calc(${n / 5 * 100}% + ${(0.5 - n / 5) * 16}px)`;
  return `<div class="mt-3" data-thermo="${esc(s.id)}" data-current="${current ?? ''}">
    <div class="d-flex align-items-center small text-body-secondary mb-1">
      <span><i class="cil-fire"></i> ${t('thermo.title')} · ${tm ? t('thermo.changed', { h: ago(tm.since) }) : t('thermo.no')}</span>
      <span class="badge ${current == null ? 'text-bg-light border' : current === 0 ? 'text-bg-secondary' : 'text-bg-danger'} ms-auto thermo-value fs-6">${current == null ? '–' : fmtLevel(current)}</span>
    </div>
    <div class="d-flex align-items-center gap-2">
      <button type="button" class="btn btn-sm btn-outline-secondary px-2" data-step="-1" aria-label="${esc(t('thermo.lower'))}"><i class="cil-minus"></i></button>
      <div class="flex-grow-1">
        <input type="range" class="form-range" min="0" max="5" step="0.5" value="${current ?? 0}" aria-label="${esc(t('thermo.title'))}">
        <div class="thermo-scale" aria-hidden="true">${LEVEL_MARKS.map(n => `<span style="left:${pos(n)}">${n === FROST ? '<i class="cil-snowflake"></i>' : n}</span>`).join('')}</div>
      </div>
      <button type="button" class="btn btn-sm btn-outline-secondary px-2" data-step="1" aria-label="${esc(t('thermo.raise'))}"><i class="cil-plus"></i></button>
    </div></div>`;
}

// Thermostat setting: only the final value is saved (when releasing the slider or ~1 s after the last − / +)
const pendingThermo = {};
function showLevel(cont, n) {
  const badge = cont.querySelector('.thermo-value');
  badge.innerHTML = fmtLevel(n);
  badge.className = `badge ${n === 0 ? 'text-bg-secondary' : 'text-bg-danger'} ms-auto thermo-value fs-6 pending`;
}
function scheduleLevel(cont, wait) {
  const sensor = cont.dataset.thermo;
  clearTimeout(pendingThermo[sensor]);
  pendingThermo[sensor] = setTimeout(async () => {
    delete pendingThermo[sensor];
    const level = Number(cont.querySelector('input[type=range]').value);
    if (String(level) === cont.dataset.current) return refresh();   // back to the same value: nothing to save
    pendingThermo[sensor] = 0;   // while confirming, the automatic refresh must not redraw the card
    const ok = await confirm(t('conf.thermo', { h: nameOf(sensor), n: fmtLevel(level, false) }));
    delete pendingThermo[sensor];
    if (!ok) {
      const previous = cont.dataset.current;
      toast(t('thermo.not_saved', { h: nameOf(sensor), n: previous === '' ? '–' : fmtLevel(previous, false) }), 'warning');
      return refresh();
    }
    try {
      await api('/api/thermostats', { method: 'POST', body: { sensor, level } });
      toast(t('thermo.saved_room', { h: nameOf(sensor), n: fmtLevel(level, false) }), 'success');
    } catch (err) { toast(t('thermo.failed', { h: nameOf(sensor), e: err.message })); }
    await refresh();
  }, wait);
}
$('#cards').addEventListener('input', e => {
  const cont = e.target.closest('[data-thermo]');
  if (!cont || e.target.type !== 'range') return;
  showLevel(cont, Number(e.target.value));
  clearTimeout(pendingThermo[cont.dataset.thermo]);
  pendingThermo[cont.dataset.thermo] = 0;   // in progress: the automatic refresh must not redraw the card
});
$('#cards').addEventListener('change', e => {
  const cont = e.target.closest('[data-thermo]');
  if (cont && e.target.type === 'range') scheduleLevel(cont, 400);
});

$('#cards').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.reading) return openReadingDialog(b.dataset.reading);
  if (b.dataset.step) {
    const cont = b.closest('[data-thermo]'), range = cont.querySelector('input[type=range]');
    range.value = Math.min(5, Math.max(0, Number(range.value) + 0.5 * Number(b.dataset.step)));
    showLevel(cont, Number(range.value));
    return scheduleLevel(cont, 1200);
  }
  const windowSensor = b.dataset.open || state.sensors.find(s => s.open_window?.id === b.dataset.close)?.id;
  if (!await confirm(t(b.dataset.open ? 'conf.open' : 'conf.close', { h: nameOf(windowSensor) }))) return;
  b.disabled = true;
  try {
    if (b.dataset.open) await api('/api/windows', { method: 'POST', body: { sensor: b.dataset.open } });
    else if (b.dataset.close) await api(`/api/windows/${b.dataset.close}/close`, { method: 'POST' });
    await refresh();
  } catch (err) { toast(err.message); b.disabled = false; }
});

function fillSelects() {
  const options = optionList(state.sensors, s => nameOf(s.id));
  const vSel = $('#v-sensor').value, dSel = $('#dlg-sensor').value, tmSel = $('#tm-sensor').value;
  $('#v-sensor').innerHTML = `<option value="">${t('all')}</option>` + options;
  $('#tm-sensor').innerHTML = `<option value="">${t('all')}</option>` + options;
  $('#tm-sensor').value = tmSel;
  $('#dlgt-sensor').innerHTML = options;
  $('#dlg-sensor').innerHTML = options;
  $('#v-sensor').value = vSel; if (dSel) $('#dlg-sensor').value = dSel;
  const unchecked = new Set([...document.querySelectorAll('#t-sensors input:not(:checked)')].map(i => i.value));
  $('#t-sensors').innerHTML = [...state.sensors.map(s => s.id), 'outdoor'].map((id, n) =>
    `<div class="form-check"><input class="form-check-input" type="checkbox" id="chk-${n}" value="${esc(id)}" ${unchecked.has(id) ? '' : 'checked'}>
     <label class="form-check-label d-flex align-items-center gap-1" for="chk-${n}">${point(id)}${esc(nameOf(id))}</label></div>`).join('');
}

async function loadPanelChart() {
  // Today, from 00:00 to 24:00: data arrives until now and the line advances with the day
  const until = new Date(), since = new Date(); since.setHours(0, 0, 0, 0);
  const endDay = new Date(since.getFullYear(), since.getMonth(), since.getDate() + 1).getTime();
  const q = new URLSearchParams({ since: isoLocal(since), until: isoLocal(until) });
  const [d, v, tm] = await Promise.all([api('/api/temperatures?' + q), api('/api/windows?' + q), api('/api/thermostats?' + q)]);
  d.thermostats = tm;
  draw('chart-panel', d, v, [since.getTime(), endDay]);
  loadConsumption24().then(renderPanelWater).catch(err => toast(err.message));
}

// Today's cumulative heating consumption (00:00 to 24:00), per room. Today's line is drawn until now
// and advances with the day. Starts at 0 at 00:00; if the previous reading falls outside, the first segment is split proportionally.
async function loadConsumption24() {
  await loadMeters();
  const now = Date.now(), midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const start = midnight.getTime(), end_at = new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() + 1).getTime();
  const datasets = [];
  const time = l => new Date(l.timestamp).getTime();
  // Points (x, cumulative consumption) of a meter between start and end; null if there are not enough readings
  const series = (rows, start, end_at, untilNow = false) => {
    let i0 = rows.findLastIndex(l => time(l) <= start);
    if (i0 < 0) i0 = rows.findIndex(l => time(l) > start);
    const inside = i0 < 0 ? [] : rows.slice(i0 + 1).filter(l => time(l) > start && time(l) <= end_at);
    if (i0 < 0 || !inside.length) return null;
    const base = rows[i0], pts = [];
    let contribution = 0;   // consumed between the baseline reading and the window start, which does not count
    if (time(base) < start) {
      pts.push({ x: start, y: 0 });
      const first = inside[0], part = (time(first) - start) / (time(first) - time(base));
      contribution = (1 - part) * (first.cumulative - base.cumulative);
    } else pts.push({ x: time(base), y: 0 });
    for (const l of inside) pts.push({ x: time(l), y: l.cumulative - base.cumulative - contribution });
    if (!untilNow) pts.push({ x: end_at, y: pts[pts.length - 1].y });   // today ends at the last real reading
    return pts;
  };
  for (const m of meters) {
    const rows = meterReadings.filter(l => l.meter === m.id && !l.virtual)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const today = series(rows, start, now, true), yesterday = series(rows, start - DAY, start);
    const point = n => ctx => ctx.dataIndex === 0 || ctx.dataIndex === n - 1 ? 0 : 3;
    // The previous day is drawn shifted 24 h, to compare it hour by hour with today (from 00:00 to 24:00)
    if (yesterday) datasets.push({ label: t('panel.consumption24_yesterday', { n: m.name }), unit: unitOf(m), yesterday: true,
      data: yesterday.map(p => ({ x: p.x + DAY, y: p.y })), borderColor: colorMeter[m.id], backgroundColor: colorMeter[m.id],
      borderWidth: 1.5, borderDash: [5, 4], pointRadius: point(yesterday.length), tension: 0 });
    if (today) datasets.push({ label: m.name, unit: unitOf(m), data: today, borderColor: colorMeter[m.id], backgroundColor: colorMeter[m.id],
      borderWidth: 2, pointRadius: point(today.length), tension: 0 });
  }
  $('#consumption24-empty').hidden = datasets.length > 0;
  $('.chart:has(#chart-consumption24)').hidden = datasets.length === 0;
  charts['chart-consumption24']?.destroy();
  delete charts['chart-consumption24'];
  if (!datasets.length) return;
  const theme = chartTheme();
  renderChart('chart-consumption24', 'line', { datasets }, {
    parsing: false,
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    scales: {
      x: timeAxis(theme, start, end_at),
      y: valueAxis(theme, null, { grace: '5%', ticks: { includeBounds: false } }),
    },
    plugins: {
      legend: { labels: lineLegend(theme) },
      tooltip: { callbacks: {
        title: it => it.length ? fmtDateTime(isoLocal(new Date(it[0].parsed.x - (it[0].dataset.yesterday ? DAY : 0)))) : '',
        label: it => `${it.dataset.label}: +${num(it.parsed.y, Number.isInteger(it.parsed.y) ? 0 : 1)} ${it.dataset.unit}`,
      } },
    },
  });
}

// Water used in the current month, per day from the 1st until now: every counter (hot and cold), stacked
function renderPanelWater() {
  $('#panel-water-card').hidden = !waterMeters.length;
  if (!waterMeters.length) {
    charts['chart-water-panel']?.destroy();
    delete charts['chart-water-panel'];
    return;
  }
  const now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const { buckets, labels } = timeBuckets(start, now.getTime());
  const series = waterMeters.map(m => {
    const s = cumulativeSeries(m.id), factor = inLiters(m) ? 1000 : 1;
    return { m, data: buckets.map(([a, b]) => consumptionBetween(s, a, b) * factor) };
  });
  // The month total only makes sense in the title if every counter is shown in litres
  const total = series.every(x => inLiters(x.m)) ? series.reduce((sum, x) => sum + x.data.reduce((a, b) => a + b, 0), 0) : null;
  $('#panel-water-title').textContent = t('water.panel_title', { m: now.toLocaleDateString(lang, { month: 'long' }) }) +
    (total == null ? '' : ` · ${fmtValue(total, 0)} L`);
  const theme = chartTheme();
  renderChart('chart-water-panel', 'bar', {
    labels,
    datasets: series.map(({ m, data }) => ({
      label: `${m.name} (${inLiters(m) ? 'L' : unitOf(m)})`, backgroundColor: colorMeter[m.id], stack: 'water', data,
    })),
  }, {
    scales: {
      x: categoryAxis(theme, { maxRotation: 0, autoSkip: true }),
      y: valueAxis(theme, 0, { stacked: true }),
    },
    plugins: {
      legend: { labels: barLegend(theme) },
      tooltip: { callbacks: { label: it => `${it.dataset.label}: ${fmtValue(it.parsed.y, 0)}` } },
    },
  });
}
