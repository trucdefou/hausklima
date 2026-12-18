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
  if (currentTab() === 'plan' && !planDrag) renderPlanSvg();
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
  $('#time-outdoor').innerHTML = a.temperature != null ? `<i class="cil-location-pin me-1"></i>${esc(placeName().split(',')[0])}&nbsp;${count('header-outdoor-t', a.temperature)}&nbsp;°C` : '';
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

// On a reload the cards seen last time are painted at once, from the browser's storage, so the page is not empty (and
// does not jump when the data arrives): a small script in index.html does it, right after #cards, before the page is
// first painted. They are dimmed and do not respond until the real ones replace them; their numbers then count from
// the old values to the new. Kept as drawn (thermostat bars painted), with each number at its final value.
function savePanelSnapshot() {
  const copy = $('#cards').cloneNode(true);
  copy.querySelectorAll('[data-count]').forEach(el => { el.textContent = num(Number(el.dataset.value), Number(el.dataset.dec)); });
  copy.querySelectorAll('[aria-describedby]').forEach(el => el.removeAttribute('aria-describedby'));
  remember('panelSnapshot', JSON.stringify({ lang, html: copy.innerHTML }));
}
// The counts start from the numbers of the snapshot (it was put in before counters.js was watching the page)
function adoptPanelSnapshot() {
  if ($('#cards').classList.contains('stale')) startCounts($('#cards'));
}
// The next time the panel is opened it comes in as any tab does
addEventListener('hashchange', () => $('#tab-panel').classList.remove('no-entry'), { once: true });
// Someone else may sign in next on this browser
document.addEventListener('click', e => { if (e.target.closest('a[href="/logout"]')) try { localStorage.removeItem('panelSnapshot'); } catch (err) {} }, true);

function renderCards() {
  if (Object.keys(pendingThermo).length) return;
  if (holding?.closest('#cards')) return;   // a button being held (hold.js) would be replaced and the press lost
  const a = state.outdoor || {};
  let html = `<div class="col"><div class="card h-100 text-white card-hero border-0"><div class="card-body">
      <div class="d-flex align-items-center gap-2 fw-semibold"><i class="cil-cloud"></i> ${t('outdoor')}</div>`;
  if (a.temperature != null) {
    html += `<div class="temp-large my-2">${count('outdoor-t', a.temperature)} °C</div>
      <div class="small">${weather(a.code)} · ${t('feels_like')} ${count('outdoor-feels', a.feels_like)} °C</div>
      <div class="small"><i class="cil-drop"></i> ${count('outdoor-h', a.humidity, 0)} % · ${t('wind')} ${count('outdoor-wind', a.wind, 0)} km/h</div>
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
        <div class="d-flex align-items-center gap-2 fw-semibold">${point(s.id)}<span class="text-truncate" style="min-width:0" title="${esc(nameOf(s.id))}">${esc(nameOf(s.id))}</span>
          ${manual ? `<span class="badge text-bg-secondary fw-normal">${t('manual')}</span>` : ''}
          ${s.connection === 'offline' ? noSignalBadge() : ''}
          ${htmlWindowIndicator(s)}</div>
        <div class="temp-large my-2 ${clsRange('temperature', s.temperature)}">${count('room-t-' + s.id, s.temperature)} °C</div>
        <div class="small text-body-secondary"><i class="cil-drop"></i> <span class="fw-semibold ${clsRange('humidity', s.humidity)}">${count('room-h-' + s.id, s.humidity, 0)} %</span>${manual ? '' : ` · <i class="cil-battery-full"></i> ${s.battery ?? '–'} %`}</div>
        <div class="last-reading text-body-secondary">${s.last_reading ? t(manual ? 'manual.last' : 'last_reading', { h: ago(s.last_reading) }) : t('no_readings')}</div>
        ${htmlSelectorThermostat(s)}
        ${manual ? `<div class="mt-auto pt-3 d-grid"><button class="btn btn-outline-secondary" data-reading="${esc(s.id)}"><i class="cil-plus me-1"></i>${t('manual.add')}</button></div>` : ''}
      </div></div></div>`;
  }
  $('#cards').querySelectorAll('[data-press-tip]').forEach(el => coreui.Tooltip.getInstance(el)?.dispose());
  $('#cards').innerHTML = html;
  $('#cards').classList.remove('stale'); $('#cards').inert = false;
  $('#cards').querySelectorAll('[data-thermo]').forEach(cont => paintLevel(cont, Number(cont.dataset.level)));
  savePanelSnapshot();
}

