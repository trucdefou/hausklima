// Plant encyclopedia: preloaded species and the user's own, with care notes and ideal ranges

function renderEncyclopedia() {
  const box = $('#pp-list');
  const q = $('#pp-search').value.trim().toLowerCase();
  const shown = sortedSpecies().filter(f => !q || loc(f.name).toLowerCase().includes(q) || f.scientific_name.toLowerCase().includes(q));
  const focus = hashParts()[1];
  disposeTips(box);
  box.innerHTML = shown.length ? shown.map(f => {
    const plants = state.plants.filter(p => p.id && p.species === f.id);
    return `<div class="col"><div class="card h-100${f.id === focus ? ' border-success border-2' : ''}" id="pp-card-${esc(f.id)}">
      <div class="card-body d-flex flex-column">
        <div class="d-flex align-items-start gap-2">
          <h5 class="card-title mb-0"><i class="cil-leaf text-success me-1"></i>${esc(loc(f.name))}</h5>
          <span class="badge ms-auto ${f.builtin ? 'text-bg-secondary' : 'text-bg-info'}">${t(f.builtin ? 'species.builtin' : 'species.custom')}</span>
        </div>
        ${f.scientific_name ? `<div class="fst-italic text-body-secondary small">${esc(f.scientific_name)}</div>` : ''}
        <div class="small fw-semibold mt-3 mb-1">${t('species.ideal')}</div>
        <ul class="list-unstyled small tabular mb-0">${Object.entries(SPECIES_METRICS).map(([m, met]) =>
          `<li><i class="${met.icon} me-1"></i>${t('plant.' + m)}: ${esc(fmtPlantRange(m, f[m]))}</li>`).join('')}</ul>
        ${loc(f.notes) ? `<div class="small fw-semibold mt-3 mb-1">${t('species.notes')}</div><p class="small mb-0" style="white-space:pre-line">${esc(loc(f.notes))}</p>` : ''}
        <div class="small fw-semibold mt-3 mb-1">${t('species.plants')}</div>
        <div class="d-flex flex-wrap gap-1 small">${plants.length ? plants.map(p => `<span class="badge text-bg-light border">${plantPoint(p.id)} ${esc(p.name)}</span>`).join('')
          : `<span class="text-body-secondary">${t('species.no_plants')}</span>`}</div>
        <div class="mt-auto pt-3 d-flex gap-2">
          ${f.builtin ? `<button class="btn btn-sm btn-outline-primary" data-copy-species="${esc(f.id)}"><i class="cil-copy me-1"></i>${t('species.duplicate')}</button>`
            : `<button class="btn btn-sm btn-outline-primary" data-edit-species="${esc(f.id)}"><i class="cil-pencil me-1"></i>${t('edit')}</button>
               <button class="btn btn-sm btn-outline-danger" data-hold data-delete-species="${esc(f.id)}"><i class="cil-trash me-1"></i>${t('delete')}</button>`}
        </div>
      </div></div></div>`;
  }).join('') : `<div class="col-12"><p class="text-body-secondary">${t('species.no_match')}</p></div>`;
}
function showEncyclopedia() {
  if (!speciesForm.editing) { speciesForm.clear(); showSpeciesForm(false, true); }
  renderEncyclopedia();
  const focus = hashParts()[1];
  if (focus) $('#pp-card-' + CSS.escape(focus))?.scrollIntoView({ block: 'center' });
}
$('#pp-search').addEventListener('input', renderEncyclopedia);

const SPECIES_DEFAULT = { moisture: { min: 15, max: 60 }, light: { min: 500, max: 30000 },
                          conductivity: { min: 350, max: 2000 }, temperature: { min: 10, max: 32 },
                          air_temperature: { min: 15, max: 30 }, air_humidity: { min: 40, max: 70 } };   // SPECIES_REF_DEFAULT
function fillSpeciesForm(f, name) {
  $('#pp-name').value = name ?? loc(f?.name);
  $('#pp-sci').value = f?.scientific_name || '';
  $('#pp-notes').value = loc(f?.notes);
  for (const m of Object.keys(SPECIES_METRICS)) {
    $(`#pp-${m}-min`).value = (f || SPECIES_DEFAULT)[m].min;
    $(`#pp-${m}-max`).value = (f || SPECIES_DEFAULT)[m].max;
  }
}
const speciesForm = editForm('pp', {
  url: '/api/species', texts: 'species', after: () => { showSpeciesForm(false); return loadState(); },
  fill: f => fillSpeciesForm(f),
  read() {
    const bound = sel => { const v = $(sel).value.trim(); return v === '' ? null : Number(v); };
    const body = { name: $('#pp-name').value, scientific_name: $('#pp-sci').value, notes: $('#pp-notes').value };
    for (const m of Object.keys(SPECIES_METRICS)) body[m] = { min: bound(`#pp-${m}-min`), max: bound(`#pp-${m}-max`) };
    return body;
  },
});
$('#pp-list').addEventListener('click', e => {
  const b = e.target.closest('[data-copy-species], [data-edit-species], [data-delete-species]');
  if (!b) return;
  const { copySpecies, editSpecies, deleteSpecies } = b.dataset, f = speciesById(copySpecies || editSpecies || deleteSpecies);
  if (editSpecies) { speciesForm.open(f); return showSpeciesForm(true); }
  if (copySpecies) {
    // A preloaded species is not edited: it is copied into a new one of the user's
    speciesForm.clear();
    fillSpeciesForm(f, t('species.copy', { n: loc(f.name) }));
    return showSpeciesForm(true);
  }
  askAndDelete(`/api/species/${encodeURIComponent(f.id)}`, () => {
    if (speciesForm.editing === f.id) speciesForm.clear();
    return loadState();
  }, { question: t('species.confirm_delete', { n: loc(f.name) }) });
});

// The form stays folded away until a species is added, edited or copied; saving or cancelling folds it again
function showSpeciesForm(open, instant) {
  const panel = $('#pp-panel'), shown = !panel.hidden && panel.dataset.closing !== '1';
  $('#pp-new').setAttribute('aria-expanded', open);
  $('#pp-cancel').hidden = false;   // also closes a new one, not only an edit
  if (instant) { panel.getAnimations().forEach(a => a.cancel()); delete panel.dataset.closing; panel.hidden = !open; }
  else if (open !== shown) roller(panel, open);
  if (open) {
    panel.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    $('#pp-name').focus({ preventScroll: true });
  }
}
$('#pp-new').addEventListener('click', () => { speciesForm.clear(); showSpeciesForm(true); });
$('#pp-cancel').addEventListener('click', () => showSpeciesForm(false));
