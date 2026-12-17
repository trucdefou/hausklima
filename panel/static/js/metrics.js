// Indoor climate metrics, energy and costs

// Heating units projected to the closing of the period in progress: same calculation as in Consumption. null if any meter is missing.
function projectedUnits() {
  const now = Date.now(), period = periods.map(p => ({ id: p.id, lim: periodLimits(p) })).find(p => p.lim[0] <= now && now <= p.lim[1]);
  if (!period || !meters.length) return null;
  const [start, end_at] = period.lim;
  const proj = meters.map(m => { const s = cumulativeSeries(m.id); return calculateProjection(s, start, end_at, cumEn(s, end_at) - cumEn(s, start), now).proj; });
  return proj.every(x => x != null) ? { period: period.id, units: proj.reduce((a, b) => a + b, 0) } : null;
}

let energyData = null, heizspiegels = {};
const HEIZ_SOURCES = ['Erdgas', 'Heizöl', 'Fernwärme', 'Wärmepumpe', 'Holzpellets'];
const HEIZ_COLORS = ['#4faa4c', '#fbe14b', '#f59500', '#e04545'];

// Table matching a billing year: the most recent one not later than it; if none, the oldest
function heizspiegelOfYear(year) {
  const years = Object.keys(heizspiegels).map(Number).sort((a, b) => a - b);
  const selected = years.filter(a => a <= year).pop() ?? years[0];
  return selected == null ? null : { ...heizspiegels[selected], year: selected };
}
const heizBand = (table, m2) => !m2 || m2 < table.min_m2 ? null : table.bands.find(f => f.until == null || m2 <= f.until) || null;
function bandLabel(table, band) {
  const i = table.bands.indexOf(band), since = i ? table.bands[i - 1].until : table.min_m2;
  return band.until == null ? `> ${fmtValue(since, 0)}` : `${fmtValue(since, 0)}–${fmtValue(band.until, 0)}`;
}

// An apartment is compared by the whole building: that is what the Heizspiegel indicates.
// The period in progress uses the projection to closing; in an apartment it is scaled to the building with the home/building ratio of the last full year.
function heizspiegelValue(p, d, periodsE) {
  if (!p.in_progress) return d.is_apartment ? p.building?.kwh_m2 : (p.partial_move_in ? null : p.kwh_m2);
  if (p.kwhEnd == null || !d.m2_home) return null;
  const own = p.kwhEnd / d.m2_home;
  if (!d.is_apartment) return own;
  const ref = periodsE.filter(x => !x.in_progress && !x.partial_move_in && x.kwh_m2 && x.building?.kwh_m2).pop();
  return ref ? own * ref.building.kwh_m2 / ref.kwh_m2 : null;
}