// The window of a room as one icon next to its name, no text: the drawing is the state. Closed, a shut casement;
// open, the sash tilted in at the top (as a tilt-and-turn window opens) with air passing through the gap, on amber.
// With a contact sensor it only tells (the sensor decides): pressing it shows a tooltip saying so; drawn dashed when
// that sensor has no signal. Without one it is the switch: hold it to open or close. The words are in the tooltip.
const WINDOW_ICONS = {
  closed: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="1.5"/>'
    + '<rect x="6.5" y="5.5" width="11" height="13" rx=".5"/><path d="M15 11v2.5"/><path class="glint" d="M9 10.5l2.5-2.5"/></svg>',
  open: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="1.5"/>'
    + '<path class="sash" d="M6.5 18.5h11l1.5-9.5H5z"/><path d="M15 13v2"/>'
    + '<path class="air" d="M8 6h3"/><path class="air late" d="M13 6.3h3"/></svg>',
};
function htmlWindowIndicator(s) {
  const v = s.open_window;
  let tip = v ? t('contact.open', { d: durationText(v.start_at) }) : t('contact.closed');
  const cls = `win-ind ${v ? 'open ms-md-auto' : 'ms-auto'}`, icon = WINDOW_ICONS[v ? 'open' : 'closed'];
  // On a phone there is no tooltip: a live stopwatch beside the icon says how long it has been open
  const time = v ? `<span class="win-time d-md-none ms-auto">${duration(v.start_at)}</span>` : '';
  if (s.window_sensor) {
    const contacts = state.window_sensors.filter(c => c.room === s.id);
    const offline = contacts.some(c => c.connection === 'offline'), names = contacts.map(c => c.name).filter(Boolean).join(', ');
    const html = `<b>${esc(tip)}</b><br>${t('contact.tip')}${names ? `: ${esc(names)}` : ''}${offline ? `<br>${t('sensor.no_signal')}` : ''}`;
    tip += ' · ' + t('contact.tip') + (names ? `: ${names}` : '') + (offline ? ` · ${t('sensor.no_signal')}` : '');
    return `${time}<button type="button" class="${cls} ${offline ? 'offline' : ''}" data-press-tip="${esc(html)}" aria-label="${esc(tip)}">${icon}</button>`;
  }
  tip += ' · ' + t(v ? 'hold.hint_close' : 'hold.hint_open');
  const action = v ? `data-close="${esc(v.id)}" data-hold="hold.hint_close"` : `data-open="${esc(s.id)}" data-hold="hold.hint_open"`;
  return `${time}<button type="button" class="${cls}" ${action} title="${esc(tip)}" aria-label="${esc(tip)}">${icon}</button>`;
}
// Tooltips of the cards (the window with a sensor, when the thermostat was changed): on hover with a mouse, and on press
// for a few seconds, since phones have no hover
let pressTipTimer;
// {ago} in the text is replaced on each show by the time elapsed since data-since, so it is never stale
function pressTip(el) {
  return coreui.Tooltip.getOrCreateInstance(el, { title: () => el.dataset.since ? el.dataset.pressTip.replace('{ago}', agoText(el.dataset.since)) : el.dataset.pressTip,
    html: true, trigger: 'manual', container: 'body' });
}
// Hover only with a mouse: a tap also fires mouseover, and showing twice at once left no tooltip
$('#cards').addEventListener('pointerover', e => { const b = e.target.closest('[data-press-tip]'); if (b && e.pointerType === 'mouse' && !b.contains(e.relatedTarget)) pressTip(b).show(); });
$('#cards').addEventListener('pointerout', e => { const b = e.target.closest('[data-press-tip]'); if (b && e.pointerType === 'mouse' && !b.contains(e.relatedTarget)) pressTip(b).hide(); });
function showPressTip(b) {
  if (!document.getElementById(b.getAttribute('aria-describedby'))) pressTip(b).show();   // already open by hover
  clearTimeout(pressTipTimer);
  pressTipTimer = setTimeout(() => coreui.Tooltip.getInstance(b)?.hide(), 4000);
}

