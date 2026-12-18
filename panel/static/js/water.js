// Hot and cold water

let waterHome = null, waterBenchmarks = {};
// Household and Warmwasserspiegel tables, to rate the consumption
async function loadWaterReference() {
  const [d, cfg] = await Promise.all([api('/api/home'), api('/api/config')]);
  waterHome = d.home;
  waterBenchmarks = cfg.water_benchmarks;
}
// Data tab: counters, new readings and history
async function showWater() {
  try { await loadMeters(); } catch (err) { return toast(err.message); }
  renderWater();
}

const BENCHMARK_COLORS = ['#4faa4c', '#9ccb7e', '#f59500', '#e04545'];
const MIN_ESTIMATE_DAYS = 30;

// Average with the readings since the move-in, optionally within a range. Less than a day of data is not enough to extrapolate.
function waterAverage(m, since = -Infinity, until = Infinity) {
  const s = cumulativeSeries(m.id);
  if (s.length < 2) return null;
  const move_in = state.move_in_date ? new Date(state.move_in_date + 'T00:00:00').getTime() : 0;
  const start = Math.max(s[0].x, move_in, since), end_at = Math.min(s[s.length - 1].x, until), days = (end_at - start) / DAY;
  return days >= 1 ? { days, perDay: (cumEn(s, end_at) - cumEn(s, start)) / days } : null;
}

// Table matching a year: the most recent one not later than it; if none, the oldest
function benchmarkOfYear(year) {
  const years = Object.keys(waterBenchmarks).map(Number).sort((a, b) => a - b);
  const selected = years.filter(a => a <= year).pop() ?? years[0];
  return selected == null ? null : { year: selected, table: waterBenchmarks[selected] };
}

// Limits for this household in a year, or null if the number of people is missing or exceeds the 5 in the table
function waterBenchmarkLimits(year = new Date().getFullYear()) {
  const people = waterHome?.people, e = benchmarkOfYear(year);
  return people && e ? e.table[waterHome.is_apartment ? 'apartment' : 'house']?.[people - 1] || null : null;
}

const categoryBenchmark = (m3, limits) => { const i = limits.findIndex(l => m3 <= l); return i < 0 ? 3 : i; };

// Row with the category of each period: its average scaled to a year, against the table of the year containing most of the period.
// It always rates the whole household (`data` = every hot water counter); `filtered` says the rows above are not exactly those counters.
function htmlCategoriesPeriods(data, people, filtered = false) {
  if (!data.length || !data.every(x => inLiters(x.m))) return '';
  const cells = people.map(p => {
    const [start, end_at] = periodLimits(p), year = new Date((start + end_at) / 2).getFullYear(), limits = waterBenchmarkLimits(year);
    const avgs = data.map(x => waterAverage(x.m, start, end_at));
    if (!limits || avgs.some(x => !x)) return '<td class="text-end text-body-secondary">–</td>';
    const m3 = avgs.reduce((s, x) => s + x.perDay, 0) * 365, cat = categoryBenchmark(m3, limits);
    const approx = Math.min(...avgs.map(x => x.days)) < MIN_ESTIMATE_DAYS ? '≈ ' : '';
    return `<td class="text-end"><span class="badge" style="background:${BENCHMARK_COLORS[cat]};color:#10242c">${'ABCD'[cat]}</span> ${approx}${fmtValue(m3, 1)} m³<div class="small text-body-secondary">${t('water.table_year', { v: benchmarkOfYear(year).year })}</div></td>`;
  });
  return cells.some(c => c.includes('badge')) ? `<tr><td>${t(filtered ? 'water.category_household' : 'water.category_period')}</td>${cells.join('')}</tr>` : '';
}

