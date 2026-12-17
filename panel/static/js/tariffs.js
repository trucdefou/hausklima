// Settings of the electricity tariff: prices with the date from which each one holds

let tariffs = [];
const tariffEnd = r => r.valid_until ? fmtDay(r.valid_until) : t('power.until_change');
const priceText = v => num(v, 4);

async function loadTariffs() {
  const [rows, cfg] = await Promise.all([api('/api/tariffs?lang=' + lang), api('/api/config')]);
  tariffs = rows;
  $('#pw-include-fee').checked = !!cfg.include_monthly_fee;
  $('#pw-tariffs').innerHTML = tariffs.length ? [...tariffs].reverse().map(r => `<tr>
      <td class="text-nowrap">${fmtDay(r.valid_from)}</td><td class="text-nowrap">${esc(tariffEnd(r))}</td>
      <td class="text-end">${priceText(r.price_kwh)}</td><td class="text-end">${num(r.monthly_fee, 2)}</td><td class="note">${esc(r.name)}</td>
      <td class="text-end text-nowrap">
        ${editButton('edit-tariff', r.id)}
        ${deleteButton('delete-tariff', r.id)}</td>
    </tr>`).join('') : `<tr><td colspan="6" class="text-body-secondary">${t('power.no_tariffs')}</td></tr>`;
}

function fillTariffForm(r) {
  $('#pw-tariff-id').value = r?.id || '';
  $('#pw-from').value = r?.valid_from || dateInput(new Date());
  $('#pw-price').value = r?.price_kwh ?? '';
  $('#pw-fee').value = r?.monthly_fee ?? '';
  $('#pw-tariff-name').value = r?.name || '';
  $('#pw-tariff-save').textContent = t(r ? 'save' : 'power.add_price');
  $('#pw-tariff-cancel').hidden = !r;
}
const clearTariffForm = () => fillTariffForm(null);
$('#pw-tariff-cancel').addEventListener('click', clearTariffForm);

function tariffChanged() {
  clearTariffForm();
  return Promise.all([loadTariffs(), loadState()]);
}
$('#pw-include-fee').addEventListener('change', async e => {
  const input = e.target, checked = input.checked;
  input.disabled = true;
  try {
    await api('/api/config', { method: 'PUT', body: { include_monthly_fee: checked } });
    toast(t('saved'), 'success');
    await loadState();
  } catch (err) { input.checked = !checked; toast(err.message); }
  finally { input.disabled = false; }
});
$('#pw-price-form').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#pw-tariff-id').value;
  const body = { valid_from: $('#pw-from').value, price_kwh: $('#pw-price').value, monthly_fee: $('#pw-fee').value, name: $('#pw-tariff-name').value };
  try {
    await saveItem('/api/tariffs', id, body);
    toast(t('saved'), 'success');
    await tariffChanged();
  } catch (err) { toast(err.message); }
});
$('#pw-tariffs').addEventListener('click', e => {
  const b = e.target.closest('[data-edit-tariff], [data-delete-tariff]');
  if (!b) return;
  const r = tariffs.find(x => x.id === (b.dataset.editTariff || b.dataset.deleteTariff));
  if (b.dataset.editTariff) return fillTariffForm(r);
  askAndDelete(`/api/tariffs/${encodeURIComponent(r.id)}`, tariffChanged,
               { question: t('power.confirm_delete_tariff'), detail: `${fmtDay(r.valid_from)} · ${priceText(r.price_kwh)} €/kWh` });
});