// Home view: its own values, without a category, because the Heizspiegel tables are for whole buildings
function renderHeizHome(periodsE, d) {
  const m2 = d.m2_home;
  $('#mt-heiz-sub').textContent = m2 ? `· ${fmtValue(m2, 1)} m²` : '';
  if (!m2) return $('#mt-heiz').innerHTML = `<div class="card-body text-body-secondary">${t('heiz.missing_m2')} <a href="#settings/home">${t('energy.go_settings')}</a></div>`;
  const rows = periodsE.slice().reverse().map(p => {
    const kwh = p.in_progress ? (p.kwhEnd == null ? null : p.kwhEnd / m2) : p.kwh_m2;
    const euros = p.in_progress ? (p.costEnd == null ? null : p.costEnd / m2) : (p.paid == null ? null : p.paid / m2);
    if (kwh == null && euros == null) return '';
    const diff = p.building?.difference, approx = p.in_progress || p.estimated ? '≈ ' : '';
    const state = p.in_progress ? ` <span class="badge text-bg-info">${t('heiz.projection')}</span>` : p.partial_move_in ? ` <span class="badge text-bg-warning">${t('period.incomplete')}</span>` : '';
    return `<tr><td>${esc(p.name)}${state}</td><td class="text-end fw-semibold">${kwh == null ? '–' : approx + fmtValue(kwh, 1)}</td>
      <td class="text-end">${euros == null ? '–' : (p.in_progress ? '≈ ' : '') + fmtValue(euros, 2)}</td>
      <td class="text-end">${diff == null ? '–' : `<span class="fw-semibold ${diff > 0 ? 'text-danger' : 'text-success'}">${fmtPct(diff)}</span>`}</td></tr>`;
  }).join('');
  $('#mt-heiz').innerHTML = `<div class="table-responsive"><table class="table table-hover align-middle mb-0 tabular"><thead><tr><th>${t('period.period')}</th><th class="text-end">kWh/m²</th><th class="text-end">€/m²</th><th class="text-end">${t('heiz.vs_building')}</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="text-center text-body-secondary py-3">–</td></tr>`}</tbody></table></div>
    <div class="card-body border-top small text-body-secondary">${t('heiz.note_home')}</div>`;
}

let heizView = 'home', heizData = null;
function renderHeizspiegel(periodsE, d) {
  heizData = [periodsE, d];
  $('#mt-heiz-view').hidden = !d.is_apartment;
  document.querySelectorAll('#mt-heiz-view button').forEach(b => b.classList.toggle('active', b.dataset.view === heizView));
  if (d.is_apartment && heizView === 'home') return renderHeizHome(periodsE, d);
  const m2 = d.is_apartment ? d.m2_building : d.m2_home;
  const source = d.energy ? t('heiz.source.' + d.energy) : '';
  $('#mt-heiz-sub').textContent = m2 && d.energy ? `· ${t(d.is_apartment ? 'heiz.sub_building' : 'heiz.sub_home', { m: fmtValue(m2, 1), f: source })}` : '';
  const toast = key => `<div class="card-body text-body-secondary">${t(key)} <a href="#settings/home">${t('energy.go_settings')}</a></div>`;
  if (!d.energy) return $('#mt-heiz').innerHTML = toast('heiz.missing_energy');
  if (!m2) return $('#mt-heiz').innerHTML = toast('heiz.missing_m2');
  const rows = periodsE.filter(p => !p.in_progress || heizspiegelValue(p, d, periodsE) != null).reverse().map(p => {
    const year = new Date((new Date(p.start_at).getTime() + new Date(p.end_at).getTime()) / 2).getFullYear();
    const value = heizspiegelValue(p, d, periodsE);
    const table = heizspiegelOfYear(year), band = table && heizBand(table, m2), lim = band?.rows[d.energy]?.kwh;
    const cat = value != null && lim ? categoryBenchmark(value, lim) : null;
    return `<tr><td>${esc(p.name)}${p.in_progress ? ` <span class="badge text-bg-info">${t('heiz.projection')}</span>` : ''}</td><td>${table ? t('heiz.table_val', { e: table.edition, a: table.year }) : '–'}</td>
      <td class="text-end fw-semibold">${value == null ? '–' : (p.in_progress || (!d.is_apartment && p.estimated) ? '≈ ' : '') + fmtValue(value, 1)}</td>
      <td>${cat == null ? '–' : `<span class="badge" style="background:${HEIZ_COLORS[cat]};color:#10242c">${t('water.cat_' + cat)}</span>`}</td>
      <td class="text-end">${lim ? t('heiz.ref_val', { v: fmtValue(lim[1], 0) }) : '–'}</td></tr>`;
  }).join('');
  const last = heizspiegelOfYear(Infinity), band = last && heizBand(last, m2);
  const cells = (v, dec) => v.map(x => `<td class="text-end text-nowrap">≤ ${fmtValue(x, dec)}</td>`).join('') + `<td class="text-end text-nowrap">&gt; ${fmtValue(v[2], dec)}</td>`;
  const cab = HEIZ_COLORS.map((c, i) => `<th class="text-end" style="background:${c} !important;color:#10242c !important">${t('water.cat_' + i)}</th>`).join('');
  const reference = band ? `<div class="card-body border-top pb-2"><strong class="small">${t('heiz.ref_title', { e: last.edition, a: last.year, f: bandLabel(last, band) })}</strong>${helpIcon(t('heiz.table_help'))}</div>
    <div class="table-responsive"><table class="table table-sm align-middle mb-0 tabular"><thead><tr><th rowspan="2">${t('heiz.energy')}</th><th colspan="4" class="text-center">${t('heiz.kwh_col')}</th><th colspan="4" class="text-center">${t('heiz.cost_col')}</th></tr><tr>${cab}${cab}</tr></thead><tbody>` +
    HEIZ_SOURCES.filter(f => band.rows[f]).map(f => `<tr class="${f === d.energy ? 'table-active fw-semibold' : ''}"><th scope="row" class="fw-normal text-nowrap">${t('heiz.source.' + f)}</th>${cells(band.rows[f].kwh, 0)}${cells(band.rows[f].cost, 2)}</tr>`).join('') + '</tbody></table></div>' : '';
  $('#mt-heiz').innerHTML = `<div class="table-responsive"><table class="table table-hover align-middle mb-0 tabular"><thead><tr><th>${t('period.period')}</th><th>${t('heiz.table')}${helpIcon(t('heiz.table_help'))}</th><th class="text-end">kWh/m²</th><th>${t('heiz.category')}</th><th class="text-end">${t('heiz.reference')}</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="text-center text-body-secondary py-3">–</td></tr>`}</tbody></table></div>
    ${reference}<div class="card-body border-top small text-body-secondary">${t('heiz.note')}</div>`;
}