function htmlComparisonWater(m3) {
  const apt = !!waterHome?.is_apartment, people = waterHome?.people, limits = waterBenchmarkLimits();
  if (!limits) return summaryCard(t('water.comparison'), '–', t(people ? 'water.no_reference' : 'water.missing_people'), 'var(--cui-secondary)');
  const cat = categoryBenchmark(m3, limits);
  const scale = `A ≤ ${fmtValue(limits[0], 1)} · B ≤ ${fmtValue(limits[1], 1)} · C ≤ ${fmtValue(limits[2], 1)} · D > ${fmtValue(limits[2], 1)} m³`;
  return summaryCard(t('water.comparison'), `${'ABCD'[cat]} · ${t('water.cat_' + cat)}`,
    `${t('water.ref', { kind: t(apt ? 'water.apt' : 'water.house'), n: people })}<br>${scale}`, BENCHMARK_COLORS[cat]);
}

// Reference table of the own home kind, next to the counter cards (on the phone, below)
function htmlTableBenchmarkWater() {
  const apt = !!waterHome?.is_apartment, benchmark = benchmarkOfYear(new Date().getFullYear()), rows = benchmark?.table[apt ? 'apartment' : 'house'];
  if (!rows) return '';
  const cab = [...'ABCD'].map((c, i) => `<th class="text-end" style="background:${BENCHMARK_COLORS[i]} !important;color:#10242c !important">${c}</th>`).join('');
  return `<div class="col"><div class="card h-100">
    <div class="card-header"><strong>Warmwasserspiegel ${benchmark.year}</strong> <span class="small text-body-secondary">· ${t(apt ? 'water.apt' : 'water.house')} · ${t('water.m3_year')}</span></div>
    <div class="table-responsive"><table class="table table-sm align-middle mb-0 tabular"><thead><tr><th>${t('water.people_col')}</th>${cab}</tr></thead><tbody>` +
    rows.map((f, i) => `<tr class="${waterHome?.people === i + 1 ? 'table-active fw-semibold' : ''}"><th scope="row" class="fw-normal">${i + 1}</th>` +
      f.map(v => `<td class="text-end text-nowrap">≤ ${fmtValue(v, 1)}</td>`).join('') + `<td class="text-end text-nowrap">&gt; ${fmtValue(f[2], 1)}</td></tr>`).join('') +
    '</tbody></table></div></div></div>';
}

function renderWaterEstimate() {
  const rows = waterMeters.filter(isHotWater).map(m => ({ m, avg: waterAverage(m) }));
  // The household total only applies if all counters have data and are in m³
  const summable = rows.length > 0 && rows.every(x => x.avg && inLiters(x.m));
  let html = '';
  if (summable) {
    const perDay = rows.reduce((s, x) => s + x.avg.perDay, 0), m3 = perDay * 365;
    const days = Math.min(...rows.map(x => x.avg.days));
    // Reference: the category B ("mittel") limit of the table
    const limitB = waterBenchmarkLimits()?.[1];
    const refDay = limitB ? `<br>${t('water.ref_day', { v: fmtValue(limitB * 1000 / 365, 0) })}` : '';
    const refYear = limitB ? `<br>${t('water.ref_year', { v: fmtValue(limitB, 1) })}` : '';
    html += summaryCard(t('water.average_day'), fmtConsumption(perDay, rows[0].m),
      t(days < MIN_ESTIMATE_DAYS ? 'water.base_short' : 'water.base', { n: Math.round(days) }) + refDay, 'var(--cui-primary)');
    html += summaryCard(t('water.estimate_annual'), `${fmtValue(m3, 1)} m³`, t('water.annual_calculation') + refYear, 'var(--cui-primary)');
    html += htmlComparisonWater(m3);
  }
  if (rows.length > 1 || !summable) {
    html += rows.map(({ m, avg }) => avg
      ? summaryCard(esc(m.name), t('water.per_year', { v: `${fmtValue(avg.perDay * 365, 1)} ${esc(unitOf(m))}` }), t('water.per_day', { v: fmtConsumption(avg.perDay, m) }), colorMeter[m.id])
      : summaryCard(esc(m.name), '–', t('water.missing_readings'), colorMeter[m.id])).join('');
  }
  if (rows.length) html += `<div class="col-12"><p class="small text-body-secondary mb-0">${t('water.note_estimate')}</p></div>`;
  $('#ag-estimate').innerHTML = html;
}

