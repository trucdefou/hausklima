// Charts: shared axes, plugins and the chart of temperatures with its controls

// Text and grid colors of the current CoreUI theme, so charts follow light/dark mode
function chartTheme() {
  const css = getComputedStyle(document.documentElement);
  return {
    text: css.getPropertyValue('--cui-body-color').trim() || '#666',
    grid: css.getPropertyValue('--cui-border-color-translucent').trim() || 'rgba(0,0,0,.1)',
  };
}

// Destroys the chart on a canvas (if any) and creates a new one, kept in `charts`
function renderChart(id, type, data, options) {
  charts[id]?.destroy();
  return charts[id] = new Chart(document.getElementById(id), {
    type, data, options: { animation: false, maintainAspectRatio: false, ...options },
  });
}

// X axis of timestamps (ms) on a linear scale, with our own tick marks and labels
function timeAxis({ text, grid }, min, max, extra = {}) {
  return {
    type: 'linear', min, max, grid: { color: grid },
    afterBuildTicks: axis => { axis.ticks = timeMarks(axis.min, axis.max); },
    ticks: { color: text, maxRotation: 0, callback(v) { return axisLabel(v, this.max - this.min); } },
    ...extra,
  };
}

// Y axis of values from zero; with `decimals` the ticks are formatted with fmtValue
function valueAxis({ text, grid }, decimals, { ticks, ...extra } = {}) {
  return {
    beginAtZero: true, grid: { color: grid },
    ticks: { color: text, ...(decimals == null ? {} : { callback: v => fmtValue(v, decimals) }), ...ticks },
    ...extra,
  };
}

// Stacked category axis for bar charts
function categoryAxis({ text }, ticks = {}) {
  return { stacked: true, grid: { display: false }, ticks: { color: text, ...ticks } };
}

// Legend labels: a thin line for line charts, a box for bar charts
const lineLegend = ({ text }, extra = {}) => ({ color: text, boxWidth: 14, boxHeight: 2, ...extra });
const barLegend = ({ text }, extra = {}) => ({ color: text, boxWidth: 12, ...extra });

// Tooltip title with the date and time of the hovered point
const tooltipTimeTitle = it => it.length ? fmtDateTime(isoLocal(new Date(it[0].parsed.x))) : '';

// Wheel and pinch zoom along the given axes
const zoomGestures = (mode, onZoomComplete) => ({ wheel: { enabled: true, speed: 0.15 }, pinch: { enabled: true }, mode, onZoomComplete });

// Range [start, end] in ms from a pair of date inputs. With no start it covers the last `defaultDays` days; the end is never past now.
function inputRange(sinceSel, untilSel, defaultDays) {
  const start = $(sinceSel).value ? new Date($(sinceSel).value + 'T00:00:00').getTime() : Date.now() - defaultDays * DAY;
  const end = Math.min($(untilSel).value ? new Date($(untilSel).value + 'T23:59:59').getTime() : Date.now(), Date.now());
  return [start, end];
}

// Splits [start, end] into calendar days (ranges up to 62 days) or calendar months, clipped to the range
function timeBuckets(start, end) {
  const daily = end - start <= 62 * DAY, buckets = [];
  const c = new Date(start);
  c.setHours(0, 0, 0, 0);
  if (!daily) c.setDate(1);
  while (c.getTime() < end && buckets.length < 400) {
    const a = Math.max(c.getTime(), start);
    if (daily) c.setDate(c.getDate() + 1); else c.setMonth(c.getMonth() + 1);
    buckets.push([a, Math.min(c.getTime(), end)]);
  }
  const labels = buckets.map(([a]) => daily ? fmtDayMonth(new Date(a)) : new Date(a).toLocaleDateString(lang, { month: 'short', year: 'numeric' }));
  return { daily, buckets, labels };
}

// Consumption of a cumulative series between two instants, never negative
const consumptionBetween = (s, a, b) => Math.max(0, cumEn(s, b) - cumEn(s, a));

// Consumption of a meter in [start, end] and its daily average over the stretch covered by readings
function meterConsumption(m, start, end) {
  const s = cumulativeSeries(m.id);
  const consumption = cumEn(s, end) - cumEn(s, start);
  const from = s.length ? Math.max(start, s[0].x) : 0, to = s.length ? Math.min(end, s[s.length - 1].x) : 0;
  const days = s.length > 1 && to > from ? (to - from) / DAY : 0;
  return { m, s, consumption, days, perDay: days ? consumption / days : null };
}

