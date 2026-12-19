// Meters, their readings and the views of the energy tab

let meters = [], meterReadings = [];          // heating
let waterMeters = [], waterReadings = [];      // hot water
let allMeters = [], allReadings = [];
let metersLoaded = false;
const colorMeter = {};
const isWater = m => m?.kind === 'hot_water' || m?.kind === 'cold_water';
// Only hot water is rated with the Warmwasserspiegel; cold water is just counted
const isHotWater = m => m?.kind === 'hot_water';
const waterKindLabel = m => t(isHotWater(m) ? 'water.kind_hot' : 'water.kind_cold');
const unitOf = m => m?.unit || (isWater(m) ? 'm³' : t('meter.units'));
// Water consumption: if the unit is m³ it is shown in liters
const inLiters = m => isWater(m) && /^m(³|3)$/i.test(unitOf(m));
const fmtConsumption = (v, m, dec = 2) => inLiters(m) ? `${fmtValue(v * 1000, 0)} L` : `${fmtValue(v, dec)} ${unitOf(m)}`;
const fmtValue = (v, dec = 3) => (v == null || isNaN(v)) ? '–' : Number(v).toLocaleString(lang, { maximumFractionDigits: dec });
const meterById = id => allMeters.find(m => m.id === id);
const meterPoint = id => `<span class="point" style="background:${colorMeter[id] || '#999'}"></span>`;
const modalMeterReading = coreui.Modal.getOrCreateInstance($('#dlg-lectmed'));
let periods = [], closings = [];
const hasPeriods = () => periods.length > 0;

async function loadMeters() {
  let pe;
  let dailyWeather;
  [allMeters, allReadings, pe, dailyWeather] = await Promise.all([api('/api/meters'), api('/api/meter_readings'), api('/api/periods'),
    api('/api/daily_weather').catch(() => [])]);
  metersLoaded = true;
  prepareDegreeDays(dailyWeather);
  periods = pe.periods;
  closings = pe.closings;
  meters = allMeters.filter(m => !isWater(m));
  waterMeters = allMeters.filter(isWater);
  const idsCal = new Set(meters.map(m => m.id));
  meterReadings = allReadings.filter(l => idsCal.has(l.meter));
  waterReadings = allReadings.filter(l => !idsCal.has(l.meter));
  assignMeterColors();
}
function assignMeterColors() {
  // A meter without a room takes a color no linked room is using
  const roomColors = new Set(meters.map(m => m.sensor && colorDe[m.sensor]));
  const freeColors = COLORS.filter(c => !roomColors.has(c));
  meters.forEach((m, i) => colorMeter[m.id] = (m.sensor && colorDe[m.sensor]) || freeColors.shift() || COLORS[i % COLORS.length]);
  waterMeters.forEach((m, i) => colorMeter[m.id] = COLORS[i % COLORS.length]);
}
// Reloads and redraws the meter section being viewed
function refreshMeters() {
  return currentTab() === 'water' ? showWater() : showReadings();
}
async function showReadings() {
  try { await loadMeters(); } catch (err) { return toast(err.message); }
  renderReadings();
}

// ---------- Energy tab: heating, hot water and annual views ----------
const ENERGY_VIEWS = ['heating', 'water', 'annual'];
let energyView = ENERGY_VIEWS.includes(remembered('energy-view')) ? remembered('energy-view') : 'heating';
function saveEnergyView(v) {
  energyView = v;
  remember('energy-view', v);
}
async function showEnergy() {
  ENERGY_VIEWS.forEach(v => $('#en-' + v).hidden = v !== energyView);
  $('#en-filters').hidden = energyView === 'annual';
  document.querySelectorAll('#en-view button').forEach(b => {
    b.classList.toggle('active', b.dataset.view === energyView);
    b.setAttribute('aria-pressed', b.dataset.view === energyView);
  });
  try {
    await loadMeters();
    if (energyView === 'water') await loadWaterReference();
  } catch (err) { return toast(err.message); }
  if (energyView === 'annual') loadEnergy().catch(err => toast(err.message));
  else renderEnergyView();
}
const renderEnergyView = () => energyView === 'water' ? renderWaterAnalysis() : renderConsumption();
$('#en-view').addEventListener('click', e => {
  const b = e.target.closest('[data-view]');
  if (!b || b.dataset.view === energyView) return;
  saveEnergyView(b.dataset.view);
  showEnergy();
});

