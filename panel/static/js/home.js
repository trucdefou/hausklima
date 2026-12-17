// Settings of the home: area, people and bills

async function loadHome() {
  const d = await api('/api/home');
  const v = d.home, value = x => x == null ? '' : x;
  $('#v-es-apt').checked = v.is_apartment;
  $('#v-m2-total').value = value(v.m2_total);
  $('#v-m2-building').value = value(v.m2_building);
  $('#v-people').value = value(v.people);
  $('#v-energy').innerHTML = `<option value="">${t('home.energy_none')}</option>` + HEIZ_SOURCES.map(f => `<option value="${f}"${f === v.energy ? ' selected' : ''}>${t('heiz.source.' + f)}</option>`).join('');
  $('#v-m2-meters').innerHTML = d.meters.length ? d.meters.map(m => `<div class="col-6 col-md-3"><label class="form-label small">${esc(m.name)}
      <div class="input-group input-group-sm"><input type="number" class="form-control" min="0" step="0.1" data-m2="${esc(m.id)}" value="${esc(value(v.m2_meters[m.id]))}"><span class="input-group-text">m²</span></div></label></div>`).join('')
    : `<div class="col-12 text-body-secondary small">${t('consumption.no_meters')}</div>`;
  const field = (p, c, cls = '') => `<td class="${cls}"><input type="number" class="form-control form-control-sm text-end" min="0" step="any" data-period="${esc(p.id)}" data-field="${c}" value="${esc(value(d.bills[p.id]?.[c]))}" aria-label="${esc(`${p.name} ${t('home.' + c)}`)}"></td>`;
  $('#v-bills').innerHTML = `<thead><tr><th>${t('period.period')}</th><th class="text-end">${t('home.kwh_home')}</th><th class="text-end">${t('home.units_home')}</th><th class="text-end only-apt">${t('home.kwh_building')}</th><th class="text-end only-apt">${t('home.units_building')}</th><th class="text-end">${t('home.price_kwh')}</th><th class="text-end">${t('home.paid')}</th></tr></thead><tbody>` +
    d.periods.slice().reverse().map(p => `<tr><td>${esc(p.name)}</td>${field(p, 'kwh_home')}${field(p, 'units_home')}${field(p, 'kwh_building', 'only-apt')}${field(p, 'units_building', 'only-apt')}${field(p, 'price_kwh')}${field(p, 'paid')}</tr>`).join('') + '</tbody>';
  showAptFields();
}
function showAptFields() {
  $('#v-m2-total-title').textContent = t($('#v-es-apt').checked ? 'home.m2_apt' : 'home.m2_house');
  document.querySelectorAll('#tab-settings .only-apt').forEach(el => { el.hidden = !$('#v-es-apt').checked; });
}
$('#v-es-apt').addEventListener('change', showAptFields);
$('#v-save').addEventListener('click', async () => {
  const bills = {}, m2_meters = {};
  document.querySelectorAll('#v-bills input').forEach(i => { (bills[i.dataset.period] ??= {})[i.dataset.field] = i.value; });
  document.querySelectorAll('#v-m2-meters input').forEach(i => { m2_meters[i.dataset.m2] = i.value; });
  try {
    await api('/api/home', { method: 'PUT', body: { is_apartment: $('#v-es-apt').checked, m2_total: $('#v-m2-total').value, m2_building: $('#v-m2-building').value, people: $('#v-people').value, energy: $('#v-energy').value, m2_meters, bills } });
    toast(t('settings.saved'), 'success');
  } catch (err) { toast(err.message); }
});