$('#mt-heiz-view').addEventListener('click', e => {
  const b = e.target.closest('[data-view]');
  if (!b || !heizData) return;
  heizView = b.dataset.view;
  renderHeizspiegel(...heizData);
});

async function loadEnergy() {
  const [d, cfg] = await Promise.all([api('/api/energy'), api('/api/config')]);
  energyData = d;
  heizspiegels = cfg.heizspiegels;
  const withData = d.periods.some(p => p.kwh != null);
  $('#mt-energy-empty').hidden = withData;
  $('#mt-energy-empty .card-body').innerHTML = `<p class="text-body-secondary mb-0">${t('energy.empty')} <a href="#settings/home">${t('energy.go_settings')}</a></p>`;
  $('#mt-energy-block').hidden = !withData;
  if (!withData) return;
  const projected = projectedUnits();
  const periodsE = d.periods.map(p => {
    const kwhEnd = projected?.period === p.id && p.factor ? projected.units * p.factor : null;
    return { ...p, kwhEnd, costEnd: kwhEnd != null && p.price ? kwhEnd * p.price : null };
  });
  renderKpiEnergy(periodsE);
  renderAnnual(periodsE, d.is_apartment);
  renderHeizspiegel(periodsE, d);
  const withKwh = periodsE.filter(p => p.kwh != null);
  const previous = $('#mt-room-period').value;
  $('#mt-room-period').innerHTML = withKwh.slice().reverse().map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  // Defaults to the period in progress; if another was already selected, it is respected on refresh
  $('#mt-room-period').value = withKwh.some(p => p.id === previous) ? previous : (withKwh.find(p => p.in_progress) || withKwh[withKwh.length - 1]).id;
  renderRooms();
}

