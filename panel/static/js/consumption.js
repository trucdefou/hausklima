// Heating consumption: totals, comparison with other periods and projection

// Cumulative value of a meter at any instant, interpolating linearly between readings
// (so the consumption between two readings is spread evenly over those days).
function cumulativeSeries(id) {
  const series = allReadings.filter(l => l.meter === id).map(l => ({ x: new Date(l.timestamp).getTime(), a: l.cumulative }));
  series.byCold = !isWater(meterById(id));
  return series;
}

// Accumulated degree days: a day adds what it lacks to reach the base temperature (a warm day adds 0).
// Between two readings, heating consumption is split in proportion to them. Hot water does not depend on the cold.
const HDD_BASE_TEMP = 15, WEATHER_TOLERANCE_DAYS = 7;
let degreeDays = null;
function prepareDegreeDays(rows) {
  degreeDays = null;
  if (!rows.length) return;
  const byDate = new Map(rows), values = rows.map(([, temp]) => Math.max(0, HDD_BASE_TEMP - temp));
  const media = values.reduce((a, b) => a + b, 0) / values.length;
  const start = new Date(rows[0][0] + 'T00:00:00'), end_at = new Date(rows[rows.length - 1][0] + 'T00:00:00');
  const cum = [0];
  for (const c = new Date(start); c <= end_at; c.setDate(c.getDate() + 1)) {
    const temp = byDate.get(dateInput(c));
    cum.push(cum[cum.length - 1] + (temp == null ? media : Math.max(0, HDD_BASE_TEMP - temp)));
  }
  degreeDays = { start: start.getTime(), end_at: end_at.getTime() + DAY, cum };
}
function degreesUntil(x) {
  const pos = Math.min(Math.max((x - degreeDays.start) / DAY, 0), degreeDays.cum.length - 1), i = Math.floor(pos);
  const sig = degreeDays.cum[Math.min(i + 1, degreeDays.cum.length - 1)];
  return degreeDays.cum[i] + (sig - degreeDays.cum[i]) * (pos - i);
}
function splitByCold(series, since, until) {
  return !!(series.byCold && degreeDays && since >= degreeDays.start && until <= degreeDays.end_at + WEATHER_TOLERANCE_DAYS * DAY);
}
function cumEn(series, x) {
  if (!series.length || x <= series[0].x) return 0;
  const last = series[series.length - 1];
  if (x >= last.x) return last.a;
  let i = 0;
  while (series[i + 1].x <= x) i++;
  const p = series[i], q = series[i + 1];
  if (splitByCold(series, p.x, q.x)) {
    const gp = degreesUntil(p.x), gq = degreesUntil(q.x);
    if (gq > gp) return p.a + (q.a - p.a) * (degreesUntil(x) - gp) / (gq - gp);
  }
  return p.a + (q.a - p.a) * (x - p.x) / (q.x - p.x);
}

