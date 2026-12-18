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
  if (typeof saveShell === 'function' && $('#bottom-nav').childElementCount) saveShell();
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
document.querySelectorAll('[data-theme]').forEach(b => b.addEventListener('click', () => {
  if (readTheme() === b.dataset.theme) return;
  // The button is marked at once, so its highlight can glide there while the new theme spreads
  document.querySelectorAll('[data-theme]').forEach(x => x.classList.toggle('active', x === b));
  const real = t => t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
  const same = real(b.dataset.theme) === document.documentElement.getAttribute('data-coreui-theme');
  same ? applyTheme(b.dataset.theme) : revealFrom(b, () => applyTheme(b.dataset.theme));
}));
// A change of look spreads from the button pressed: the new page grows in a circle from it over the old one, until it
// covers the screen (View Transitions; where the browser lacks them, or with reduced motion, it changes at once)
const REVEAL_MS = 550;
function revealFrom(button, change) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  const r = button.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const transition = document.startViewTransition(change);
  transition.ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
    { duration: REVEAL_MS, easing: 'cubic-bezier(.4, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' }
  )).catch(() => {});
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (readTheme() === 'auto') applyTheme('auto'); });

// App colour themes: the accent, sidebar and outdoor card (CSS, by data-app-theme on <html>) and the app icon, a house
// cut in three bands (climate, plants, power) on a rounded tile, drawn here so the tab icon follows the theme
const APP_THEMES = {
  grafito: { tile: '#2a2d35', bands: ['#f6c6d9', '#c3e8d6', '#c7d8f6'] },
  'navy-pastel': { tile: '#1e2a4a', bands: ['#c7c6f5', '#b5ecc8', '#ffe3a3'] },
  sorbet: { tile: '#fff8f0', bands: ['#f28fb1', '#7fcca6', '#f7b267'] },
  navy: { tile: '#0b2a5b', bands: ['#38bdf8', '#4ade80', '#fde047'] },
  warm: { tile: '#fff7ed', bands: ['#ea580c', '#65a30d', '#eab308'] },
  original: { tile: '#5856d6', bands: ['#ffffff', '#8ee6a8', '#f9b115'] },
};
const DEFAULT_APP_THEME = 'grafito';
function appIcon(name, cls = '') {
  const { tile, bands: [c, p, w] } = APP_THEMES[name];
  const band = (d, fill) => `<path d="${d}" fill="${fill}" stroke="${tile}" stroke-width="2.5" stroke-linejoin="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"${cls ? ` class="${cls}" aria-hidden="true"` : ''}><rect width="64" height="64" rx="14" fill="${tile}"/>`
    + band('M10 30.5 24.7 18.2V52H10z', c) + band('M24.7 18.2 32 12l7.3 6.2V52H24.7z', p) + band('M39.3 18.2 54 30.5V52H39.3z', w) + '</svg>';
}
function readAppTheme() {
  const name = remembered('appTheme');
  return Object.hasOwn(APP_THEMES, name) ? name : DEFAULT_APP_THEME;
}
function applyAppTheme(name) {
  remember('appTheme', name);
  document.documentElement.setAttribute('data-app-theme', name);
  document.querySelector('link[rel=icon][type="image/svg+xml"]').href = 'data:image/svg+xml,' + encodeURIComponent(appIcon(name));
  const dark = APP_THEMES[name].tile.match(/\w\w/g).reduce((sum, h) => sum + parseInt(h, 16), 0) < 384;
  document.querySelector('meta[name=theme-color]').content = dark ? APP_THEMES[name].tile : getComputedStyle(document.documentElement).getPropertyValue('--cui-primary').trim();
  document.querySelectorAll('[data-app-theme-pick]').forEach(b => b.classList.toggle('active', b.dataset.appThemePick === name));
}
$('#app-themes').outerHTML = Object.keys(APP_THEMES).map(name => `<li><button class="dropdown-item d-flex align-items-center gap-2" type="button" data-app-theme-pick="${name}">
  ${appIcon(name, 'app-theme-icon')}<span data-i18n="app_theme.${name}"></span></button></li>`).join('');
document.querySelectorAll('[data-app-theme-pick]').forEach(b => b.addEventListener('click', () => {
  if (document.documentElement.dataset.appTheme === b.dataset.appThemePick) return;
  revealFrom(b, () => applyAppTheme(b.dataset.appThemePick));
}));
applyAppTheme(readAppTheme());
