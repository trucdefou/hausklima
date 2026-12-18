// Power (Zigbee smart plugs)

const PLUG_STALE_MS = 30 * 6e4;   // same as PLUG_VALID_MINUTES in the backend
const colorPlug = {};             // plug -> colour
const powerDraws = {};            // tab -> arguments of its last drawPower()
const fmtWatts = v => `${num(v, v != null && Math.abs(v) < 100 ? 1 : 0)} W`;
const fmtKwh = v => `${num(v, 2)} kWh`;
const fmtCost = v => v == null ? '' : `${num(v, 2)} €`;   // the server applies the price of each day
// The same, counting to the new value when it changes (counters.js); key names the value on the page
const countWatts = (key, v) => `${count(key, v, v != null && Math.abs(v) < 100 ? 1 : 0)} W`;
const plugStale = p => p.connection === 'offline' || !p.last_reading || Date.now() - new Date(p.last_reading) > PLUG_STALE_MS;

function plugCard(p) {
  const stale = plugStale(p);
  const status = stale ? noSignalBadge()
    : p.state ? `<span class="badge ${p.state === 'ON' ? 'text-bg-success' : 'text-bg-secondary'}">${t(p.state === 'ON' ? 'power.on' : 'power.off')}</span>` : '';
  const energy = ['today', 'yesterday', 'month'].map(k =>
    `<div class="col"><div class="text-body-secondary">${t('power.' + k)}</div><div class="fw-semibold tabular">${count(`plug-kwh-${k}-${p.id}`, p['energy_' + k], 2)} kWh</div><div class="tabular">${p['cost_' + k] == null ? '' : `${count(`plug-cost-${k}-${p.id}`, p['cost_' + k], 2)} €`}</div></div>`).join('');
  return `<div class="col"><div class="card h-100 card-room" style="border-top-color:${colorPlug[p.id]}">
    <div class="card-body d-flex flex-column">
      <div class="d-flex align-items-center flex-wrap gap-2 fw-semibold"><i class="cil-bolt"></i><span class="text-truncate">${esc(p.name)}</span><span class="ms-auto">${status}</span></div>
      <div class="temp-large my-2${stale ? ' text-body-secondary' : ''}">${countWatts('plug-w-' + p.id, p.power)}</div>
      <div class="small text-body-secondary tabular">${num(p.voltage, 0)} V · ${num(p.current, 2)} A</div>
      <div class="small text-body-secondary">${p.last_reading ? t('last_reading', { h: ago(p.last_reading) }) : t('no_readings')}</div>
      ${p.room ? `<div class="small text-body-secondary mt-1"><i class="cil-location-pin"></i> ${esc(nameOf(p.room))}</div>` : ''}
      <div class="row g-2 small mt-auto pt-3">${energy}</div>
      ${state.has_tariff ? '' : `<a class="small mt-2" href="#settings/tariff">${t('power.set_price')}</a>`}
    </div></div></div>`;
}

function renderPlugCards() {
  $('#pw-cards').innerHTML = state.plugs.map(plugCard).join('');
  $('#pw-empty').hidden = state.plugs.length > 0;
  const sel = $('#pw-plug'), current = sel.value;
  sel.innerHTML = optionList(state.plugs, p => p.name, t('power.all'));
  sel.value = state.plugs.some(p => p.id === current) ? current : '';
}

// Dashboard: power of the last 24 hours and consumption of the last 30 days
async function loadPowerPanel() {
  const end = Date.now(), dayStart = end - DAY, first = new Date(end - 29 * DAY);
  first.setHours(0, 0, 0, 0);
  try {
    const data = await api('/api/power_readings?' + new URLSearchParams({ since: isoLocal(first) }));
    const time = data.columns.indexOf('timestamp'), from = isoLocal(new Date(dayStart));
    drawPower('power', { ...data, rows: data.rows.filter(r => r[time] >= from) },
      ['chart-power-day', [dayStart, end]], ['chart-energy-month', [first.getTime(), end]]);
  } catch (err) { toast(err.message); }
}

async function loadPowerHistory() {
  syncPreset('pw');
  const p = paramsRange('#pw-since', '#pw-until');
  if ($('#pw-plug').value) p.set('sensors', $('#pw-plug').value);
  $('#pw-download').href = '/api/power_readings.csv?' + p + '&lang=' + lang;
  try {
    const data = await api('/api/power_readings?' + p), range = inputRange('#pw-since', '#pw-until', 7);
    drawPower('powerhistory', data, ['chart-power-history', range], ['chart-energy-history', range]);
  } catch (err) { toast(err.message); }
}