// Comparison period: the same dates one year earlier. Heating depends on the season, and a period in progress
// is compared only against the same stretch of the previous one.
const oneYearBefore = x => { const f = new Date(x); f.setFullYear(f.getFullYear() - 1); return f.getTime(); };
// With readings far apart, the value on an intermediate date was not measured: it is an estimate
const NEARBY_READING_DAYS = 45;
function estimatedDate(s, x) {
  const i = s.findIndex(p => p.x >= x);
  return i > 0 && s[i].x !== x && s[i].x - s[i - 1].x > NEARBY_READING_DAYS * DAY;
}
// Consumption of a meter in the previous period. 'partial': missing data (it started later, or is from before the move-in).
// 'byCold': no readings near the cutoff and the segment was estimated from each day's cold.
// 'estimated': no weather data either, so the same stretch cannot be known and 'full' is given as a reference.
function prevConsumption(s, d, h, hPeriod) {
  if (s.length < 2) return null;
  const end_at = Math.min(h, s[s.length - 1].x);
  if (end_at <= d) return null;
  const start = oneYearBefore(d), endPrev = oneYearBefore(end_at);
  if (endPrev <= s[0].x) return null;
  const move_in = state.move_in_date ? new Date(state.move_in_date + 'T00:00:00').getTime() : 0;
  const far = estimatedDate(s, start) || estimatedDate(s, endPrev), byCold = far && splitByCold(s, start, endPrev);
  // "Total": the full billing period, even if the filter covers only part of it
  const period = periods.map(periodLimits).find(([a, b]) => a <= start && start <= b);
  const [startTotal, endTotal] = period || [start, oneYearBefore(hPeriod)];
  return { value: cumEn(s, endPrev) - cumEn(s, start), until: endPrev, partial: s[0].x > start || move_in > start,
           byCold, estimated: far && !byCold,
           full: cumEn(s, endTotal) - cumEn(s, startTotal) };
}
const helpIcon = text => `<i class="cil-info ms-1 text-body-secondary" role="img" tabindex="0" title="${esc(text)}" aria-label="${esc(text)}"></i>`;
const consumptionRow = (label, value) => `<div class="d-flex flex-wrap justify-content-between column-gap-2"><span class="text-nowrap">${esc(label)}</span><span class="tabular ms-auto text-end">${value}</span></div>`;
const helpProjection = f => f ? t('period.proj_cold', { c: fmtValue(f.consumed, 0), r: fmtValue(f.pace, 3), g: fmtValue(f.restDegrees, 0), p: fmtValue(f.total, 0) }) : t('period.proj_calculation');
const htmlProjection = (value, help) => `<div class="small text-body-secondary mt-1">${consumptionRow(t('consumption.projection'), `≈ ${fmtValue(value, 0)}${helpIcon(help)}`)}</div>`;
function htmlComparison(current, prev) {
  const row = consumptionRow;
  const block = rows => `<div class="small text-body-secondary mt-2 pt-2 border-top"><div class="fw-semibold">${esc(t('consumption.prev_period'))}</div>${rows}</div>`;
  if (!prev) return block(row(t('consumption.total_all'), '–'));
  const total = suffix => row(t('consumption.total_all'), `${prev.partial ? '≈ ' : ''}${fmtValue(prev.full, 0)}${suffix}`);
  if (prev.estimated) return block(total(helpIcon(t('consumption.estimated_help'))));
  const diff = prev.value > 0 && !prev.partial ? (current - prev.value) / prev.value * 100 : null;
  const cls = diff == null || Math.abs(diff) < 1 ? 'text-body-secondary' : diff > 0 ? 'text-danger' : 'text-success';
  const approx = prev.partial || prev.byCold ? '≈ ' : '';
  const pct = diff == null ? '' : ` <span class="fw-semibold text-nowrap ${cls}">${diff > 0 ? '+' : diff < 0 ? '−' : ''}${num(Math.abs(diff), 0)} %</span>`;
  const help = prev.partial ? 'consumption.partial' : prev.byCold ? 'consumption.cold_help' : '';
  const extra = pct + (help ? helpIcon(t(help)) : '');
  // In a closed period "to date" and "total" are the same value: a single row
  if (Math.abs(prev.full - prev.value) < 0.5) return block(total(extra));
  return block(row(t('consumption.to_date'), `<span class="text-nowrap">${approx}${fmtValue(prev.value, 0)}</span>${extra}`) + total(''));
}

const periodLimits = p => [new Date(p.start_at + 'T00:00:00').getTime(), new Date(p.end_at + 'T23:59:59').getTime()];
// Period in which the move-in happened: only counts from that day
const badgePeriodMoveIn = p => state.move_in_date && p.start_at < state.move_in_date && state.move_in_date <= p.end_at
  ? ` <span class="badge text-bg-light border" title="${esc(t('movein.before_help'))}">${t('movein.since')}</span>` : '';

