// Language, theme and colors

function saveLang() {
  remember('lang', lang);
  document.cookie = `lang=${lang}; path=/; max-age=31536000; SameSite=Lax`;
}
function changeLang(newLang) {
  lang = newLang;
  saveLang();
  document.querySelectorAll('.flatpickr-input').forEach(i => i._flatpickr?.set('locale', calendarLocale()));
  translatePage();
  updateTitle();
  renderAll();
}
// Draws again what is on screen, after changing the language or the colors
function renderAll() {
  renderCards();
  renderPlantCards();
  renderPlugCards();
  fillSelects();
  footerAndHeader();
  const tab = currentTab();
  // These only need to be drawn again; the rest ask for their data in the new language
  const drawn = { settings: renderSettings, encyclopedia: renderEncyclopedia, readings: renderReadings, periods: renderPeriods, water: renderWater };
  if (drawn[tab]) drawn[tab]();
  else if (['powerhistory', 'powerperiods', 'temperatures', 'windows', 'thermostats', 'climate'].includes(tab)) TAB_LOADERS[tab]();
  else if (tab === 'energy' && energyView === 'annual') loadEnergy().catch(err => toast(err.message));
  redrawCharts();
}
document.querySelectorAll('[data-lang]').forEach(b => b.addEventListener('click', () => changeLang(b.dataset.lang)));

const readTheme = () => remembered('theme') || 'auto';
function applyTheme(theme) {
  remember('theme', theme);
  const real = theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  document.documentElement.setAttribute('data-coreui-theme', real);
  $('#icon-theme').className = 'fs-5 ' + ({ light: 'cil-sun', dark: 'cil-moon', auto: 'cil-contrast' }[theme]);
  document.querySelectorAll('[data-theme]').forEach(b => b.classList.toggle('active', b.dataset.theme === theme));
  if (!updateColors()) redrawCharts();
}
function readPalette() {
  const p = remembered('palette');
  return Object.hasOwn(PALETTES, p) ? p : DEFAULT_PALETTE;
}
const paletteColors = p => PALETTES[p][document.documentElement.getAttribute('data-coreui-theme')] || PALETTES[p].light;
// Takes the colors of the chosen palette for the current theme. Returns whether it had to draw everything again.
function updateColors() {
  const palette = readPalette(), previous = COLORS;
  COLORS = paletteColors(palette);
  document.querySelectorAll('[data-palette]').forEach(b => {
    b.classList.toggle('active', b.dataset.palette === palette);
    b.querySelector('[data-swatches]').innerHTML = paletteColors(b.dataset.palette).slice(0, 5)
      .map(c => `<span class="point" style="background:${c}"></span>`).join(' ');
  });
  if (COLORS === previous || !stateLoaded) return false;
  assignColors();
  assignMeterColors();
  renderAll();
  if (currentTab() === 'panel') loadConsumption24().then(renderPanelWater).catch(err => toast(err.message));
  return true;
}
document.querySelectorAll('[data-palette]').forEach(b => b.addEventListener('click', () => {
  remember('palette', b.dataset.palette);
  updateColors();
}));
document.querySelectorAll('[data-theme]').forEach(b => b.addEventListener('click', () => applyTheme(b.dataset.theme)));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (readTheme() === 'auto') applyTheme('auto'); });