// Last closed and complete period: the fair baseline to compare
const referencePeriod = periods => periods.filter(p => p.kwh != null && !p.in_progress && !p.partial_move_in).pop();
const fmtN = (v, dec = 0) => v == null ? '–' : fmtValue(v, dec);
const fmtPct = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v), 0)} %`;

function renderKpiEnergy(periods) {
  const ref = referencePeriod(periods), current = periods.find(p => p.in_progress);
  const kpi = (title, value, unit, sub, color) => `<div class="col-6 col-lg-3"><div class="card h-100" style="border-top:3px solid ${color}">
    <div class="card-body py-3"><div class="small text-body-secondary">${esc(title)}</div>
    <div class="fs-4 fw-semibold tabular">${value} <span class="fs-6 fw-normal text-body-secondary">${esc(unit)}</span></div>
    <div class="small text-body-secondary">${sub}</div></div></div></div>`;
  let html = '';
  if (ref) {
    const diff = ref.building?.difference;
    html += kpi(t('energy.kpi_intensity', { p: ref.name }), fmtN(ref.kwh_m2, 1), 'kWh/m²', diff == null ? '&nbsp;' : `<span class="fw-semibold ${diff > 0 ? 'text-danger' : 'text-success'}">${fmtPct(diff)}</span> ${t('energy.vs_building')}`, 'var(--cui-primary)');
    html += kpi(t('energy.kpi_cost', { p: ref.name }), fmtN(ref.cost), '€', ref.paid == null ? '&nbsp;' : t('energy.paid_val', { v: fmtN(ref.paid, 2) }), 'var(--cui-primary)');
  }
  if (current) {
    html += kpi(t('energy.kpi_current', { p: current.name }), `≈ ${fmtN(current.kwh)}`, 'kWh', current.cost == null ? '&nbsp;' : `≈ ${fmtN(current.cost)} €`, 'var(--cui-warning)');
    if (current.kwhEnd != null) {
      const diff = ref?.cost && current.costEnd != null ? (current.costEnd - ref.cost) / ref.cost * 100 : null;
      html += kpi(t('energy.kpi_end', { p: current.name }), current.costEnd != null ? `≈ ${fmtN(current.costEnd)}` : `≈ ${fmtN(current.kwhEnd)}`, current.costEnd != null ? '€' : 'kWh',
        `≈ ${fmtN(current.kwhEnd)} kWh${diff == null ? '' : ` · <span class="fw-semibold ${diff > 0 ? 'text-danger' : 'text-success'}">${fmtPct(diff)}</span> vs. ${esc(ref.name)}`}${helpIcon(t('energy.projection_help'))}`, 'var(--cui-warning)');
    }
  }
  $('#mt-kpi-energy').innerHTML = html;
}

// One row per period, so it supports many years; each view shows few columns to allow comparing them
let annualView = 'consumption', annualPeriods = [], hasBuilding = false;
function renderAnnual(chronological, isApt) {
  annualPeriods = chronological.slice().reverse();   // most recent first: it is the one being evaluated
  hasBuilding = isApt && chronological.some(p => p.building);
  renderAnnualView();
}

function renderAnnualView() {
  if (annualView === 'building' && !hasBuilding) annualView = 'consumption';
  document.querySelectorAll('#mt-annual-view button').forEach(b => {
    b.classList.toggle('active', b.dataset.view === annualView);
    if (b.dataset.view === 'building') b.hidden = !hasBuilding;
  });
  const estimated = annualPeriods.some(p => p.estimated);
  const approx = (p, v, dec) => v == null ? '–' : (p.estimated ? '≈ ' : '') + fmtN(v, dec);
  const withPrice = (p, v) => v == null ? '–' : (p.estimated || p.price_estimated ? '≈ ' : '') + fmtN(v);
  const vs = v => v == null ? '–' : `<span class="fw-semibold ${v > 0 ? 'text-danger' : 'text-success'}">${fmtPct(v)}</span>`;
  const columns = {
    consumption: [['energy.kwh', '', p => approx(p, p.kwh)], ['energy.kwh_m2', '', p => `<strong>${approx(p, p.kwh_m2, 1)}</strong>`], ['energy.w_m2', 'energy.w_m2_help', p => approx(p, p.w_m2, 1)],
      ['energy.units', '', p => fmtN(p.units)], ['energy.factor', estimated ? 'energy.avg_factor_help' : 'energy.factor_help', p => approx(p, p.factor, 3)]],
    costs: [['energy.price', 'energy.price_help', p => p.price == null ? '–' : (p.price_estimated ? '≈ ' : '') + fmtN(p.price, 3)], ['energy.cost', 'energy.cost_help', p => `<strong>${withPrice(p, p.cost)}</strong>`],
      ['energy.paid', 'energy.paid_help', p => fmtN(p.paid, 2)], ['energy.proj_kwh', 'energy.projection_help', p => p.kwhEnd == null ? '–' : `≈ ${fmtN(p.kwhEnd)}`], ['energy.proj_cost', '', p => p.costEnd == null ? '–' : `<strong>≈ ${fmtN(p.costEnd)}</strong>`]],
    building: [['energy.kwh_building', '', p => fmtN(p.building?.kwh)], ['energy.kwh_m2_building', '', p => fmtN(p.building?.kwh_m2, 1)], ['energy.kwh_m2_home', '', p => approx(p, p.kwh_m2, 1)], ['energy.vs_building', 'energy.vs_building_help', p => vs(p.building?.difference)]],
  }[annualView];
  const rows = annualView === 'building' ? annualPeriods.filter(p => p.building) : annualPeriods;
  const periodState = p => p.in_progress ? ` <span class="badge text-bg-info fw-normal">${t('period.state_progress')}</span>`
    : p.partial_move_in ? ` <span class="badge text-bg-light border fw-normal">${t('movein.since')}</span>` : '';
  $('#mt-annual').innerHTML = `<thead><tr><th>${t('period.period')}</th>${columns.map(([key, help]) => `<th class="text-end">${esc(t(key))}${help ? helpIcon(t(help)) : ''}</th>`).join('')}</tr></thead><tbody>` +
    rows.map(p => `<tr><td>${esc(p.name)}${periodState(p)}</td>${columns.map(([, , value]) => `<td class="text-end">${value(p)}</td>`).join('')}</tr>`).join('') + '</tbody>';
  paginateTable('#mt-annual');
}
$('#mt-annual-view').addEventListener('click', e => {
  const b = e.target.closest('button[data-view]');
  if (b) { annualView = b.dataset.view; delete currentPage['mt-annual']; renderAnnualView(); }
});

function renderRooms() {
  const d = energyData, p = d?.periods.find(x => x.id === $('#mt-room-period').value);
  if (!p) return;
  const approx = p.estimated ? '≈ ' : '';
  const total = d.meters.reduce((s, m) => s + (p.per_meter[m.id]?.kwh || 0), 0);
  const rows = d.meters.map(m => ({ m, x: p.per_meter[m.id] || {} })).sort((a, b) => (b.x.kwh_m2 ?? -1) - (a.x.kwh_m2 ?? -1));
  $('#mt-rooms').innerHTML = `<thead><tr><th>${t('meter.meter')}</th><th class="text-end">m²</th><th class="text-end">${t('energy.kwh')}</th><th class="text-end">${t('energy.kwh_m2')}</th><th style="width:30%">${t('energy.share')}</th></tr></thead><tbody>` +
    rows.map(({ m, x }) => {
      const part = total && x.kwh != null ? x.kwh / total * 100 : null;
      return `<tr><td>${dotted(meterPoint(m.id), esc(m.name))}</td><td class="text-end">${fmtN(m.m2, 1)}</td>
        <td class="text-end">${x.kwh == null ? '–' : approx + fmtN(x.kwh)}</td><td class="text-end fw-semibold">${x.kwh_m2 == null ? '–' : approx + fmtN(x.kwh_m2, 1)}</td>
        <td>${part == null ? '–' : `<div class="d-flex align-items-center gap-2"><div class="progress flex-grow-1" style="height:6px"><div class="progress-bar" style="width:${part.toFixed(1)}%;background:${colorMeter[m.id] || '#999'}"></div></div><span class="small text-nowrap" style="min-width:3.2em;text-align:right">${num(part, 0)} %</span></div>`}</td></tr>`;
    }).join('') + '</tbody>';
}
$('#mt-room-period').addEventListener('change', renderRooms);

async function loadClimate() {
  let d;
  try { d = await api('/api/metrics'); } catch (err) { return toast(err.message); }
  const value = (v, unit = '') => v == null ? '–' : `${num(v)}${unit}`;
  const conn = (v, sign = '') => v == null ? '–' : `${v ? sign : ''}${num(Math.abs(v))}`;
  const widget = (title, v, unit, sub, color, help) => `<div class="col-6 col-lg-3"><div class="card h-100" style="border-top:3px solid ${color}">
    <div class="card-body py-3"><div class="small text-body-secondary">${esc(title)}${helpIcon(help)}</div>
    <div class="fs-4 fw-semibold tabular">${v} <span class="fs-6 fw-normal text-body-secondary">${esc(unit)}</span></div>
    <div class="small text-body-secondary">${esc(sub)}</div></div></div></div>`;
  const c = d.house;
  $('#mt-summary').innerHTML =
    widget(t('met.loses'), conn(c.hum_drop, '−'), t('met.points'), t('met.n_openings', { n: c.n_hum }), 'var(--cui-info)', t('met.loses_help')) +
    widget(t('met.recovers'), conn(c.hum_recovers, '+'), t('met.points_h'), t('met.n_openings', { n: c.n_hum_recovers }), 'var(--cui-info)', t('met.recovers_help')) +
    widget(t('met.cools'), conn(c.temp_drop, '−'), '°C', t('met.n_openings', { n: c.n_temp }), 'var(--cui-warning)', t('met.cools_help')) +
    widget(t('met.night'), c.night_drop == null ? '–' : `${c.night_drop > 0 ? '−' : '+'}${num(Math.abs(c.night_drop))}`, '°C', t('met.n_nights', { n: c.n_nights }), 'var(--cui-warning)', t('met.night_help'));
  const header = col => `<th class="text-end">${esc(t(col[0]))}${col[1] ? helpIcon(t(col[1])) : ''}</th>`;
  const room = s => `<td>${roomLabel(s.sensor)}</td>`;
  const empty = n => `<tr><td colspan="${n}" class="text-center text-body-secondary py-4">${t('no_data')}</td></tr>`;
  const withData = key => d.sensors.filter(s => s[key] > 0);
  $('#mt-humidity').innerHTML = `<thead><tr><th>${t('room')}</th>${[['met.col_openings'], ['met.col_loses', 'met.loses_help'], ['met.col_speed', 'met.speed_help'], ['met.col_recovers', 'met.recovers_help']].map(header).join('')}</tr></thead><tbody>` +
    (withData('n_hum').map(s => `<tr>${room(s)}<td class="text-end">${whole(s.n_hum)}</td><td class="text-end">${conn(s.hum_drop, '−')}</td>
      <td class="text-end">${value(s.hum_per_min)}</td><td class="text-end">${conn(s.hum_recovers, '+')} <span class="small text-body-secondary">(${whole(s.n_hum_recovers)})</span></td></tr>`).join('') || empty(5)) + '</tbody>';
  $('#mt-temperature').innerHTML = `<thead><tr><th>${t('room')}</th>${[['met.col_openings'], ['met.col_cools', 'met.cools_help'], ['met.col_temp_recovers', 'met.temp_recovers_help'], ['met.col_nights'], ['met.col_night', 'met.night_help'], ['met.col_outdoor']].map(header).join('')}</tr></thead><tbody>` +
    (d.sensors.filter(s => s.n_temp > 0 || s.n_nights > 0).map(s => `<tr>${room(s)}<td class="text-end">${whole(s.n_temp)}</td><td class="text-end">${conn(s.temp_drop, '−')}</td>
      <td class="text-end">${s.temp_recovers == null ? '–' : `${s.temp_recovers >= 0 ? '+' : '−'}${num(Math.abs(s.temp_recovers))}`}</td><td class="text-end">${whole(s.n_nights)}</td>
      <td class="text-end">${s.night_drop == null ? '–' : `${s.night_drop > 0 ? '−' : '+'}${num(Math.abs(s.night_drop))}`}</td><td class="text-end">${value(s.night_outdoor, ' °C')}</td></tr>`).join('') || empty(7)) + '</tbody>';
}