function renderConsumption() {
  const sel = renderEnergyFilters(meters);
  const csv = paramsRange('#en-since', '#en-until');
  csv.set('kind', 'heating');
  if (sel) csv.set('meter', sel);
  $('#en-download').href = '/api/consumption.csv?' + csv + '&lang=' + lang;

  const [d, h] = inputRange('#en-since', '#en-until', 365);
  const items = meters.filter(m => !sel || m.id === sel);
  const hPeriod = $('#en-until').value ? new Date($('#en-until').value + 'T23:59:59').getTime() : h;
  // The projection to closing only makes sense if the filter starts at the beginning of the period in progress
  const periodInProgress = periods.map(periodLimits).find(([a, b]) => a === d && b >= Date.now());
  const data = items.map(m => {
    const x = meterConsumption(m, d, h), s = x.s;
    return { ...x, prev: prevConsumption(s, d, h, hPeriod),
             projection: periodInProgress ? calculateProjection(s, periodInProgress[0], periodInProgress[1], cumEn(s, periodInProgress[1]) - cumEn(s, periodInProgress[0]), Date.now()) : null };
  });

  // Summary
  const widget = (title, value, unit, sub1, sub2, color, comparison, projection = '') => `<div class="col-6 col-lg-3"><div class="card h-100" style="border-top:3px solid ${color}">
    <div class="card-body py-3"><div class="small text-body-secondary text-truncate">${title}</div>
    <div class="fs-4 fw-semibold tabular">${value} <span class="fs-6 fw-normal text-body-secondary">${esc(unit)}</span></div>
    ${sub1 ? `<div class="small text-body-secondary">${sub1}</div>` : ''}${sub2 ? `<div class="small text-body-secondary">${sub2}</div>` : ''}${projection}${comparison}</div></div></div>`;
  let html = '';
  const units = new Set(items.map(unitOf));
  if (data.length > 1 && units.size === 1) {
    const total = data.reduce((s, x) => s + x.consumption, 0);
    const withPrev = data.filter(x => x.prev);
    const prevTotal = withPrev.length ? { value: withPrev.reduce((s, x) => s + x.prev.value, 0),
      full: withPrev.reduce((s, x) => s + x.prev.full, 0), estimated: withPrev.some(x => x.prev.estimated),
      byCold: withPrev.some(x => x.prev.byCold),
      partial: withPrev.length < data.length || withPrev.some(x => x.prev.partial) } : null;
    const withAvg = data.filter(x => x.perDay != null);
    html += widget(t('consumption.total_all'), fmtValue(total, 2), [...units][0],
      withAvg.length ? avgText(withAvg.reduce((s, x) => s + x.perDay, 0), v => fmtValue(v, 2)) : '', '', 'var(--cui-primary)',
      htmlComparison(total, prevTotal),
      data.every(x => x.projection?.proj != null) ? htmlProjection(data.reduce((s, x) => s + x.projection.proj, 0), t('consumption.proj_total_help')) : '');
  }
  html += data.map(x => widget(esc(x.m.name), fmtValue(x.consumption, 2), unitOf(x.m),
    x.perDay == null ? '' : avgText(x.perDay, v => fmtValue(v, 2)),
    '', colorMeter[x.m.id], htmlComparison(x.consumption, x.prev),
    x.projection?.proj != null ? htmlProjection(x.projection.proj, helpProjection(x.projection.cold)) : '')).join('');
  $('#cs-summary').innerHTML = meters.length ? html : `<div class="col-12"><div class="card"><div class="card-body text-body-secondary">${t('consumption.no_meters')}</div></div></div>`;

  const theme = chartTheme();

  // Chart: cumulative consumption within the period (starts at 0 at the beginning of the period)
  const lines = data.filter(x => x.s.length > 1).map(x => {
    const base = cumEn(x.s, d);
    const start = Math.max(d, x.s[0].x), end_at = Math.min(h, x.s[x.s.length - 1].x);
    if (end_at <= start) return null;
    const pts = [{ x: start, y: cumEn(x.s, start) - base },
      ...x.s.filter(p => p.x > start && p.x < end_at).map(p => ({ x: p.x, y: p.a - base })),
      { x: end_at, y: cumEn(x.s, end_at) - base }];
    return { label: `${x.m.name} (${unitOf(x.m)})`, data: pts, borderColor: colorMeter[x.m.id], backgroundColor: colorMeter[x.m.id],
             borderWidth: 2, pointRadius: 3, tension: 0 };
  }).filter(Boolean);
  renderChart('chart-cum', 'line', { datasets: lines }, {
    parsing: false,
    interaction: { mode: 'nearest', intersect: false },
    scales: { x: timeAxis(theme, d, h), y: valueAxis(theme, 2) },
    plugins: {
      legend: { labels: lineLegend(theme) },
      tooltip: { callbacks: { title: tooltipTimeTitle, label: it => `${it.dataset.label}: ${fmtValue(it.parsed.y, 2)}` } },
      zoom: { limits: { x: { min: d, max: h } }, pan: { enabled: true, mode: 'x' }, zoom: zoomGestures('x') },
    },
  });

  // Chart: consumption per day (short periods) or per month, split between readings
  const { daily, buckets, labels } = timeBuckets(d, h);
  $('#cs-bars-title').textContent = t(daily ? 'consumption.bars_day' : 'consumption.bars_month');
  const legendPrev = t('consumption.prev_period') + (data.some(x => x.prev?.estimated || x.prev?.byCold) ? ` (${t('consumption.estimated')})` : '');
  renderChart('chart-bars', 'bar', { labels, datasets: [
    ...data.map(x => ({
      label: `${x.m.name} (${unitOf(x.m)})`, backgroundColor: colorMeter[x.m.id], stack: 'consumption',
      data: buckets.map(([a, b]) => consumptionBetween(x.s, a, b)) })),
    // Same column one year earlier, lighter. Cut at the meter's last reading to compare the same stretch.
    ...data.filter(x => x.prev).map(x => {
      const last = x.s[x.s.length - 1].x;
      return { label: `${x.m.name} (${unitOf(x.m)}) · ${legendPrev}`, backgroundColor: `${colorMeter[x.m.id]}59`, stack: 'prev', prev: true,
        data: buckets.map(([a, b]) => a >= last ? 0 : consumptionBetween(x.s, oneYearBefore(a), oneYearBefore(Math.min(b, last)))) };
    }),
  ] }, {
    scales: {
      x: categoryAxis(theme, { maxRotation: 0, autoSkip: true }),
      y: valueAxis(theme, 2, { stacked: true }),
    },
    plugins: {
      legend: {
        labels: barLegend(theme, {
          // A single entry for all columns of the previous period
          generateLabels(chart) {
            const items = Chart.defaults.plugins.legend.labels.generateLabels(chart);
            const previous = items.filter(i => chart.data.datasets[i.datasetIndex].prev);
            if (!previous.length) return items;
            return [...items.filter(i => !chart.data.datasets[i.datasetIndex].prev),
              { ...previous[0], text: legendPrev, fillStyle: 'rgba(128,128,128,.35)', strokeStyle: 'transparent' }];
          } }),
        onClick(e, item, legend) {
          const chart = legend.chart, ds = chart.data.datasets[item.datasetIndex];
          const group = ds.prev ? chart.data.datasets.map((x, i) => x.prev ? i : -1).filter(i => i >= 0) : [item.datasetIndex];
          const visible = chart.isDatasetVisible(item.datasetIndex);
          group.forEach(i => chart.setDatasetVisibility(i, !visible));
          chart.update();
        },
      },
      tooltip: { callbacks: {
        // A light column is the same month one year earlier: its title says that month, not the one of the column
        title: its => {
          const it = its[0];
          if (!it?.dataset.prev) return it?.label;
          const a = oneYearBefore(buckets[it.dataIndex][0]);
          return daily ? fmtDayMonth(new Date(a)) + ' ' + new Date(a).getFullYear() : new Date(a).toLocaleDateString(lang, { month: 'short', year: 'numeric' });
        },
        label: it => `${it.dataset.label}: ${fmtValue(it.parsed.y, 2)}` } },
    },
  });

  renderComparison(items, theme);

  // Table of periods between readings touching the range
  const ids = new Set(items.map(m => m.id));
  const segments = meterReadings.filter(l => ids.has(l.meter) && l.consumption != null && l.kind !== 'period_start' && !l.before_move_in &&
    new Date(l.timestamp).getTime() >= d && new Date(l.since).getTime() <= h).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  $('#cs-table').innerHTML = `<thead><tr><th>${t('meter.meter')}</th><th>${t('since')}</th><th>${t('until')}</th><th class="text-end">${t('meter.days')}</th>
    <th class="text-end">${t('meter.consumption')}</th><th class="text-end">${t('consumption.avg_' + avgUnit())}</th><th class="text-end">${t('meter.cumulative')}</th></tr></thead><tbody>` +
    (segments.length ? segments.map(l => { const m = meterById(l.meter); return `<tr>
      <td><span class="d-inline-flex align-items-center gap-2">${meterPoint(l.meter)}${esc(m?.name)}${l.virtual ? ` <em class="small text-body-secondary">(${esc(virtualLabel(l))})</em>` : ''}</span></td>
      <td>${fmtDateTime(l.since)}</td><td>${fmtDateTime(l.timestamp)}</td>
      <td class="text-end">${num(l.days, 1)}</td>
      <td class="text-end">${fmtValue(l.consumption, 2)} <span class="small text-body-secondary">${esc(unitOf(m))}</span>${badgeReset(l)}</td>
      <td class="text-end">${l.days ? fmtValue(perAvgUnit(l.consumption / l.days), 2) : '–'}</td>
      <td class="text-end">${fmtValue(l.cumulative, 2)}</td></tr>`; }).join('')
    : emptyRow(7)) + '</tbody>';
  paginateTable('#cs-table');
}

