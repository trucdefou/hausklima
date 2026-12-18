// Temperatures tab and the readings written by hand

function paramsRange(sinceSel, untilSel) {
  const p = new URLSearchParams();
  if ($(sinceSel).value) p.set('since', $(sinceSel).value + 'T00:00:00');
  if ($(untilSel).value) p.set('until', $(untilSel).value + 'T23:59:59');
  return p;
}

async function loadTemperatures() {
  syncPreset('t');
  temperaturesLoaded = true;
  const sel = [...document.querySelectorAll('#t-sensors input:checked')].map(i => i.value);
  const p = paramsRange('#t-since', '#t-until');
  p.set('sensors', sel.join(','));
  $('#t-download').href = '/api/temperatures.csv?' + p + '&lang=' + lang;
  const empty = { columns: ['timestamp', 'sensor', 'temperature', 'humidity', 'battery'], rows: [] };
  let d, v, tm;
  try {
    [d, v, tm] = sel.length
      ? await Promise.all([api('/api/temperatures?' + p), api('/api/windows?' + paramsRange('#t-since', '#t-until')),
                           api('/api/thermostats?' + paramsRange('#t-since', '#t-until'))])
      : [empty, [], []];
  } catch (err) { return toast(err.message); }
  d.thermostats = tm.filter(x => sel.includes(x.sensor));
  const start = $('#t-since').value ? new Date($('#t-since').value + 'T00:00:00').getTime() : null;
  const endDay = $('#t-until').value ? new Date($('#t-until').value + 'T23:59:59').getTime() : Date.now();
  const series = seriesOf(d);
  let minX = Infinity;
  for (const s of Object.values(series)) if (s.length) minX = Math.min(minX, s[0].x);
  const endRange = Math.min(endDay, Date.now());
  const startRange = start ?? (isFinite(minX) ? minX : Date.now() - DAY);
  const range = [startByData(d, v, startRange, endRange), endRange];
  draw('chart-temp', d, v.filter(x => sel.includes(x.sensor)), range);

  renderTempSummary(d);

  idxTable = Object.fromEntries(d.columns.map((c, n) => [c, n]));
  tableRows = d.rows.slice().reverse();
  $('#t-title').textContent = t('temp.records', { n: whole(tableRows.length) });
  $('#t-table').innerHTML = `<thead><tr><th>${t('timestamp')}</th><th>${t('room')}</th><th class="text-end">${t('temp_short')}</th><th class="text-end">${t('humidity')}</th><th class="text-end">${t('battery')}</th><th></th></tr></thead><tbody></tbody>`;
  showPageTemp();
}

function renderTempSummary(d) {
  const metric = viewOf('chart-temp').metric, met = METRICS[metric] || METRICS.temperature;
  const series = seriesOf(d, metric);
  $('#t-summary').innerHTML = Object.entries(series).sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0]), lang)).map(([sid, pts]) => {
    let mn = Infinity, mx = -Infinity, sum = 0;
    for (const q of pts) { mn = Math.min(mn, q.y); mx = Math.max(mx, q.y); sum += q.y; }
    return `<div class="col-6 col-md-4 col-xl"><div class="border-start border-4 px-3" style="border-color:${colorDe[sid] || '#999'} !important">
      <div class="small text-body-secondary">${esc(nameOf(sid))}</div>
      <div class="fw-semibold">${count(`t-avg-${metric}-${sid}`, sum / pts.length, met.dec)} ${met.unit} <span class="small text-body-secondary fw-normal">${t('avg')}</span></div>
      <div class="small text-body-secondary">${t('min')} ${count(`t-min-${metric}-${sid}`, mn, met.dec)} · ${t('max')} ${count(`t-max-${metric}-${sid}`, mx, met.dec)}</div></div></div>`;
  }).join('') || `<div class="col text-body-secondary small">${t('no_data')}</div>`;
}

function showPageTemp() {
  const i = idxTable, table = $('#t-table'), body = table.querySelector('tbody');
  const since = pageOf('t-table', tableRows.length) * ROWS_PER_PAGE;
  body.innerHTML = tableRows.length
    ? tableRows.slice(since, since + ROWS_PER_PAGE).map(f => `<tr>
    <td>${fmtDateTime(f[i.timestamp])}</td><td>${roomLabel(f[i.sensor])}</td>
    <td class="text-end">${num(f[i.temperature])} °C</td><td class="text-end">${num(f[i.humidity], 0)} %</td>
    <td class="text-end">${f[i.battery] ? f[i.battery] + ' %' : '–'}</td>
    <td class="text-end">${isManual(f[i.sensor]) ? `<button class="btn btn-sm btn-ghost-danger py-0" data-hold data-sensor="${esc(f[i.sensor])}" data-date="${esc(f[i.timestamp])}" title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}"><i class="cil-trash"></i></button>` : ''}</td></tr>`).join('')
    : emptyRow(6);
  drawPaginator('t-table', table, tableRows.length, showPageTemp);
}
$('#t-table').addEventListener('click', e => {
  const b = e.target.closest('button[data-date]');
  if (b) askAndDelete('/api/manual_readings?' + new URLSearchParams({ sensor: b.dataset.sensor, timestamp: b.dataset.date }), refresh);
});
$('#t-manual').addEventListener('click', () => openReadingDialog());

// ======================================================================
//  Manual records
// ======================================================================
function openReadingDialog(sensor) {
  if (!manual_sensors().length) return toast(t('manual.none_available'), 'warning');
  $('#dlgl-sensor').innerHTML = optionList(manual_sensors(), s => nameOf(s.id));
  $('#dlgl-sensor').value = sensor || manual_sensors()[0].id;
  $('#dlgl-date').value = isoLocal(new Date()).slice(0, 16);
  $('#dlgl-temp').value = '';
  $('#dlgl-hum').value = '';
  openDialogForm('dlgl', modalReading);
}
dialogForm('dlgl', modalReading, {
  read: () => ({ sensor: $('#dlgl-sensor').value, timestamp: $('#dlgl-date').value, temperature: $('#dlgl-temp').value, humidity: $('#dlgl-hum').value }),
  question: () => t('conf.new'),
  detail: body => `${nameOf(body.sensor)} · ${fmtDateTime(body.timestamp)} · ${num(body.temperature)} °C` + (body.humidity !== '' ? ` · ${num(body.humidity)} %` : ''),
  send: body => api('/api/manual_readings', { method: 'POST', body }),
  message: 'manual.saved',
  after: () => { temperaturesLoaded = false; return refresh(); },
});
