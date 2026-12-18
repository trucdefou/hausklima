// Settings of the reference tables: Warmwasserspiegel and Heizspiegel

// Editor of a reference with one table per year. Its elements are #<prefix>-year, -new, -add, -save, -restore and -delete.
// It works on a copy: the changes of each year are kept when switching year, until they are saved.
//   key          name of the tables in the configuration
//   use          receives the stored tables, for the rest of the page
//   read         stores in a table what the fields say
//   render       draws the fields of a table
//   newYear      fields that change in the copy made for a new year
//   builtin      years whose official values can be restored, with the question and the request that does it
function yearTableEditor(prefix, { key, use, read, render, newYear, builtin, restoreQuestion, restoreBody }) {
  const el = name => $(`#${prefix}-${name}`), copy = x => JSON.parse(JSON.stringify(x));
  let tables = {}, year = null;

  function show() {
    const years = Object.keys(tables);
    el('year').innerHTML = years.map(y => `<option value="${y}"${y === year ? ' selected' : ''}>${y}</option>`).join('');
    el('restore').hidden = !builtin.includes(year);
    el('delete').disabled = years.length < 2;
    render(tables[year]);
  }
  function load(config) {
    use(config[key]);
    tables = copy(config[key]);
    if (!tables[year]) year = Object.keys(tables).pop();
    show();
  }
  async function save(body) {
    try {
      load(await api('/api/config', { method: 'PUT', body }));
      toast(t('settings.saved'), 'success');
    } catch (err) { toast(err.message); }
  }
  function changeYear(value) {
    read(tables[year]);
    tables[value] ??= { ...copy(tables[year]), ...newYear(value) };
    year = value;
    show();
  }

  el('year').addEventListener('change', e => changeYear(e.target.value));
  el('add').addEventListener('click', () => {
    const value = el('new').value.trim();
    if (!/^\d{4}$/.test(value) || value < 2000 || value > 2100) return toast(t('err.benchmark_year'));
    changeYear(value);
    el('new').value = '';
  });
  el('save').addEventListener('click', async () => {
    read(tables[year]);
    if (await confirm(t('conf.settings'))) await save({ [key]: tables });
  });
  el('restore').addEventListener('click', async () => {
    if (await confirm(...restoreQuestion(year))) await save(restoreBody(year));
  });
  el('delete').addEventListener('click', async () => {
    if (!await confirm(t('benchmark.conf_delete'), { detail: year, danger: true })) return;
    read(tables[year]);
    const { [year]: deleted, ...remaining } = tables;
    await save({ [key]: remaining });
  });
  return { load };
}

// ---------- Warmwasserspiegel: limits A, B and C for 1 to 5 people, per home kind ----------
const waterTables = yearTableEditor('e', {
  key: 'water_benchmarks',
  use: tables => { waterBenchmarks = tables; },
  newYear: () => ({}),
  builtin: ['2024'],
  restoreQuestion: () => [t('benchmark.conf_load')],
  restoreBody: () => ({ restore_benchmark_2024: true }),
  read(table) {
    document.querySelectorAll('#e-tables input').forEach(i => { table[i.dataset.kind][i.dataset.row][i.dataset.col] = i.value; });
  },
  render(table) {
    $('#e-tables').innerHTML = [['house', 'water.house'], ['apartment', 'water.apt']].map(([kind, key]) => `<div class="col-12 col-xl-6">
    <h3 class="h6">${t(key)}</h3>
    <div class="table-responsive"><table class="table table-sm align-middle mb-0"><thead><tr><th>${t('water.people_col')}</th><th>A ≤</th><th>B ≤</th><th>C ≤</th></tr></thead><tbody>` +
      table[kind].map((f, i) => `<tr><th scope="row" class="fw-normal">${i + 1}</th>` + f.map((v, j) => `<td><input type="number" class="form-control form-control-sm text-end" min="0" step="any" data-kind="${kind}" data-row="${i}" data-col="${j}" value="${v}" aria-label="${esc(`${t(key)} ${i + 1} ${'ABC'[j]}`)}"></td>`).join('') + '</tr>').join('') +
      '</tbody></table></div></div>').join('');
  },
});

// ---------- Heizspiegel: bands of floor area with limits A, B and C in kWh and € for each energy source ----------
const heizTables = yearTableEditor('h', {
  key: 'heizspiegels',
  use: tables => { heizspiegels = tables; },
  newYear: year => ({ edition: Number(year) + 1 }),
  builtin: ['2023', '2024'],
  restoreQuestion: year => [t('heiz.conf_restore'), { detail: year }],
  restoreBody: year => ({ restore_heizspiegel: year }),
  read(table) {
    table.edition = $('#h-edition').value;
    table.min_m2 = $('#h-min').value;
    document.querySelectorAll('#h-bands [data-until]').forEach(i => { table.bands[i.dataset.until].until = i.value === '' ? null : i.value; });
    table.bands.forEach((f, i) => {
      f.rows = {};
      HEIZ_SOURCES.forEach(source => {
        const v = c => [...document.querySelectorAll(`#h-bands input[data-band="${i}"][data-source="${source}"][data-field="${c}"]`)].map(x => x.value);
        if ([...v('kwh'), ...v('cost')].some(x => x !== '')) f.rows[source] = { kwh: v('kwh'), cost: v('cost') };
      });
    });
  },
  render(table) {
    $('#h-edition').value = table.edition;
    $('#h-edition-help').innerHTML = helpIcon(t('heiz.table_help'));
    $('#h-min').value = table.min_m2;
    const entry = (i, source, field, v) => [0, 1, 2].map(j => `<td><input type="number" class="form-control form-control-sm text-end px-1" style="min-width:58px" min="0" step="any" data-band="${i}" data-source="${source}" data-field="${field}" value="${v?.[j] ?? ''}" aria-label="${esc(`${source} ${field} ${'ABC'[j]}`)}"></td>`).join('');
    $('#h-bands').innerHTML = table.bands.map((f, i) => `<div class="col-12 col-xl-6">
    <label class="form-label small mb-1" for="h-until-${i}">${t('heiz.band_until')}</label>
    <input type="number" class="form-control form-control-sm mb-2" style="max-width:140px" id="h-until-${i}" data-until="${i}" min="0" step="any" value="${f.until ?? ''}" placeholder="${esc(t('heiz.no_limit'))}">
    <div class="table-responsive"><table class="table table-sm align-middle mb-0"><thead><tr><th>${t('heiz.energy')}</th><th colspan="3" class="text-center">kWh A · B · C</th><th colspan="3" class="text-center">€ A · B · C</th></tr></thead><tbody>` +
      HEIZ_SOURCES.map(source => `<tr><th scope="row" class="fw-normal small text-nowrap">${t('heiz.source.' + source)}</th>${entry(i, source, 'kwh', f.rows[source]?.kwh)}${entry(i, source, 'cost', f.rows[source]?.cost)}</tr>`).join('') +
      '</tbody></table></div></div>').join('');
  },
});

async function loadReferences() {
  const config = await api('/api/config');
  waterTables.load(config);
  heizTables.load(config);
}