// Thermostat level as a staircase: one bar per half step, growing like a volume meter and lit up to the level in its
// own colour (grey off, blue frost, yellow to deep red at 5). It is a slider: drag sideways across it, or arrow keys.
const STEP_LEVELS = Array.from({ length: 11 }, (_, n) => n / 2);
const HEAT = ['#8a94a6', '#4f9bea', '#f2c12e', '#f4b02a', '#f59e26', '#f38b24', '#ef7724', '#ea6328', '#e4502d', '#d93f35', '#c9303c'];
const capitalize = x => x.charAt(0).toUpperCase() + x.slice(1);
const heatOf = level => HEAT[Math.round(level * 2)];
const heatText = level => level >= 1 && level <= 2.5 ? '#212631' : '#fff';   // dark on the yellows
function htmlSelectorThermostat(s) {
  const tm = s.thermostat;
  const current = tm ? Number(tm.level) : null, level = current ?? 0;
  return `<div class="mt-3" data-thermo="${esc(s.id)}" data-current="${current ?? ''}" data-level="${level}">
    <div class="d-flex align-items-center small text-body-secondary mb-2">
      <span><i class="cil-fire"></i> ${t('thermo.title')}${tm ? '' : ` · ${t('thermo.no')}`}</span>
      ${tm ? `<button type="button" class="badge border-0 ms-auto thermo-value fs-6" data-press-tip="${esc(capitalize(t('thermo.changed', { h: '{ago}' })))}" data-since="${esc(tm.since)}"
        aria-label="${esc(`${t('thermo.title')} ${fmtLevel(current, false)} · ${t('thermo.changed', { h: agoText(tm.since) })}`)}">${fmtLevel(current)}</button>`
        : '<span class="badge ms-auto thermo-value fs-6" data-none>–</span>'}
    </div>
    <div class="thermo-steps" role="slider" tabindex="0" aria-label="${esc(t('thermo.title'))}" aria-valuemin="0" aria-valuemax="5">
      ${STEP_LEVELS.map((n, k) => `<i style="height:${18 + k * 8}%;--c:${HEAT[k]}"></i>`).join('')}</div>
    <div class="thermo-scale" aria-hidden="true">${STEP_LEVELS.map(n => `<span>${n === FROST ? '<i class="cil-snowflake"></i>' : LEVEL_MARKS.includes(n) ? n : ''}</span>`).join('')}</div>
  </div>`;
}
// Paints the bars and the badge for a level (also on first render, from renderCards)
function paintLevel(cont, level, pending) {
  cont.dataset.level = level;
  const steps = cont.querySelector('.thermo-steps'), k = Math.round(level * 2);
  [...steps.children].forEach((b, n) => { b.classList.toggle('on', n <= k && k > 0); b.classList.toggle('cur', n === k && k > 0); });
  steps.setAttribute('aria-valuenow', level);
  steps.setAttribute('aria-valuetext', fmtLevel(level, false));
  const badge = cont.querySelector('.thermo-value');
  if (pending || !badge.hasAttribute('data-none')) {
    badge.removeAttribute('data-none');
    badge.innerHTML = fmtLevel(level);
    badge.style.background = heatOf(level); badge.style.color = heatText(level);
  }
  badge.classList.toggle('pending', !!pending);
}

// Thermostat setting: only the final value is saved (when releasing the slider or ~1 s after the last − / +)
const pendingThermo = {};
function scheduleLevel(cont, wait) {
  const sensor = cont.dataset.thermo;
  clearTimeout(pendingThermo[sensor]);
  pendingThermo[sensor] = setTimeout(async () => {
    delete pendingThermo[sensor];
    const level = Number(cont.dataset.level);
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
// Dragging the staircase: it only counts once the finger has moved 6 px sideways, so a tap or a vertical swipe (scrolling
// past the card) changes nothing; CSS touch-action leaves vertical swipes to the page. The level follows the finger,
// with a light tick per step on phones, and is saved on release (after confirmation, as before).
let thermoDrag = null;
const stepUnder = (steps, x) => {
  const r = steps.getBoundingClientRect();
  return STEP_LEVELS[Math.max(0, Math.min(STEP_LEVELS.length - 1, Math.floor((x - r.left) / r.width * STEP_LEVELS.length)))];   // the bar under the finger
};
function setDragLevel(cont, level) {
  if (Number(cont.dataset.level) === level) return;
  navigator.vibrate?.(6);
  paintLevel(cont, level, true);
}
$('#cards').addEventListener('pointerdown', e => {
  const steps = e.target.closest('.thermo-steps');
  if (!steps || e.button) return;
  thermoDrag = { steps, cont: steps.closest('[data-thermo]'), x: e.clientX, y: e.clientY, id: e.pointerId, active: false };
});
$('#cards').addEventListener('pointermove', e => {
  const d = thermoDrag;
  if (!d || e.pointerId !== d.id) return;
  if (!d.active) {
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { thermoDrag = null; return; }
    if (Math.abs(dx) < 6) return;
    d.active = true;
    d.steps.setPointerCapture(e.pointerId); d.steps.classList.add('dragging');
    clearTimeout(pendingThermo[d.cont.dataset.thermo]);
    pendingThermo[d.cont.dataset.thermo] = 0;   // in progress: the automatic refresh must not redraw the card
  }
  setDragLevel(d.cont, stepUnder(d.steps, e.clientX));
});
function endThermoDrag() {
  const d = thermoDrag;
  thermoDrag = null;
  if (!d?.active) return;
  d.steps.classList.remove('dragging');
  scheduleLevel(d.cont, 400);
}
$('#cards').addEventListener('pointerup', endThermoDrag);
$('#cards').addEventListener('pointercancel', endThermoDrag);
$('#cards').addEventListener('keydown', e => {
  const steps = e.target.closest?.('.thermo-steps');
  if (!steps) return;
  const cont = steps.closest('[data-thermo]'), level = Number(cont.dataset.level);
  const next = { ArrowRight: level + .5, ArrowUp: level + .5, ArrowLeft: level - .5, ArrowDown: level - .5, Home: 0, End: 5 }[e.key];
  if (next == null) return;
  e.preventDefault();
  paintLevel(cont, Math.max(0, Math.min(5, next)), true);
  scheduleLevel(cont, 1200);
});

$('#cards').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.reading) return openReadingDialog(b.dataset.reading);
  if (b.dataset.pressTip) return showPressTip(b);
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