// Fills the shared filter (billing periods and the meters of the view) keeping the selection; returns the selected meter id
function renderEnergyFilters(items) {
  const periodPrev = $('#en-period').value;
  $('#en-period').innerHTML = optionList(periods.slice().reverse(), p => p.name, t('period.custom'));
  $('#en-period').value = periods.some(p => p.id === periodPrev) ? periodPrev : '';
  const selPrev = $('#en-meter').value;
  $('#en-meter').innerHTML = optionList(items, m => m.name, t('meter.all'));
  $('#en-meter').value = items.some(m => m.id === selPrev) ? selPrev : '';
  return $('#en-meter').value;
}
$('#en-apply').addEventListener('click', showEnergy);
$('#en-period').addEventListener('change', () => {
  const p = periods.find(x => x.id === $('#en-period').value);
  if (p) { $('#en-since').value = p.start_at; $('#en-until').value = p.end_at; }
  renderEnergyView();
});
['#en-since', '#en-until'].forEach(sel => $(sel).addEventListener('change', () => { $('#en-period').value = ''; }));
$('#en-meter').addEventListener('change', renderEnergyView);

// ---------- Readings ----------
function htmlCardMeter(m, nowLocal) {
  const withReset = isWater(m) || !hasPeriods();
  return `<div class="col"><div class="card h-100" style="border-top:3px solid ${colorMeter[m.id]}">
    <div class="card-body d-flex flex-column">
      <div class="d-flex align-items-center gap-2 fw-semibold"><i class="${isWater(m) ? `cil-drop ${isHotWater(m) ? 'text-danger' : 'text-info'}` : 'cil-speedometer'}"></i><span class="text-truncate">${esc(m.name)}</span>
        <span class="ms-auto text-nowrap">
          ${editButton('edit-meter', m.id)}
          ${deleteButton('delete-meter', m.id)}
        </span></div>
      <div class="small text-body-secondary">${isWater(m) ? waterKindLabel(m) + ' · ' : ''}${m.sensor ? esc(nameOf(m.sensor)) + ' · ' : ''}${esc(unitOf(m))}${m.current_period ? ' · ' + t('period.current', { n: esc(m.current_period) }) : ''}</div>
      <div class="mt-2"><span class="fs-3 fw-semibold tabular">${m.last ? fmtValue(m.last.value) : '–'}</span> <span class="small text-body-secondary">${esc(unitOf(m))}</span></div>
      <div class="small text-body-secondary">${m.last ? t('meter.last', { f: fmtDateTime(m.last.timestamp) }) : t('no_readings')}</div>
      <form class="mt-3 d-flex flex-column gap-2" data-meter-reading="${esc(m.id)}">
        <div class="input-group input-group-sm">
          <input type="number" class="form-control" name="value" step="any" min="0" inputmode="decimal" required placeholder="${esc(t('meter.new_reading'))}" aria-label="${esc(t('meter.new_reading'))}">
          <span class="input-group-text">${esc(unitOf(m))}</span>
        </div>
        ${inLiters(m) ? `<div class="form-text mt-0">${t('water.digits')}</div>` : ''}
        <input type="datetime-local" class="form-control form-control-sm" name="date" value="${nowLocal}" required aria-label="${esc(t('timestamp'))}">
        ${withReset ? `<div class="form-check small mb-0"><input class="form-check-input" type="checkbox" name="reset" id="resets-${esc(m.id)}"><label class="form-check-label" for="resets-${esc(m.id)}">${t(isWater(m) ? 'water.reset' : 'meter.reset')}</label>
          <div class="form-text mt-0">${t(isWater(m) ? 'water.reset_help' : 'meter.reset_help')}</div></div>` : ''}
        <button class="btn btn-primary btn-sm" type="submit" data-hold="hold.hint_save"><i class="cil-check me-1"></i>${t('meter.save_reading')}</button>
      </form>
    </div></div></div>`;
}