// Energy and cost under each tariff, newest first; with several plugs, one line for each below the total
async function loadPowerPeriods() {
  let rows;
  try { rows = await api('/api/tariffs?lang=' + lang); } catch (err) { return toast(err.message); }
  const today = dateInput(new Date()), withFee = !!state.include_monthly_fee;
  document.querySelectorAll('.pw-fee-col').forEach(el => el.hidden = !withFee);
  $('#pw-cost-head').textContent = t(withFee ? 'power.energy_cost' : 'power.cost');
  const cells = (r, days) => `<td class="text-end">${days || ''}</td><td class="text-end">${num(r.kwh, 2)}</td>`;
  $('#pw-periods').innerHTML = rows.length ? rows.reverse().map(r => {
    const status = r.valid_from > today ? ['secondary', 'power.upcoming'] : !r.valid_until || r.valid_until >= today ? ['success', 'power.in_effect'] : null;
    const perDay = kwh => r.days ? num(kwh / r.days, 2) : '–';
    return `<tr class="fw-semibold"><td>${r.name ? `${esc(r.name)} ` : ''}${status ? `<span class="badge text-bg-${status[0]}">${t(status[1])}</span>` : ''}
        <div class="small fw-normal text-body-secondary">${fmtDay(r.valid_from)} – ${esc(tariffEnd(r))}</div></td>
      <td class="text-end">${priceText(r.price_kwh)}</td>${cells(r, String(r.days))}<td class="text-end">${perDay(r.kwh)}</td><td class="text-end">${fmtCost(r.cost)}</td>${withFee ? `<td class="text-end">${fmtCost(r.fee)}</td><td class="text-end">${fmtCost(r.total)}</td>` : ''}</tr>`
      + (r.plugs.length > 1 ? r.plugs.map(p => `<tr class="small text-body-secondary"><td class="ps-4"><span class="point" style="background:${colorPlug[p.id] || '#999'}"></span> ${esc(p.name)}</td>
        <td></td>${cells(p)}<td class="text-end">${perDay(p.kwh)}</td><td class="text-end">${fmtCost(p.cost)}</td>${withFee ? '<td></td><td></td>' : ''}</tr>`).join('') : '');
  }).join('') : `<tr><td colspan="${withFee ? 8 : 6}" class="text-body-secondary">${t('power.no_tariffs')}</td></tr>`;
}

function redrawPower() {
  const last = powerDraws[currentTab()];
  if (last) drawPower(currentTab(), ...last);
}

// A line chart of the power and a bar chart of the energy per day (per month in long ranges), one colour per plug
function drawPower(tab, data, [powerId, powerRange], [energyId, energyRange]) {
  powerDraws[tab] = [data, [powerId, powerRange], [energyId, energyRange]];
  const theme = chartTheme(), col = Object.fromEntries(data.columns.map((c, i) => [c, i]));
  const style = id => ({ label: nameOf(id), borderColor: colorPlug[id] || '#999', backgroundColor: colorPlug[id] || '#999' });
  const series = {};
  for (const r of data.rows) {
    if (r[col.power] != null) (series[r[col.plug]] ??= []).push({ x: new Date(r[col.timestamp]).getTime(), y: r[col.power], max: r[col.power_max] });
  }
  renderChart(powerId, 'line', { datasets: Object.keys(series).map(id => ({
    ...style(id), data: series[id], borderWidth: 2, borderJoinStyle: 'round', pointRadius: 0, pointHoverRadius: 3,
  })) }, {
    parsing: false, normalized: true,
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    scales: { x: timeAxis(theme, ...powerRange), y: valueAxis(theme, null, { suggestedMax: 10, ticks: { callback: v => `${num(v, 0)} W` } }) },
    plugins: {
      decimation: { enabled: true, algorithm: 'lttb' },
      legend: { labels: lineLegend(theme) },
      tooltip: { callbacks: { title: tooltipTimeTitle, label: it => `${it.dataset.label}: ${fmtWatts(it.parsed.y)}`
        + (it.raw.max > it.parsed.y ? ` (${t('power.peak', { v: fmtWatts(it.raw.max) })})` : '') } },
      zoom: {
        limits: { x: { min: powerRange[0], max: powerRange[1], minRange: 15 * 6e4 } },
        pan: { enabled: true, mode: 'x' }, zoom: zoomGestures('x'),
      },
    },
  });

  const { daily, buckets, labels } = timeBuckets(...energyRange);
  const totals = {}, costs = {};
  for (const [day, id, kwh, cost] of data.daily) {
    const at = new Date(day + 'T12:00:00'), length = daily ? 10 : 7;
    const i = buckets.findIndex(([a]) => dateInput(new Date(a)).slice(0, length) === dateInput(at).slice(0, length));
    if (i < 0) continue;
    (totals[id] ??= buckets.map(() => 0))[i] += kwh;
    costs[id] ??= buckets.map(() => null);
    if (cost != null) costs[id][i] += cost;
  }
  renderChart(energyId, 'bar', {
    labels,
    datasets: Object.keys(totals).map(id => ({ ...style(id), stack: 'energy', data: totals[id], costs: costs[id] })),
  }, {
    scales: {
      x: categoryAxis(theme, { maxRotation: 0, autoSkip: true }),
      y: valueAxis(theme, null, { stacked: true, suggestedMax: 0.1, ticks: { callback: v => fmtKwh(v) } }),
    },
    plugins: {
      legend: { labels: barLegend(theme) },
      tooltip: { callbacks: { label: it => `${it.dataset.label}: ${[fmtKwh(it.parsed.y), fmtCost(it.dataset.costs[it.dataIndex])].filter(Boolean).join(' · ')}` } },
    },
  });
}