// Average per day, week or month, chosen in the energy filter (remembered per browser)
const AVG_DAYS = { day: 1, week: 7, month: 365.25 / 12, year: 365.25 };
const avgUnit = () => AVG_DAYS[$('#en-avg').value] ? $('#en-avg').value : 'day';
const perAvgUnit = perDay => perDay * AVG_DAYS[avgUnit()];
const avgText = (perDay, fmt) => t('consumption.per_' + avgUnit(), { v: fmt(perAvgUnit(perDay)) });
if (AVG_DAYS[remembered('energy-avg')]) $('#en-avg').value = remembered('energy-avg');
$('#en-avg').addEventListener('change', () => {
  remember('energy-avg', avgUnit());
  renderEnergyView();
});

// Window openings: vertical line on opening, another on closing and the area between shaded.
// While still open only the opening line is shown and the shade reaches "now".
const bandsPlugin = {
  id: 'bands',
  beforeDatasetsDraw(chart, args, opts) {
    const { ctx, chartArea: a, scales: { x } } = chart;
    // Hidden only if the room has a line on the chart and you hid it from the legend
    const withLine = new Set(chart.data.datasets.map(d => d.sid));
    const visible = new Set(chart.data.datasets.filter((d, i) => chart.isDatasetVisible(i)).map(d => d.sid));
    ctx.save();
    ctx.beginPath(); ctx.rect(a.left, a.top, a.right - a.left, a.bottom - a.top); ctx.clip();
    const line = px => { ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke(); };
    for (const b of opts.bands || []) {
      if (withLine.has(b.sid) && !visible.has(b.sid)) continue;
      const x1 = x.getPixelForValue(b.since), x2 = x.getPixelForValue(b.until);
      if (x2 < a.left || x1 > a.right) continue;
      ctx.globalAlpha = 0.15;
      ctx.fillStyle = b.color;
      ctx.fillRect(x1, a.top, Math.max(x2 - x1, 1), a.bottom - a.top);
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([]);
      line(x1);
      if (!b.open) line(x2);
      ctx.globalAlpha = 1;
      ctx.fillStyle = b.color;
      ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(b.name, Math.max(x1, a.left) + 4, a.top + 4 + b.row * 14);
    }
    ctx.restore();
  },
};
const noDataPlugin = {
  id: 'noData',
  afterDraw(chart) {
    if (chart.data.datasets.length) return;
    const { ctx, chartArea: a } = chart;
    ctx.save(); ctx.fillStyle = chart.options.scales.x.ticks.color; ctx.textAlign = 'center';
    ctx.fillText(t('no_data_period'), (a.left + a.right) / 2, (a.top + a.bottom) / 2); ctx.restore();
  },
};
// The value box (tooltip) is only visible while the pointer is over the chart:
// with a mouse it hides on leaving; on touch screens, 1.5 s after lifting the finger.
const hideTooltipPlugin = {
  id: 'hideTooltip',
  afterInit(chart) {
    let timer;
    const hide = () => {
      clearTimeout(timer);
      if (!chart.tooltip?.getActiveElements().length) return;
      chart.tooltip.setActiveElements([], { x: 0, y: 0 });
      chart.setActiveElements([]);
      chart.update('none');
    };
    chart.$listeners = [
      ['mouseleave', hide],
      ['touchcancel', hide],
      ['touchstart', () => clearTimeout(timer)],
      ['touchend', () => { clearTimeout(timer); timer = setTimeout(hide, 1500); }],
    ];
    chart.$listeners.forEach(([ev, fn]) => chart.canvas.addEventListener(ev, fn, { passive: true }));
  },
  beforeDestroy(chart) {
    chart.$listeners?.forEach(([ev, fn]) => chart.canvas.removeEventListener(ev, fn));
  },
};
// Reference lines (recommended humidity range): soft band and two dotted lines with their value
const referencesPlugin = {
  id: 'references',
  beforeDatasetsDraw(chart, args, opts) {
    if (!opts?.range) return;
    const { ctx, chartArea: a, scales: { y } } = chart;
    const color = opts.color || '#2eb85c';
    const yMin = y.getPixelForValue(opts.range.min), yMax = y.getPixelForValue(opts.range.max);
    ctx.save();
    ctx.beginPath(); ctx.rect(a.left, a.top, a.right - a.left, a.bottom - a.top); ctx.clip();
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = color;
    ctx.fillRect(a.left, Math.min(yMin, yMax), a.right - a.left, Math.abs(yMin - yMax));
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    for (const py of [yMax, yMin]) {
      if (py < a.top || py > a.bottom) continue;
      ctx.beginPath(); ctx.moveTo(a.left, py); ctx.lineTo(a.right, py); ctx.stroke();
    }
    ctx.restore();
  },
  // Labels go above the data lines, with a background so they can be read
  afterDatasetsDraw(chart, args, opts) {
    if (!opts?.range) return;
    const { ctx, chartArea: a, scales: { y } } = chart;
    const color = opts.color || '#2eb85c';
    const background = getComputedStyle(document.documentElement).getPropertyValue('--cui-body-bg').trim() || '#fff';
    ctx.save();
    ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    for (const [value, text, down] of [[opts.range.max, opts.textMax, false], [opts.range.min, opts.textMin, true]]) {
      const py = y.getPixelForValue(value);
      if (py < a.top || py > a.bottom) continue;
      const width = ctx.measureText(text).width + 10, high = 16;
      const x = a.left + 4, cy = py + (down ? high / 2 + 2 : -high / 2 - 2);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = background;
      ctx.beginPath(); ctx.roundRect(x, cy - high / 2, width, high, 4); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.fillText(text, x + 5, cy);
    }
    ctx.restore();
  },
};
Chart.register(bandsPlugin, noDataPlugin, hideTooltipPlugin, referencesPlugin);
if (window.ChartZoom) Chart.register(window.ChartZoom);