function renderReadings() {
  const nowLocal = isoLocal(new Date()).slice(0, 16);
  $('#md-cards').innerHTML = meters.length ? meters.map(m => htmlCardMeter(m, nowLocal)).join('')
    : `<div class="col-12 w-100"><div class="card"><div class="card-body text-body-secondary">${t('meter.none')}</div></div></div>`;

  const selRoom = $('#md-sensor').value;
  $('#md-sensor').innerHTML = optionList(state.sensors, s => nameOf(s.id), t('meter.no_room'));
  $('#md-sensor').value = selRoom;
  const selF = $('#md-filter').value;
  $('#md-filter').innerHTML = optionList(meters, m => m.name, t('meter.all'));
  $('#md-filter').value = meterById(selF) ? selF : '';
  if (meterForm.editing) meterForm.showTexts();
  renderMeterHistory();
}

function badgeMissing(l) {
  return l.missing_closing ? `<span class="badge text-bg-warning ms-1" title="${esc(t('meter.missing_closing_help'))}">${t('meter.missing_closing')}</span>` : '';
}
const virtualLabel = l => l.kind === 'move_in' ? t('movein.v') : t(l.kind === 'closing' ? 'period.v_closing' : 'period.v_start', { n: l.period_name });
// Mark for before the move-in / move-in reading / estimated value
function badgeMoveIn(l) {
  if (l.before_move_in) return `<span class="badge text-bg-light border ms-1" title="${esc(t('movein.before_help'))}">${t('movein.before')}</span>`;
  if (l.kind === 'entry') return `<span class="badge text-bg-success ms-1">${t('movein.entry')}</span>`;
  if (l.estimated) return `<span class="badge text-bg-warning ms-1" title="${esc(t('movein.estimated_help'))}">${t('movein.estimated')}</span>`;
  return '';
}
const struckConsumption = (l, txt) => l.before_move_in ? `<s class="text-body-secondary">${txt}</s>` : txt;

function badgeReset(l) {
  if (l.reset) return `<span class="badge text-bg-info ms-1">${t('meter.reset_badge')}</span>`;
  if (l.auto_reset) return `<span class="badge text-bg-secondary ms-1">${t('meter.auto_reset')}</span>`;
  return '';
}

function renderMeterHistory() {
  const f = $('#md-filter').value;
  const rows = meterReadings.filter(l => !f || l.meter === f).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  $('#md-table').innerHTML = `<thead><tr><th>${t('meter.meter')}</th><th>${t('timestamp')}</th><th class="text-end">${t('meter.reading')}</th>
    <th class="text-end">${t('meter.consumption')}</th><th class="text-end">${t('meter.days')}</th><th class="text-end">${t('meter.cumulative')}</th><th></th></tr></thead><tbody>` +
    (rows.length ? rows.map(l => l.virtual ? `<tr class="text-body-secondary">
      <td><span class="d-inline-flex align-items-center gap-2">${meterPoint(l.meter)}<em>${esc(meterById(l.meter)?.name)} · ${esc(virtualLabel(l))}</em></span></td>
      <td>${fmtDateTime(l.timestamp)}</td>
      <td class="text-end">${l.value == null ? '–' : fmtValue(l.value)}</td>
      <td class="text-end">${l.kind === 'period_start' ? badgeMissing(l) : l.consumption == null ? '' : struckConsumption(l, fmtValue(l.consumption, 2))}${badgeMoveIn(l)}</td>
      <td class="text-end">${l.days == null || l.kind === 'period_start' ? '' : num(l.days, 1)}</td>
      <td class="text-end">${fmtValue(l.cumulative, 2)}</td>
      <td class="text-end"><span class="badge text-bg-light border">${t('meter.calculated')}</span></td>
    </tr>` : `<tr class="${l.before_move_in ? 'text-body-secondary' : ''}">
      <td>${dotted(meterPoint(l.meter), esc(meterById(l.meter)?.name))}</td>
      <td>${fmtDateTime(l.timestamp)}</td>
      <td class="text-end">${fmtValue(l.value)}</td>
      <td class="text-end">${l.consumption == null ? (l.kind === 'entry' ? '' : `<span class="small text-body-secondary">${t('meter.first')}</span>`) : struckConsumption(l, fmtValue(l.consumption, 2))}${badgeReset(l)}${badgeMoveIn(l)}</td>
      <td class="text-end">${l.days == null ? '–' : num(l.days, 1)}</td>
      <td class="text-end">${fmtValue(l.cumulative, 2)}</td>
      <td class="text-end text-nowrap">
        ${editButton('edit-reading', l.id, 'py-0')}
        ${deleteButton('delete-reading', l.id, 'py-0')}
      </td>
    </tr>`).join('') : emptyRow(7)) + '</tbody>';
  paginateTable('#md-table');
}

