// Period presets of the history tabs. One touch picks a usual period (today, 7 days...) and loads it at once; the
// date fields only show for a custom period. Every change of a filter (period, dates, room, plant, plug, rooms of the
// chart) applies at once, with no button. The choice is remembered per tab in this browser.

// Each filter card: what it loads, which presets it offers and the one it starts with
const FILTERS = {
  t: { load: () => loadTemperatures(), presets: ['today', '7d', '30d', 'season'], start: '7d' },
  v: { load: () => loadWindows(), presets: ['7d', '30d', 'season', '365d'], start: '30d' },
  tm: { load: () => loadThermostats(), presets: ['7d', '30d', 'season', '365d'], start: '30d' },
  pl: { load: () => loadPlants(), presets: ['today', '7d', '30d', '365d'], start: '7d' },
  pw: { load: () => loadPowerHistory(), presets: ['today', '7d', '30d', '365d'], start: '7d' },
};
const PRESET_DAYS = { today: 1, '7d': 7, '30d': 30, '365d': 365 };
const presetOf = {};   // filter key -> chosen preset or 'custom'

// The heating season starts on 1 October: of this year from October on, of the previous year before
function seasonStart(today) {
  return new Date(today.getMonth() >= 9 ? today.getFullYear() : today.getFullYear() - 1, 9, 1);
}
// [since, until] as YYYY-MM-DD; built with calendar days so a change of summer time does not shift them
function presetDates(preset) {
  const today = new Date();
  const since = preset === 'season' ? seasonStart(today)
    : new Date(today.getFullYear(), today.getMonth(), today.getDate() - PRESET_DAYS[preset] + 1);
  return [dateInput(since), dateInput(today)];
}

const filterCard = key => document.querySelector(`[data-filter="${key}"]`);

function renderPresets(key) {
  const card = filterCard(key), chosen = presetOf[key], custom = chosen === 'custom';
  card.querySelector('[data-presets]').innerHTML = [...FILTERS[key].presets, 'custom'].map(p =>
    `<button type="button" class="btn btn-sm btn-outline-primary rounded-pill px-3 ${p === chosen ? 'active' : ''}" data-preset="${p}" aria-pressed="${p === chosen}" data-i18n="preset.${p}">${t('preset.' + p)}</button>`).join('');
  card.querySelectorAll('[data-custom]').forEach(el => el.hidden = !custom);
  // A row left with no visible field would still take space
  card.querySelectorAll('.row').forEach(row => row.hidden = ![...row.children].some(c => !c.hidden));
  card.querySelector('[data-preset-range]').textContent = custom ? ''
    : `${fmtDay($(`#${key}-since`).value)} – ${fmtDay($(`#${key}-until`).value)}`;
}

// Before each load: a preset follows the calendar (a tab left open overnight moves to the new day)
function syncPreset(key) {
  const preset = presetOf[key];
  if (!preset || preset === 'custom') return;
  [$(`#${key}-since`).value, $(`#${key}-until`).value] = presetDates(preset);
  renderPresets(key);
}

function savePreset(key) {
  const custom = presetOf[key] === 'custom';
  remember('period-' + key, JSON.stringify({
    preset: presetOf[key], ...(custom ? { since: $(`#${key}-since`).value, until: $(`#${key}-until`).value } : {}),
  }));
}

function initPresets() {
  for (const key of Object.keys(FILTERS)) {
    let saved = {};
    try { saved = JSON.parse(remembered('period-' + key) || '{}') || {}; } catch (e) {}
    const valid = saved.preset === 'custom' ? !!saved.since : FILTERS[key].presets.includes(saved.preset);
    presetOf[key] = valid ? saved.preset : FILTERS[key].start;
    if (presetOf[key] === 'custom') {
      $(`#${key}-since`).value = saved.since;
      $(`#${key}-until`).value = saved.until || '';
    }
    syncPreset(key);
    renderPresets(key);
  }
}

// Several quick changes (ticking three rooms) make a single request
const loadTimers = {};
function applyFilter(key) {
  resetPages();
  clearTimeout(loadTimers[key]);
  loadTimers[key] = setTimeout(() => FILTERS[key].load(), 250);
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-preset]'), card = b?.closest('[data-filter]');
  if (!card) return;
  const key = card.dataset.filter, preset = b.dataset.preset;
  if (preset === presetOf[key]) return;
  presetOf[key] = preset;
  if (preset === 'custom') renderPresets(key);   // keeps the dates of the period seen until now, ready to edit
  else syncPreset(key);
  savePreset(key);
  if (preset !== 'custom') applyFilter(key);
});
document.addEventListener('change', e => {
  const card = e.target.closest('[data-filter]');
  if (!card || !e.target.matches('input, select')) return;
  const key = card.dataset.filter;
  // flatpickr turns the date fields into hidden inputs, so they are told apart by their id
  if (e.target.id === `${key}-since` || e.target.id === `${key}-until`) savePreset(key);
  applyFilter(key);
});