// Metrics that can be plotted with the same chart
const METRICS = {
  temperature: { unit: '°C', dec: 1, limits: { min: -60, max: 120, minRange: 0.5 }, ref: 'temp_ref', refDef: { min: 18, max: 22 }, marginRef: 1 },
  humidity: { unit: '%', dec: 0, limits: { min: 0, max: 100, minRange: 2 }, ref: 'humidity_ref', refDef: { min: 40, max: 60 }, marginRef: 3 },
};

function seriesOf(data, field = 'temperature') {
  const i = Object.fromEntries(data.columns.map((c, n) => [c, n]));
  const series = {};
  for (const f of data.rows) {
    const y = parseFloat(f[i[field]]);
    if (isNaN(y)) continue;
    (series[f[i.sensor]] ??= []).push({ x: new Date(f[i.timestamp]).getTime(), y });
  }
  return series;
}

// Appends the latest received reading to the end of each line, even if not stored yet. It is only drawn: the
// log keeps storing according to its interval.
function addLivePoints(series, field, range) {
  for (const s of state.sensors) {
    const y = parseFloat(s[field]);
    if (s.manual || s.connection === 'offline' || !s.last_reading || isNaN(y)) continue;
    const x = new Date(s.last_reading).getTime(), line = series[s.id] ??= [];
    if (x >= range[0] && x > (line.at(-1)?.x ?? -Infinity)) line.push({ x, y });
  }
}

// Axis marks at "round" times depending on the visible range (from 5 min to 30 days), in local time
function timeMarks(min, max) {
  const M = 6e4, H = 36e5;
  const steps = [5 * M, 10 * M, 15 * M, 30 * M, H, 2 * H, 3 * H, 6 * H, 12 * H, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY];
  const step = steps.find(p => (max - min) / p <= 8) || steps[steps.length - 1];
  const d = new Date(min);
  d.setSeconds(0, 0);
  if (step >= DAY) d.setHours(0, 0);
  else if (step >= H) { d.setMinutes(0); d.setHours(Math.ceil(d.getHours() / (step / H)) * (step / H)); }
  else d.setMinutes(Math.ceil(d.getMinutes() / (step / M)) * (step / M));
  const res = [];
  for (let x = d.getTime(); x <= max && res.length < 60; ) {
    if (x >= min) res.push({ value: x });
    if (step >= DAY) { const n = new Date(x); n.setDate(n.getDate() + step / DAY); x = n.getTime(); } else x += step;
  }
  return res;
}