// Consumption of each meter in each billing period
// Daily rate (unit/day) measured at instant t: only if surrounding readings are ≤ 62 days apart (otherwise the seasonality is not visible)
function rateEn(series, t) {
  for (let i = 0; i + 1 < series.length; i++) {
    const p = series[i], q = series[i + 1];
    if (t >= p.x && t < q.x) return q.x - p.x <= 62 * DAY ? (q.a - p.a) / ((q.x - p.x) / DAY) : null;
  }
  return null;
}
// Average of what was measured on that date (month/day) across all years with data before `limit`
function rateDate(series, date, limit) {
  const v = [];
  for (let y = new Date(series[0].x).getFullYear(); y <= new Date(limit).getFullYear(); y++) {
    const t = new Date(y, date.getMonth(), date.getDate(), 12).getTime();
    if (t >= series[0].x && t <= limit) { const r = rateEn(series, t); if (r != null) v.push(r); }
  }
  return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null;
}
// Expected consumption between `since` and `until` according to the seasonality measured with data before `limit`; null if there is hardly any comparable data
function ratesExpected(series, since, until, limit) {
  if (series.length < 2) return null;
  let total = 0, withDatum = 0, days = 0;
  const noData = [];
  for (let t = since; t < until; t += DAY) {
    const day = new Date(Math.min(t + DAY / 2, until)), fraction = Math.min(DAY, until - t) / DAY;
    days += fraction;
    let r = rateDate(series, day, limit);
    if (r == null) {   // date symmetric around January 15
      const doy = Math.round((new Date(day.getFullYear(), day.getMonth(), day.getDate()) - new Date(day.getFullYear(), 0, 1)) / DAY) + 1;
      let esp = 30 - doy; if (esp < 1) esp += 365;
      r = rateDate(series, new Date(day.getFullYear(), 0, esp), limit);
    }
    if (r == null) { noData.push(fraction); continue; }
    total += r * fraction; withDatum += fraction;
  }
  if (withDatum < days * 0.6) return null;
  return total + (noData.length ? total / withDatum * noData.reduce((x, y) => x + y, 0) : 0);
}