// Energy tab, hot water view: estimate, filtered consumption and billing periods
function renderWaterAnalysis() {
  renderWaterEstimate();
  $('#ag-benchmark').innerHTML = waterMeters.some(isHotWater) ? htmlTableBenchmarkWater() : '';
  const sel = renderEnergyFilters(waterMeters);
  const csv = paramsRange('#en-since', '#en-until');
  csv.set('kind', 'hot_water,cold_water');
  if (sel) csv.set('meter', sel);
  $('#en-download').href = '/api/consumption.csv?' + csv + '&lang=' + lang;

  const [d, h] = inputRange('#en-since', '#en-until', 30);
  // The billing period category rates the whole household's hot water, so it uses every hot water counter
  const all = waterMeters.map(m => meterConsumption(m, d, h));
  const allHot = all.filter(x => isHotWater(x.m));
  const data = all.filter(x => !sel || x.m.id === sel);

  // Summary
  let html = waterMeters.length ? '' : `<div class="col-12"><div class="card"><div class="card-body text-body-secondary">${t('energy.no_water')}</div></div></div>`;
  if (data.length > 1 && data.every(x => inLiters(x.m))) {
    const total = data.reduce((s, x) => s + x.consumption, 0), dayTotal = data.reduce((s, x) => s + (x.perDay || 0), 0);
    html += summaryCard(t('consumption.total_all'), fmtConsumption(total, data[0].m), avgText(dayTotal, v => fmtConsumption(v, data[0].m)), 'var(--cui-primary)');
  }
  html += data.map(x => summaryCard(esc(x.m.name), fmtConsumption(x.consumption, x.m),
    x.perDay == null ? t('water.in_period') : avgText(x.perDay, v => fmtConsumption(v, x.m)), colorMeter[x.m.id])).join('');
  $('#ag-summary').innerHTML = html;

  // Bars per day or per month
  const theme = chartTheme();
  const { daily, buckets, labels } = timeBuckets(d, h);
  $('#ag-bars-title').textContent = t(daily ? 'consumption.bars_day' : 'consumption.bars_month');
  const factor = m => inLiters(m) ? 1000 : 1;
  renderChart('chart-water', 'bar', {
    labels,
    datasets: data.map(x => ({
      label: `${x.m.name} (${inLiters(x.m) ? 'L' : unitOf(x.m)})`, backgroundColor: colorMeter[x.m.id], stack: 'water',
      data: buckets.map(([a, b]) => consumptionBetween(x.s, a, b) * factor(x.m)),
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

  // Consumption per billing period
  const today = Date.now();
  const people = periods.filter(p => p.start_at <= dateInput(new Date()));
  $('#ag-period-card').hidden = !people.length || !waterMeters.length;
  if (!$('#ag-period-card').hidden) {
    $('#ag-period').innerHTML = `<thead><tr><th>${t('water.counter')}</th>${people.map(p => `<th class="text-end">${esc(p.name)}${badgePeriodMoveIn(p)}${periodLimits(p)[1] >= today ? ` <span class="badge text-bg-info">${t('period.state_progress')}</span>` : ''}</th>`).join('')}</tr></thead><tbody>` +
      data.map(x => `<tr><td>${dotted(meterPoint(x.m.id), esc(x.m.name))}</td>` + people.map(p => {
        const [start, end_at] = periodLimits(p);
        if (!x.s.length || x.s[x.s.length - 1].x < start || x.s[0].x > end_at) return '<td class="text-end text-body-secondary">–</td>';
        const incomplete = end_at < today && x.s[x.s.length - 1].x < end_at;
        return `<td class="text-end ${incomplete ? 'fst-italic text-body-secondary' : 'fw-semibold'}">${fmtConsumption(cumEn(x.s, end_at) - cumEn(x.s, start), x.m)}${incomplete ? ` <span class="badge text-bg-warning">${t('period.incomplete')}</span>` : ''}</td>`;
      }).join('') + '</tr>').join('') + htmlCategoriesPeriods(allHot, people, data.length !== allHot.length || data.some(x => !isHotWater(x.m))) + '</tbody>';
  }
}

// Data tab: counter cards with the new reading form, and the reading history
function renderWater() {
  const nowLocal = isoLocal(new Date()).slice(0, 16);
  $('#ag-cards').innerHTML = waterMeters.length ? waterMeters.map(m => htmlCardMeter(m, nowLocal)).join('')
    : `<div class="col-12 w-100"><div class="card"><div class="card-body text-body-secondary">${t('water.none')}</div></div></div>`;
  if (waterForm.editing) waterForm.showTexts();

  // History
  const rows = waterReadings.slice().sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  $('#ag-table').innerHTML = `<thead><tr><th>${t('water.counter')}</th><th>${t('timestamp')}</th><th class="text-end">${t('meter.reading')}</th>
    <th class="text-end">${t('meter.consumption')}</th><th class="text-end">${t('meter.days')}</th><th class="text-end">${t('water.liters_day')}</th><th></th></tr></thead><tbody>` +
    (rows.length ? rows.map(l => { const m = meterById(l.meter); return `<tr class="${l.before_move_in || l.virtual ? 'text-body-secondary' : ''}">
      <td><span class="d-inline-flex align-items-center gap-2">${meterPoint(l.meter)}${l.virtual ? `<em>${esc(m?.name)} · ${esc(virtualLabel(l))}</em>` : esc(m?.name)}</span></td>
      <td>${fmtDateTime(l.timestamp)}</td>
      <td class="text-end">${l.value == null ? '–' : fmtValue(l.value)} <span class="small text-body-secondary">${esc(unitOf(m))}</span></td>
      <td class="text-end">${l.consumption == null ? (l.kind === 'entry' || l.virtual ? '' : `<span class="small text-body-secondary">${t('meter.first')}</span>`) : struckConsumption(l, fmtConsumption(l.consumption, m))}${badgeReset(l)}${badgeMoveIn(l)}</td>
      <td class="text-end">${l.days == null ? '–' : num(l.days, 1)}</td>
      <td class="text-end">${l.consumption != null && l.days && !l.before_move_in ? (inLiters(m) ? fmtValue(l.consumption * 1000 / l.days, 0) : fmtValue(l.consumption / l.days, 3)) : '–'}</td>
      <td class="text-end text-nowrap">${l.virtual ? `<span class="badge text-bg-light border">${t('meter.calculated')}</span>` : `
        ${editButton('edit-reading', l.id, 'py-0')}
        ${deleteButton('delete-reading', l.id, 'py-0')}`}
      </td></tr>`; }).join('') : emptyRow(7)) + '</tbody>';
  paginateTable('#ag-table');
}

const waterForm = editForm('ag', {
  url: '/api/meters', texts: 'water', messages: 'meter', after: () => showWater(),
  read: () => ({ name: $('#ag-name').value, unit: $('#ag-unit').value.trim() || 'm³', kind: $('#ag-kind').value }),
  fill(m) {
    $('#ag-name').value = m?.name || '';
    $('#ag-unit').value = m?.unit || '';
    $('#ag-kind').value = m?.kind || 'hot_water';
  },
});
// The form of a water meter stays folded away until "New meter" or the pencil of a meter opens it; saving or
// cancelling folds it again, as the form of a species does
function showWaterForm(open) {
  const panel = $('#ag-panel'), shown = !panel.hidden && panel.dataset.closing !== '1';
  $('#ag-new').setAttribute('aria-expanded', open);
  if (open !== shown) roller(panel, open);
  if (open) {
    panel.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    $('#ag-name').focus({ preventScroll: true });
  }
}
{
  const open = waterForm.open;
  waterForm.open = item => { open(item); if (item) showWaterForm(true); };
  waterForm.clear = () => { open(); showWaterForm(false); };
}
$('#ag-new').addEventListener('click', () => { waterForm.clear(); $('#ag-cancel').hidden = false; showWaterForm(true); });
$('#ag-cancel').addEventListener('click', () => showWaterForm(false));