function axisLabel(v, range) {
  const d = new Date(v);
  const date = fmtDayMonth(d);
  const time = fmtTime24(d);
  if (!d.getHours() && !d.getMinutes()) return date;      // midnight: show the day
  return range > 1.5 * DAY ? `${date} ${time}` : time;
}

// Thermostat level as steps: each change holds until the next one (or until "now")
function thermostatSeries(records, range) {
  const end_at = Math.min(Date.now(), range[1]);
  const res = {};
  for (const r of records) {
    const pts = (res[r.sensor] ??= []);
    const x = Math.max(new Date(r.timestamp).getTime(), range[0]);
    if (pts.length && pts[pts.length - 1].x === x) pts.pop();  // the one in effect before the range gets overwritten
    pts.push({ x, y: Number(r.level) });
  }
  for (const pts of Object.values(res)) {
    const last = pts[pts.length - 1];
    if (last.x < end_at) pts.push({ x: end_at, y: last.y });
  }
  return res;
}

// If there is data for only part of the period, the axis starts where the data starts
// (with a margin and showing at least 1 hour), so it is not all squeezed against the edge.
function startByData(data, windows, start_at, end_at) {
  let first = Infinity;
  for (const pts of Object.values(seriesOf(data))) if (pts.length) first = Math.min(first, pts[0].x);
  for (const v of windows) first = Math.min(first, Math.max(new Date(v.start_at).getTime(), start_at));
  if (!isFinite(first)) return start_at;
  const margin = Math.max((end_at - first) * 0.05, 5 * 6e4);
  return Math.max(start_at, Math.min(first - margin, end_at - 36e5));
}

const lastDraw = {};
function redrawCharts() {
  for (const id in lastDraw) draw(id, ...lastDraw[id]);
  if (currentTab() === 'planthistory' && plantData) drawPlants();
  if (SPACES.power.tabs.includes(currentTab())) redrawPower();
  if (currentTab() === 'panel' && charts['chart-water-panel']) renderPanelWater();
  if (currentTab() === 'energy' && energyView === 'heating') renderConsumption();
  if (currentTab() === 'energy' && energyView === 'water') renderWaterAnalysis();
}

// View preferences per chart (zoom axis and Y axis range), remembered in this browser
const DEFAULT_VIEW = { mode: 'x', metric: 'temperature', axes: {}, thermostats: true, windows: true, reference: true };
// Y axis range of the metric being viewed (each metric remembers its own)
function axisY(v) {
  v.axes ??= {};
  return v.axes[v.metric] ??= { yAuto: true, yMin: '', yMax: '' };
}
const views = {};
function viewOf(id) {
  if (!views[id]) {
    let v = {};
    try { v = JSON.parse(remembered('view-' + id) || '{}'); } catch (e) {}
    views[id] = { ...DEFAULT_VIEW, ...v };
  }
  return views[id];
}
function saveView(id) { remember('view-' + id, JSON.stringify(views[id])); }
const numOrEmpty = v => (v === '' || v == null || isNaN(v)) ? undefined : Number(v);