// Heating projection to closing: consumed + (consumption per degree day of this period) × (degree days of the same
// remaining dates, one year earlier). null if too little cold has accumulated to compute the pace or the weather for those dates is missing.
const MIN_PROJECTION_DEGREE_DAYS = 100;
function projectionByCold(s, since, until, target, consumed) {
  if (!splitByCold(s, since, until)) return null;
  const periodDegrees = degreesUntil(until) - degreesUntil(since);
  const startRest = oneYearBefore(until), endRest = oneYearBefore(target);
  if (periodDegrees < MIN_PROJECTION_DEGREE_DAYS || startRest < degreeDays.start || endRest > degreeDays.end_at) return null;
  const pace = consumed / periodDegrees, restDegrees = degreesUntil(endRest) - degreesUntil(startRest);
  return { total: consumed + pace * restDegrees, consumed, pace, restDegrees };
}

function calculateProjection(s, start, end_at, value, now) {
  // Year-end projection (Dec 31; if the period ends earlier, to its closing) with seasonality:
  // adds up, day by day, the expected consumption according to what was measured on that same date in other years or, if there is no data,
  // on the climatically equivalent date (symmetric around January 15, the coldest moment).
  // Without enough data the daily average is used (no seasonality).
  let proj = null, seasonal = false, cold = null;
  const target = Math.min(end_at, new Date(new Date(now).getFullYear(), 11, 31, 23, 59, 59).getTime());
  if (end_at >= now && value > 0) {
    const since = Math.max(start, s[0].x), until = Math.min(s[s.length - 1].x, now);
    cold = until > since ? projectionByCold(s, since, until, target, value) : null;
    if (cold) { proj = cold.total; seasonal = true; }
    else if (until > since) {
      // Recent pace (last ~7 days, between real readings) versus the usual for those dates: scales what remains
      let vi = s.findIndex(q => q.x >= until - 7 * DAY);
      if (vi > 0 && until - s[vi].x < 2 * DAY) vi--;
      const win = vi >= 0 && s[vi].x < until ? s[vi].x : until - 7 * DAY;
      const future = ratesExpected(s, until, target, win);
      if (future != null) {
        const usual = ratesExpected(s, win, until, win);
        const real = cumEn(s, until) - cumEn(s, win);
        const k = usual != null && usual >= 1 ? Math.min(4, Math.max(0, real / usual)) : 1;
        proj = value + future * k; seasonal = true;
      }
      else proj = value + value / ((until - since) / DAY) * Math.max(0, target - until) / DAY;
    }
  }
  return { proj, seasonal, cold };
}