const meterForm = editForm('md', {
  url: '/api/meters', texts: 'meter', after: () => showReadings(),
  read: () => ({ name: $('#md-name').value, sensor: $('#md-sensor').value, unit: $('#md-unit').value }),
  fill: m => { for (const field of ['name', 'sensor', 'unit']) $('#md-' + field).value = m?.[field] || ''; },
});
foldedForm('md', meterForm);
$('#md-filter').addEventListener('change', renderMeterHistory);

const cardsMeter = ['#md-cards', '#ag-cards'].map(sel => $(sel));
const tablesMeter = ['#md-table', '#ag-table'].map(sel => $(sel));
cardsMeter.forEach(el => el.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-meter-reading]');
  if (!f) return;
  e.preventDefault();
  const body = { meter: f.dataset.meterReading, value: f.value.value, timestamp: f.date.value, reset: !!f.reset?.checked };
  const meter = meterById(body.meter);
  if (!await confirm(t('conf.new'), { detail: `${meter?.name || ''} · ${body.value} ${meter?.unit || ''} · ${fmtDateTime(body.timestamp)}` })) return;
  try {
    await api('/api/meter_readings', { method: 'POST', body });
    toast(t('meter.saved'), 'success');
    await refreshMeters();
  } catch (err) { toast(err.message); }
}));
cardsMeter.forEach(el => el.addEventListener('click', e => {
  const b = e.target.closest('[data-edit-meter], [data-delete-meter]');
  if (!b) return;
  const m = meterById(b.dataset.editMeter || b.dataset.deleteMeter), form = isWater(m) ? waterForm : meterForm;
  if (b.dataset.editMeter) return form.open(m);
  askAndDelete(`/api/meters/${m.id}`, () => {
    if (form.editing === m.id) form.clear();
    return refreshMeters();
  }, { question: t('meter.confirm_delete', { n: m.name }) });
}));
tablesMeter.forEach(el => el.addEventListener('click', e => {
  const b = e.target.closest('[data-edit-reading], [data-delete-reading]');
  if (!b) return;
  if (b.dataset.deleteReading) return askAndDelete(`/api/meter_readings/${b.dataset.deleteReading}`, refreshMeters);
  const l = allReadings.find(x => x.id === b.dataset.editReading);
  const m = meterById(l.meter);
  $('#dlgm-form').dataset.id = l.id;
  $('#dlgm-meter').textContent = m?.name || '';
  $('#dlgm-value').value = l.value;
  $('#dlgm-date').value = l.timestamp.slice(0, 16);
  $('#dlgm-reset').checked = l.reset;
  $('#dlgm-reset-cont').hidden = hasPeriods() && !isWater(m);
  // the text depends on the kind: for water it means "counter replaced", for heating "new period"
  $('#dlgm-reset-cont label').textContent = t(isWater(m) ? 'water.reset' : 'meter.reset');
  $('#dlgm-reset-help').textContent = t(isWater(m) ? 'water.reset_help' : 'meter.reset_help');
  openDialogForm('dlgm', modalMeterReading);
}));
dialogForm('dlgm', modalMeterReading, {
  read: () => ({ value: $('#dlgm-value').value, timestamp: $('#dlgm-date').value, reset: $('#dlgm-reset').checked }),
  question: () => t('conf.changes'),
  detail: body => `${$('#dlgm-meter').textContent} · ${body.value} · ${fmtDateTime(body.timestamp)}`,
  send: body => saveItem('/api/meter_readings', $('#dlgm-form').dataset.id, body),
  message: 'meter.saved',
  after: refreshMeters,
});