function htmlControls(id) {
  const v = viewOf(id), ey = axisY(v);
  const metric = m => `<button type="button" class="btn btn-outline-secondary ${v.metric === m ? 'active' : ''}" data-metric="${m}" aria-pressed="${v.metric === m}">${t('chart.' + m)}</button>`;
  const mode = m => `<button type="button" class="btn btn-outline-secondary ${v.mode === m ? 'active' : ''}" data-mode="${m}" aria-pressed="${v.mode === m}">${{ x: 'X', y: 'Y', xy: 'X+Y' }[m]}</button>`;
  const layer = k => `<button type="button" class="btn btn-outline-secondary ${v[k] ? 'active' : ''}" data-layer="${k}" aria-pressed="${!!v[k]}">${t('chart.' + k)}</button>`;
  return `<div class="d-flex flex-wrap align-items-center gap-2 small">
    <div class="btn-group btn-group-sm" role="group" aria-label="${esc(t('chart.metric'))}">${metric('temperature')}${metric('humidity')}</div>
    <div class="vr mx-1 d-none d-sm-block"></div>
    <span class="text-body-secondary">${t('chart.zoom_axis')}</span>
    <div class="btn-group btn-group-sm" role="group" aria-label="${esc(t('chart.zoom_axis'))}">${mode('x')}${mode('y')}${mode('xy')}</div>
    <div class="btn-group btn-group-sm" role="group">
      <button type="button" class="btn btn-outline-secondary" data-zoom="out" title="${esc(t('chart.zoom_out'))}" aria-label="${esc(t('chart.zoom_out'))}"><i class="cil-zoom-out"></i></button>
      <button type="button" class="btn btn-outline-secondary" data-zoom="in" title="${esc(t('chart.zoom_in'))}" aria-label="${esc(t('chart.zoom_in'))}"><i class="cil-zoom-in"></i></button>
    </div>
    <div class="vr mx-1 d-none d-sm-block"></div>
    <span class="text-body-secondary">${t('chart.axis_y')}</span>
    <div class="form-check form-switch mb-0">
      <input class="form-check-input" type="checkbox" role="switch" id="yauto-${id}" data-yauto ${ey.yAuto ? 'checked' : ''}>
      <label class="form-check-label" for="yauto-${id}">${t('chart.auto')}</label>
    </div>
    <input type="number" class="form-control form-control-sm" style="width:5.2rem" step="0.5" data-ymin value="${esc(ey.yMin)}" placeholder="${esc(t('min'))}" aria-label="${esc(t('chart.axis_y') + ' ' + t('min'))}" ${ey.yAuto ? 'disabled' : ''}>
    <input type="number" class="form-control form-control-sm" style="width:5.2rem" step="0.5" data-ymax value="${esc(ey.yMax)}" placeholder="${esc(t('max'))}" aria-label="${esc(t('chart.axis_y') + ' ' + t('max'))}" ${ey.yAuto ? 'disabled' : ''}>
    <div class="vr mx-1 d-none d-sm-block"></div>
    <span class="text-body-secondary">${t('chart.show')}</span>
    <div class="btn-group btn-group-sm" role="group" aria-label="${esc(t('chart.show'))}">${layer('thermostats')}${layer('windows')}${layer('reference')}</div>
    <button type="button" class="btn btn-sm btn-outline-secondary" data-reset="${id}" hidden><i class="cil-zoom-out me-1"></i>${t('chart.reset')}</button>
  </div>`;
}
function renderControls() {
  document.querySelectorAll('[data-controls]').forEach(el => {
    el.innerHTML = htmlControls(el.dataset.controls);
    updateButtonReset(el.dataset.controls);
  });
}

document.addEventListener('click', e => {
  const cont = e.target.closest('[data-controls]');
  if (!cont) return;
  const id = cont.dataset.controls, chart = charts[id], v = viewOf(id);
  const bMet = e.target.closest('[data-metric]');
  if (bMet) {
    if (v.metric === bMet.dataset.metric) return;
    v.metric = bMet.dataset.metric;
    saveView(id);
    cont.innerHTML = htmlControls(id);      // the Y axis shows the saved range of the other metric
    if (lastDraw[id]) draw(id, ...lastDraw[id], { keepY: false });
    if (id === 'chart-temp' && lastDraw[id]) renderTempSummary(lastDraw[id][0]);
    return;
  }
  const bLayer = e.target.closest('[data-layer]');
  if (bLayer) {
    const k = bLayer.dataset.layer;
    v[k] = !v[k];
    saveView(id);
    bLayer.classList.toggle('active', v[k]);
    bLayer.setAttribute('aria-pressed', v[k]);
    if (lastDraw[id]) draw(id, ...lastDraw[id]);
    return;
  }
  const bMode = e.target.closest('[data-mode]');
  if (bMode) {
    v.mode = bMode.dataset.mode;
    saveView(id);
    cont.querySelectorAll('[data-mode]').forEach(b => { b.classList.toggle('active', b === bMode); b.setAttribute('aria-pressed', b === bMode); });
    if (chart) {
      chart.options.plugins.zoom.zoom.mode = v.mode;
      chart.options.plugins.zoom.pan.mode = v.mode;
      chart.update('none');
    }
    return;
  }
  const bZoom = e.target.closest('[data-zoom]');
  if (bZoom && chart) {
    chart.zoom(bZoom.dataset.zoom === 'in' ? 1.25 : 0.8);
    updateButtonReset(id);
  }
});