function totalComparisonRow(items, cells, comparisonPeriods) {
  if (items.length < 2 || new Set(items.map(unitOf)).size > 1) return '';
  const unit = esc(unitOf(items[0]));
  return `<tr class="fw-semibold"><td>${t('consumption.total_all')}</td>` + comparisonPeriods.map((p, j) => {
    const row = cells.map(c => c[j]).filter(Boolean);
    if (!row.length) return '<td class="text-end text-body-secondary">–</td>';
    const sum = row.reduce((s, c) => s + c.value, 0);
    const proj = row.some(c => c.inProgress) && row.every(c => c.proj != null) ? row.reduce((s, c) => s + c.proj, 0) : null;
    return `<td class="text-end">${fmtValue(sum, 0)} <span class="small text-body-secondary fw-normal">${unit}</span>
      ${proj != null ? `<div class="small text-body-secondary fst-italic fw-normal">${t('period.projection')}: ${fmtValue(proj, 0)}${helpIcon(t('consumption.proj_total_help'))}</div>` : ''}</td>`;
  }).join('') + '</tr>';
}

function renderComparison(items, theme) {
  const periodsWithData = periods.filter(p => p.start_at <= dateInput(new Date()));
  $('#cs-comp-card').hidden = !periodsWithData.length || !items.length;
  if ($('#cs-comp-card').hidden) { charts['chart-comp']?.destroy(); return; }
  const now = Date.now();
  const cells = items.map(m => {
    const s = cumulativeSeries(m.id);
    return periodsWithData.map(p => {
      const [start, end_at] = periodLimits(p);
      if (!s.length || s[s.length - 1].x < start || s[0].x > end_at) return null;   // no data in that period
      const value = cumEn(s, end_at) - cumEn(s, start);
      const incomplete = end_at < now && s[s.length - 1].x < end_at;
      const { proj, seasonal, cold } = calculateProjection(s, start, end_at, value, now);
      return { value, proj, seasonal, cold, incomplete, inProgress: end_at >= now, partialMoveIn: !!badgePeriodMoveIn(p) };
    });
  });
  const periodState = p => { const [start, end_at] = periodLimits(p); return badgePeriodMoveIn(p) + (end_at < now ? '' : ` <span class="badge text-bg-info">${t('period.state_progress')}</span>`); };
  $('#cs-comp').innerHTML = `<thead><tr><th>${t('meter.meter')}</th>${periodsWithData.map(p => `<th class="text-end">${esc(p.name)}${periodState(p)}</th>`).join('')}</tr></thead><tbody>` +
    items.map((m, i) => `<tr><td>${dotted(meterPoint(m.id), esc(m.name))}</td>` +
      cells[i].map((c, j) => {
        if (!c) return '<td class="text-end text-body-secondary">–</td>';
        const prev = j > 0 ? cells[i][j - 1] : null;
        // not compared against an incomplete period nor the move-in one (not a full year)
        const delta = prev && prev.value > 0 && !prev.incomplete && !prev.partialMoveIn && !c.inProgress && !c.incomplete && !c.partialMoveIn
          ? (c.value - prev.value) / prev.value * 100 : null;
        return `<td class="text-end"><span class="${c.incomplete ? 'fst-italic text-body-secondary' : 'fw-semibold'}" ${c.incomplete ? `title="${esc(t('period.incomplete'))}"` : ''}>${fmtValue(c.value, 0)}</span>
          <span class="small text-body-secondary">${esc(unitOf(m))}</span>
          ${c.incomplete ? `<div class="small"><span class="badge text-bg-warning">${t('period.incomplete')}</span></div>` : ''}
          ${c.proj != null ? `<div class="small text-body-secondary fst-italic">${t('period.projection')}: ${fmtValue(c.proj, 0)}${c.cold ? helpIcon(t('period.proj_cold', { c: fmtValue(c.cold.consumed, 0), r: fmtValue(c.cold.pace, 3), g: fmtValue(c.cold.restDegrees, 0), p: fmtValue(c.cold.total, 0) })) : ''}${c.seasonal ? '' : ` <span title="${esc(t('period.proj_linear_help'))}">(${t('period.proj_linear')})</span>`}</div>` : ''}
          ${delta != null ? `<div class="small ${delta > 0 ? 'text-danger' : 'text-success'}">${delta > 0 ? '+' : ''}${num(delta, 0)} % ${t('period.change')}</div>` : ''}</td>`;
      }).join('') + '</tr>').join('') + totalComparisonRow(items, cells, periodsWithData) + '</tbody>';

  // Grouped bars: one group per meter, one bar per period
  const tones = periodsWithData.map((p, j) => 0.35 + 0.65 * (j + 1) / periodsWithData.length);
  renderChart('chart-comp', 'bar', {
    labels: items.map(m => m.name),
    datasets: periodsWithData.flatMap((p, j) => [{
      label: p.name, data: cells.map(row => row[j] ? row[j].value : null), stack: p.id,
      backgroundColor: `rgba(99, 102, 241, ${tones[j]})`, borderColor: '#6366f1', borderWidth: 1,
    }, {
      // Projection of the period in progress: translucent bar with dotted border above what was consumed
      label: `${p.name} (${t('period.projection')})`, projection: true, stack: p.id,
      data: cells.map(row => row[j] && row[j].proj != null ? row[j].proj - row[j].value : null),
      backgroundColor: 'rgba(99, 102, 241, 0.15)', borderColor: '#6366f1', borderWidth: 1.5, borderDash: [5, 4],
    }]),
  }, {
    scales: { x: categoryAxis(theme), y: valueAxis(theme, 0, { stacked: true }) },
    plugins: {
      legend: { labels: barLegend(theme, { filter: (it, data) => !data.datasets[it.datasetIndex]?.projection }) },
      tooltip: { callbacks: { label: it => {
        const u = unitOf(items[it.dataIndex]);
        if (!it.dataset.projection) return `${it.dataset.label}: ${fmtValue(it.parsed.y, 0)} ${u}`;
        const c = cells[it.dataIndex][Math.floor(it.datasetIndex / 2)];
        return `${it.dataset.label}: ${fmtValue(c.proj, 0)} ${u}`;
      } } },
    },
  });
}