document.addEventListener('change', e => {
  const cont = e.target.closest('[data-controls]');
  if (!cont || !e.target.matches('[data-yauto], [data-ymin], [data-ymax]')) return;
  const id = cont.dataset.controls, chart = charts[id], v = viewOf(id);
  const mn = cont.querySelector('[data-ymin]'), mx = cont.querySelector('[data-ymax]');
  const ey = axisY(v);
  ey.yAuto = cont.querySelector('[data-yauto]').checked;
  mn.disabled = mx.disabled = ey.yAuto;
  if (!ey.yAuto && chart) {  // when switching to a fixed range, start from the currently visible range
    if (mn.value === '') mn.value = Math.floor(chart.scales.y.min);
    if (mx.value === '') mx.value = Math.ceil(chart.scales.y.max);
  }
  if (!ey.yAuto && Number(mn.value) >= Number(mx.value)) return toast(t('chart.invalid_range'), 'warning');
  ey.yMin = mn.value;
  ey.yMax = mx.value;
  saveView(id);
  if (lastDraw[id]) draw(id, ...lastDraw[id], { keepY: false });
});

function updateButtonReset(id) {
  const b = document.querySelector(`[data-reset="${id}"]`);
  if (b) b.hidden = !charts[id]?.isZoomedOrPanned?.();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-reset]');
  if (!b) return;
  charts[b.dataset.reset]?.resetZoom();
  b.hidden = true;
});

function draw(id, data, windows, range, options = {}) {
  lastDraw[id] = [data, windows, range];
  const view = viewOf(id);
  const ey = axisY(view), met = METRICS[view.metric] || METRICS.temperature;
  const ref = state[met.ref] || met.refDef;
  const yConfig = { min: ey.yAuto ? undefined : numOrEmpty(ey.yMin), max: ey.yAuto ? undefined : numOrEmpty(ey.yMax) };
  // On refresh, the zoom (X and Y separately) and the series hidden from the legend are kept
  const previous = charts[id];
  let zoomX = null, zoomY = null;
  if (previous?.$config) {
    const o = previous.options.scales, c = previous.$config;
    if (o.x.min !== c.x.min || o.x.max !== c.x.max) zoomX = { min: previous.scales.x.min, max: previous.scales.x.max };
    if (options.keepY !== false && (o.y.min !== c.y.min || o.y.max !== c.y.max)) zoomY = { min: previous.scales.y.min, max: previous.scales.y.max };
  }
  const hidden = new Set(previous ? previous.data.datasets.filter((d, i) => !previous.isDatasetVisible(i)).map(d => d.sid) : []);

  const series = seriesOf(data, view.metric);
  if (id === 'chart-panel') addLivePoints(series, view.metric, range);
  const order = Object.keys(series).sort((a, b) => a === 'outdoor' ? 1 : b === 'outdoor' ? -1 : nameOf(a).localeCompare(nameOf(b), lang));
  // Zigbee sensors break the line when readings are missing; manual ones are loose points and always joined
  const zigbeeGap = Math.max(3 * (state.interval_minutes || 10), 30) * 6e4;
  const datasets = order.map(sid => {
    const manual = isManual(sid);
    return {
      sid, label: nameOf(sid), data: series[sid], hidden: hidden.has(sid), yAxisID: 'y',
      borderColor: colorDe[sid] || '#999', backgroundColor: colorDe[sid] || '#999',
      borderWidth: sid === 'outdoor' ? 1.5 : 2, borderDash: sid === 'outdoor' ? [5, 4] : [],
      pointRadius: manual ? 3 : series[sid].length <= 60 ? 2.5 : 0, pointHoverRadius: 4, tension: 0.25,
      spanGaps: manual || sid === 'outdoor' ? true : zigbeeGap,
    };
  });
  const steps = view.thermostats ? thermostatSeries(data.thermostats || [], range) : {};
  for (const [sid, pts] of Object.entries(steps)) {
    datasets.push({
      sid, thermostat: true, label: t('thermo.legend', { n: nameOf(sid) }), data: pts, yAxisID: 'y2', hidden: hidden.has(sid),
      borderColor: colorDe[sid] || '#999', backgroundColor: colorDe[sid] || '#999',
      borderWidth: 1.5, borderDash: [2, 3],
      // In Chart.js, 'before' means the level holds until the next point
      stepped: 'before', pointRadius: 0, pointHoverRadius: 3, tension: 0,
    });
  }
  const hasThermostats = Object.keys(steps).length > 0;
  const rows = {};
  const bands = (view.windows ? windows : []).map(v => ({
    sid: v.sensor, name: nameOf(v.sensor), color: colorDe[v.sensor] || '#999',
    since: new Date(v.start_at).getTime(), until: v.end_at ? new Date(v.end_at).getTime() : Date.now(), open: !v.end_at,
    row: rows[v.sensor] ??= Object.keys(rows).length,
  }));
  const theme = chartTheme(), { text, grid } = theme;
  const onZoomChange = () => updateButtonReset(id);

  const chart = renderChart(id, 'line', { datasets }, {
    parsing: false, normalized: true,
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    scales: {
      x: timeAxis(theme, range[0], range[1]),
      y: { min: yConfig.min, max: yConfig.max, grace: '5%',
           suggestedMin: ref.min - met.marginRef, suggestedMax: ref.max + met.marginRef, grid: { color: grid }, ticks: { color: text, includeBounds: false, callback: v => `${num(v, Number.isInteger(v) ? 0 : 1)} ${met.unit}` } },
      y2: {
        display: hasThermostats, position: 'right', min: 0, max: 5, grid: { drawOnChartArea: false },
        title: { display: true, text: t('chart.thermo_level'), color: text },
        afterBuildTicks: axis => { axis.ticks = LEVEL_MARKS.map(value => ({ value })); },
        ticks: {
          color: text,
          callback: v => v === FROST ? FROST_ICON : String(v),
          font: c => c.tick?.value === FROST ? { family: 'CoreUI-Icons-Free', size: 11 } : undefined,
        },
      },
    },
    plugins: {
      // Reduces the points only for drawing; zooming recalculates with the real detail
      decimation: { enabled: true, algorithm: 'lttb' },
      legend: {
        labels: lineLegend(theme, { filter: (item, data) => !data.datasets[item.datasetIndex].thermostat }),
        // Hiding a room also hides its thermostat and windows
        onClick: (e, item, legend) => {
          const ch = legend.chart, sid = ch.data.datasets[item.datasetIndex].sid, view = !ch.isDatasetVisible(item.datasetIndex);
          ch.data.datasets.forEach((d, i) => { if (d.sid === sid) ch.setDatasetVisibility(i, view); });
          ch.update();
        },
      },
      tooltip: {
        callbacks: {
          title: tooltipTimeTitle,
          label: it => it.dataset.thermostat ? `${it.dataset.label}: ${fmtLevel(it.parsed.y, false)}`
                                             : `${it.dataset.label}: ${num(it.parsed.y, met.dec)} ${met.unit}`,
        },
      },
      bands: { bands },
      references: !view.reference ? {} : { range: ref, textMin: t('ref.min', { v: `${num(ref.min, Number.isInteger(ref.min) ? 0 : 1)} ${met.unit}` }),
                                  textMax: t('ref.max', { v: `${num(ref.max, Number.isInteger(ref.max) ? 0 : 1)} ${met.unit}` }) },
      zoom: {
        limits: { x: { min: range[0], max: range[1], minRange: 15 * 6e4 }, y: met.limits, y2: { min: 0, max: 5, minRange: 5 } },
        pan: { enabled: true, mode: view.mode, onPanComplete: onZoomChange },
        zoom: zoomGestures(view.mode, onZoomChange),
      },
    },
  });
  chart.$config = { x: { min: range[0], max: range[1] }, y: yConfig };
  charts[id] = chart;
  if (zoomX) chart.zoomScale('x', { min: Math.max(zoomX.min, range[0]), max: Math.min(zoomX.max, range[1]) }, 'none');
  if (zoomY) chart.zoomScale('y', zoomY, 'none');
  updateButtonReset(id);
}
